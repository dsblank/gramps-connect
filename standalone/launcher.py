"""Standalone Gramps Connect server.

Bundles gramps-web-api (as the backend) with app/'s production build (as
the frontend), so a tester can run one executable with no separate install,
server, or database setup.

On first run: creates an isolated GRAMPSHOME under DATA_DIR, a site admin
user, and an empty tree (gramps-web-api runs in multi-tree mode, so the
admin can add more) -- ready to import a Gramps XML (.gramps) or
GEDCOM (.ged) file into via the app's own Family Trees -> Import... screen.
On later runs, reuses what's already there. ensure_setup() is idempotent
and runs on every launch (not just a detected "first run"), so a run that
crashes partway through setup self-heals on the next launch instead of
getting stuck -- see its own docstring.
"""

from __future__ import annotations

import argparse
import atexit
import io
import ipaddress
import logging
import mimetypes
import os
import platform
import secrets
import shutil
import socket
import sys
import time
import traceback
import webbrowser
from threading import Event, Thread

import running_copy
import webview
import windows_webview
from PIL import Image

APP_NAME = "gramps-connect-desktop"
# The name earlier versions gave the first tree, still used to find it in
# an install from before the multi-tree migration (find_or_create_tree).
TREE_NAME = "gramps-connect-desktop"
# The first tree's name on a new install: the person sees it in the header.
NEW_TREE_NAME = "Family Tree"
# The account earlier versions created on first launch, with the password
# "admin". New installs don't get it: the first person to open the window
# creates their own account instead (see install_first_account_tree()).
# Kept for installs that still have it: migrate_to_multi_tree() converts
# it, and warn_default_password() warns while it still has that password.
LEGACY_ADMIN_USER = "admin"
LEGACY_ADMIN_PASSWORD = "admin"
# Written once this install runs in multi-tree mode (see
# migrate_to_multi_tree()), holding the desktop tree's id. Its presence is
# what says the one-time migration is done; its content is how later
# launches find the tree, by id rather than by name, so renaming the tree
# in the app doesn't make the next launch create a new empty one.
TREE_ID_FILE = "tree-id"
# This install's own Flask secret key, which signs every login token. Made
# once, on first launch, and kept so logins survive a restart -- the same
# thing deploy/docker-entrypoint.sh does for the Docker server. A key
# shared by every install would let anyone sign their own admin token for
# any running copy, password or not.
SECRET_FILE = "secret"
# Defaults for --host/--port; main() overwrites these from the CLI flags
# before anything else reads them.
HOST = "127.0.0.1"
PORT = 5050

# Everything the app prints also goes here, in the data folder, so a
# person who sees no console (or closed it) can still send it when
# something goes wrong. The previous launch's copy is kept beside it.
LOG_FILE = "gramps-connect-desktop.log"
# Past this, the log stops growing for the rest of the launch: the server
# logs every request, and a day-long session shouldn't fill the disk.
LOG_MAX_BYTES = 5 * 1024 * 1024
# Which problem the person was last told about with a message box (see
# windows_webview.notice_once()).
WINDOW_NOTICE_FILE = "window-notice"

# Bind addresses meaning "every interface" -- not something a browser can
# navigate to (Windows refuses to connect to 0.0.0.0 at all), so local
# connections go to loopback instead, see local_host().
_WILDCARD_HOSTS = ("0.0.0.0", "::", "")


def resource_path(*parts: str) -> str:
    """Path to a bundled resource -- works both from source and frozen."""
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, *parts)


def data_path(*parts: str) -> str:
    # GRAMPS_CONNECT_DESKTOP_DIR keeps the app's data somewhere else, e.g.
    # to try a change without touching your own data, while the folder
    # dialogs and the search for desktop Gramps' trees still use your home.
    base = os.environ.get("GRAMPS_CONNECT_DESKTOP_DIR") or os.path.join(
        os.path.expanduser("~"), f".{APP_NAME}"
    )
    return os.path.join(base, *parts) if parts else base


# GRAMPSHOME must be set before the first `import gramps` anywhere in the
# process (gramps.gen.const computes USER_HOME/USER_DATA at import time) --
# this isolates gramps-connect-desktop's data from any real Gramps install
# on the tester's machine, so it's safe to try and safe to delete.
# The person's own setting is kept first: it says where desktop Gramps keeps
# its trees, which gramps_trees.py offers to use in place.
ORIGINAL_GRAMPSHOME = os.environ.get("GRAMPSHOME")
os.environ["GRAMPSHOME"] = data_path()

# Only meaningful for a source checkout (see gramps.gen.utils.resourcepath) --
# a frozen build overrides this once GRAMPS_RESOURCES is bundled alongside
# the executable.
if getattr(sys, "_MEIPASS", None):
    os.environ["GRAMPS_RESOURCES"] = resource_path("gramps-resources")


def start_gramps_locale_in_english() -> None:
    """Create Gramps' startup locale as US English, then restore LANG and
    LANGUAGE for the rest of the app (the window's own menus and dialogs).

    gramps_webapi/__init__.py sets LANGUAGE=en before Gramps loads, so the
    server's own default language is English. But the startup locale still
    takes its language *code* from the system: on a German Windows that's
    a bare "de" with the English catalog loaded. Gramps hands that startup
    locale back for any later GrampsLocale(lang="de") (its _matches()
    compares only the code), which is what the server's /api/translations/
    endpoints ask for. So every Gramps word the app shows in German stayed
    English, and the language list called German "German" -- while
    "de_AT", a different code, got a real German locale and worked. With
    the startup locale's code "en" too, "de" gets a fresh German locale.
    Linux and Docker were never affected (the system code there is
    "de_DE", not "de"), but this is harmless there too."""
    saved = {key: os.environ.get(key) for key in ("LANG", "LANGUAGE")}
    os.environ["LANG"] = "en_US.UTF-8"
    os.environ["LANGUAGE"] = "en"
    try:
        import gramps.gen.const  # noqa: F401 -- creates the startup locale
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def quiet_known_warnings() -> None:
    """Hide warnings that are expected in this app and only alarm people.

    - Gramps on Windows: "Localization library libintl not on %PATH%,
      localization will be incomplete". Gramps translates its own text
      with Python's gettext (grampslocale.py); libintl only serves GTK's
      Glade files, and this build has no GTK. Nothing is untranslated.
    - waitress: "Task queue depth is N" whenever a request waits for the
      server's one thread, which is every page load here -- see main()
      on why there's only one.
    """
    logging.getLogger(".gramps.gen.utils.win32locale").addFilter(
        lambda record: "libintl" not in record.getMessage()
    )
    logging.getLogger("waitress.queue").setLevel(logging.ERROR)


# Before anything imports gramps, which logs the libintl warning then.
quiet_known_warnings()


class _Tee:
    """A stdout/stderr stand-in writing to the original stream (if there
    is one: a frozen app without a console has none) and to the log."""

    def __init__(self, stream, log):
        self._stream = stream
        self._log = log

    def write(self, text: str) -> int:
        if self._stream is not None:
            try:
                self._stream.write(text)
            except (OSError, ValueError, UnicodeError):
                pass
        _log_write(self._log, text)
        return len(text)

    def flush(self) -> None:
        if self._stream is not None:
            try:
                self._stream.flush()
            except (OSError, ValueError):
                pass

    def isatty(self) -> bool:
        return self._stream is not None and self._stream.isatty()

    @property
    def encoding(self) -> str:
        return getattr(self._stream, "encoding", None) or "utf-8"


_log = None


def _log_write(log, text: str) -> None:
    try:
        if log.tell() < LOG_MAX_BYTES:
            log.write(text)
    except (OSError, ValueError):
        pass


def log_only(text: str) -> None:
    """Write to the log file without showing it in the console: details
    (tracebacks) that help a report but would only alarm the person."""
    if _log is not None:
        _log_write(_log, text if text.endswith("\n") else text + "\n")


def start_log() -> str:
    """Copy everything printed from here on into LOG_FILE, and return its
    path. Never stops the app from starting: with no writable data folder
    it just logs nothing."""
    global _log
    path = data_path(LOG_FILE)
    try:
        os.makedirs(data_path(), exist_ok=True)
        if os.path.exists(path):
            os.replace(path, data_path(LOG_FILE.replace(".log", ".previous.log")))
        _log = open(path, "w", encoding="utf-8", buffering=1)
    except OSError:
        return path
    sys.stdout = _Tee(sys.stdout, _log)
    sys.stderr = _Tee(sys.stderr, _log)
    log_only(
        f"Started {time.strftime('%Y-%m-%d %H:%M:%S')} on {platform.platform()}, "
        f"Python {platform.python_version()}, from {resource_path()}"
    )
    return path


def ensure_gramps_dirs() -> None:
    """Pre-create the directories gramps/gramps-web-api expect to already
    exist -- normally done by Gramps' own GUI/CLI startup path
    (grampsapp.py's USER_DIRLIST loop), which gramps-web-api never runs."""
    os.makedirs(data_path("gramps", "grampsdb"), exist_ok=True)


# Outbound SMTP is opt-in: gramps-web-api's own defaults point EMAIL_HOST at
# "localhost", which has no mail server listening on a tester's machine, so
# password-reset/e-mail-confirmation/new-user-notification requests would
# otherwise just fail with "Connection was refused." Setting these mirrors
# gramps-web-api's own (non-deprecated) GRAMPSWEB_-prefixed env var names,
# which app.config.from_prefixed_env() would read automatically -- except
# create_app() is called below with config_from_env=False (this app sets
# the rest of gramps-web-api's options itself, in build_config()), so it's
# replicated by hand here instead, scoped to just the e-mail keys. Booleans are parsed
# case-insensitively from "true"/"1"/"yes"/"on" (anything else is False),
# rather than reusing from_prefixed_env's default json.loads -- that would
# silently misparse e.g. "no" or "False" as truthy non-empty strings.
_EMAIL_BOOL_KEYS = ("EMAIL_USE_TLS", "EMAIL_USE_SSL", "EMAIL_USE_STARTTLS")
_EMAIL_STR_KEYS = (
    "EMAIL_HOST",
    "EMAIL_PORT",
    "EMAIL_HOST_USER",
    "EMAIL_HOST_PASSWORD",
    "DEFAULT_FROM_EMAIL",
)


def email_config_from_env() -> dict:
    """Read optional GRAMPSWEB_EMAIL_* / GRAMPSWEB_DEFAULT_FROM_EMAIL env vars.

    Unset variables are omitted entirely (rather than defaulted here) so
    gramps-web-api's own DefaultConfig values -- e.g. EMAIL_USE_TLS=True,
    EMAIL_PORT="465" -- still apply to whichever keys the tester didn't set.
    """
    config = {}
    for key in _EMAIL_STR_KEYS:
        value = os.environ.get(f"GRAMPSWEB_{key}")
        if value:
            config[key] = value
    for key in _EMAIL_BOOL_KEYS:
        value = os.environ.get(f"GRAMPSWEB_{key}")
        if value is not None:
            config[key] = value.strip().lower() in ("true", "1", "yes", "on")
    return config


def ensure_media_dir(path: str) -> None:
    """Create a media folder unless something is already there.

    A tree's media folder (or the whole media/ folder) may be a link to
    somewhere else, e.g. an existing Gramps desktop media folder, which
    is how a tree gets its own media location. If the link's target is
    missing (an unplugged drive), os.makedirs(exist_ok=True) would raise
    FileExistsError and stop the app from starting; and creating the
    folder must never replace the link. So leave any existing entry
    alone and only warn: the media just shows as missing until the
    target is back.
    """
    if os.path.islink(path) and not os.path.exists(path):
        print(f"Media folder {path} links to {os.readlink(path)}, which isn't there.")
        return
    if not os.path.lexists(path):
        os.makedirs(path)


def secret_key() -> str:
    """This install's secret key (SECRET_FILE), made on first use.

    Readable only by this user where the OS supports it. An install from
    before this used a fixed key; switching only means logging in once
    more."""
    path = data_path(SECRET_FILE)
    try:
        with open(path, encoding="ascii") as f:
            key = f.read().strip()
        if key:
            return key
    except FileNotFoundError:
        pass
    key = secrets.token_urlsafe(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as f:
        f.write(key)
    return key


def build_config() -> dict:
    os.makedirs(data_path(), exist_ok=True)
    # gramps_webapi.api.file.FileHandler raises ValueError if this doesn't
    # already exist on disk -- unconditional (not just first-run) so a
    # tester who manually deletes just this subdirectory doesn't get a
    # 500 on every media/thumbnail request instead of a self-healing dir.
    ensure_media_dir(data_path("media"))
    # gramps-web-api's own defaults for all five of these are Path.cwd() /
    # "<name>_cache" (or "report_cache"/"export_cache") -- fine for a
    # normal server deployment with a fixed working directory, but this app
    # can be launched from anywhere (a tester double-clicking it, or a
    # shell in whatever directory they happened to be in), so the defaults
    # littered wherever that happened to be instead of staying inside
    # DATA_DIR alongside everything else this app owns. No pre-creation
    # needed here: cachelib's FileSystemCache and gramps-web-api's own
    # report/export endpoints already os.makedirs(..., exist_ok=True)
    # themselves.
    def cache_config(name: str, threshold: int, timeout: int) -> dict:
        return {
            "CACHE_TYPE": "FileSystemCache",
            "CACHE_DIR": data_path(name),
            "CACHE_THRESHOLD": threshold,
            "CACHE_DEFAULT_TIMEOUT": timeout,
        }

    return {
        # Multi-tree mode, like every gramps-connect deployment: the desktop
        # tree is just the first one, the admin is a site admin who can add
        # more, and each tree's media lives in its own media/<tree id>/
        # folder so trees never see each other's files. An install from
        # before this is converted on its next launch, see
        # migrate_to_multi_tree().
        "TREE": "*",
        "MEDIA_PREFIX_TREE": True,
        "SECRET_KEY": secret_key(),
        "USER_DB_URI": f"sqlite:///{data_path('users.sqlite')}",
        "STATIC_PATH": resource_path("frontend"),
        "MEDIA_BASE_DIR": data_path("media"),
        "SEARCH_INDEX_DB_URI": f"sqlite:///{data_path('search.sqlite')}",
        "REQUEST_CACHE_CONFIG": cache_config("request_cache", 1000, 0),
        "THUMBNAIL_CACHE_CONFIG": cache_config("thumbnail_cache", 1000, 0),
        "PERSISTENT_CACHE_CONFIG": cache_config("persistent_cache", 0, 0),
        "REPORT_DIR": data_path("report_cache"),
        "EXPORT_DIR": data_path("export_cache"),
        "DISABLE_TELEMETRY": True,
        # Rate-limit counters in memory, which Flask-Limiter warns about
        # unless it's asked for: right for one process on one computer,
        # where counters needn't be shared or survive a restart.
        "RATELIMIT_STORAGE_URI": "memory://",
        # No CORS_ORIGINS: the app's pages come from this same server, also
        # when other machines on the network connect, so they never need
        # it. Allowing other origins would let any web page open in a
        # browser on this computer read and change the tree through it.
        **email_config_from_env(),
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """CLI flags for a terminal launch -- irrelevant to a double-clicked
    app-bundle/icon launch, which gets none of these and just falls
    through to the defaults, same as always."""
    parser = argparse.ArgumentParser(description="Gramps Connect Desktop")
    parser.add_argument(
        "--browser",
        action="store_true",
        help=(
            "Always open in your default browser instead of the native "
            "window (macOS/Windows only -- Linux already does this "
            "unconditionally, see main()'s own doc comment on why)."
        ),
    )
    parser.add_argument(
        "--port",
        type=int,
        default=PORT,
        help=f"Port to listen on (default {PORT}).",
    )
    parser.add_argument(
        "--host",
        default=HOST,
        help=(
            f"Address to listen on (default {HOST}, this computer only). "
            "Use 0.0.0.0 to also accept connections from other machines "
            "on your network -- create your account (or change the built-in "
            "admin password) first."
        ),
    )
    parser.add_argument(
        "--allow-host",
        action="append",
        default=[],
        metavar="NAME",
        help=(
            "Another name this computer is reached by, e.g. a name from your "
            "router's DNS (repeatable). IP addresses, localhost and this "
            "computer's own name always work."
        ),
    )
    # For CI: check that the native window's libraries load, without
    # starting the server, and exit 0 if they do (see check_window()).
    parser.add_argument("--check-window", action="store_true", help=argparse.SUPPRESS)
    # With --check-window: leave the "downloaded" tags on the DLLs, to show
    # that they're what stops the window.
    parser.add_argument("--keep-download-marks", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error(f"--port must be between 1 and 65535, not {args.port}")
    return args


def _family(host: str) -> int:
    return socket.AF_INET6 if ":" in host else socket.AF_INET


def local_host() -> str:
    """Address this machine itself uses to reach the server (the webview,
    browser tab, and wait_for_server()'s readiness probe) -- HOST, unless
    that's a wildcard bind address, which isn't connectable everywhere."""
    if HOST in _WILDCARD_HOSTS:
        return "::1" if HOST == "::" else "127.0.0.1"
    return HOST


def local_url() -> str:
    host = local_host()
    return f"http://[{host}]:{PORT}" if ":" in host else f"http://{host}:{PORT}"


def is_loopback(host: str) -> bool:
    return host in ("localhost", "::1") or host.startswith("127.")


def lan_address() -> str | None:
    """Best guess at this machine's LAN IP, for the "reachable from other
    machines at ..." hint. A UDP connect() sends no packets; it only makes
    the OS pick the outgoing interface, whose address is what we want."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        try:
            sock.connect(("192.0.2.1", 80))  # TEST-NET-1, never routed
            return sock.getsockname()[0]
        except OSError:
            return None


class StartupError(RuntimeError):
    """A problem that stops the app from starting and that the person can
    fix: main() shows its message, without a traceback, and exits."""


def check_port_available() -> None:
    """Fail fast, with an honest message, if PORT is already bound.

    Without this, a stale/orphaned gramps-connect-desktop process (or any
    other program) already listening on PORT makes wait_for_server()'s
    socket check falsely report success -- that check only confirms
    *something* is listening, not that it's *this* launch's server -- so
    the app prints "running", opens the browser against the other
    process's server, while this process's own server then fails to bind
    with a bare "Address already in use" traceback that says nothing about
    what to do. Checking here, before the server is made, catches the
    conflict immediately and explains it up front instead.

    Binds with SO_REUSEADDR, as waitress itself does, except on Windows
    (issue #211). After Control+C with the browser still holding a
    connection, the old server's side of it lingers for about a minute
    (FIN-WAIT, then TIME-WAIT), and a plain bind() fails with "Address
    already in use" all that time although nothing listens and waitress
    could bind. On Linux and macOS SO_REUSEADDR still fails while anything
    listens on the port; on Windows it would let this bind succeed even
    then, and Windows doesn't block a plain bind for closed connections.
    """
    other_port = PORT + 1 if PORT < 65535 else PORT - 1
    with socket.socket(_family(HOST), socket.SOCK_STREAM) as sock:
        if sys.platform != "win32":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((HOST, PORT))
        except OSError as exc:
            # The details go to the log only; the message is in plain words,
            # since it also shows in a dialog box on Windows and macOS, to
            # people who never chose a port (issue #211).
            log_only(f"Can't listen on {HOST}:{PORT}: {exc}")
            raise StartupError(
                "Another program, or another copy of Gramps Connect, is "
                "already running in this one's place. Close it, then try "
                "again.\n\n"
                "To run both at once, start this one from a terminal with "
                f"another number, for example: {APP_NAME} --port {other_port}"
            ) from exc


def port_is_free() -> bool:
    try:
        check_port_available()
    except StartupError:
        return False
    return True


def make_way() -> bool:
    """See to a copy that is already running (running_copy.py). True if the
    person can go on with that one, which is then open in their browser."""
    if port_is_free():
        return False
    try:
        found = running_copy.make_way(data_path(), PORT, local_url(), port_is_free)
    except running_copy.CannotTakeOver as exc:
        raise StartupError(str(exc)) from exc
    if found == "stopped":
        print("Stopped the other version of Gramps Connect that was running.")
    if found == "open":
        print(f"Gramps Connect is already running at {local_url()}: opening it in your browser.")
        webbrowser.open(local_url())
    return found == "open"


def wait_for_server(server_thread: Thread, timeout: float = 30.0) -> None:
    """Block until the server's socket is accepting connections, so the
    webview doesn't navigate to it before it's ready.

    Bounded by `timeout` and checks server_thread is still alive: an
    unbounded loop here would hang forever with no window and no visible
    error if the server's thread dies -- Python's default thread excepthook only prints to
    stderr, invisible on macOS where console=False means no console is
    attached at all.
    """
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not server_thread.is_alive():
            raise RuntimeError(
                "Server thread exited before it started listening -- see "
                "the traceback above (or the terminal, if run from one)."
            )
        host = local_host()
        with socket.socket(_family(host), socket.SOCK_STREAM) as sock:
            if sock.connect_ex((host, PORT)) == 0:
                return
        time.sleep(0.05)
    raise RuntimeError(f"Server did not start within {timeout}s on {HOST}:{PORT}")


SHUTDOWN_POLL_SECONDS = 0.5


def wait_for_shutdown(server_thread: Thread, stop: Event) -> None:
    """Block until Ctrl+C, or `stop` is set (a newer version was started, see
    running_copy.py), exiting quietly instead of via PyInstaller's
    generic "unhandled exception" banner.

    `server_thread` is a daemon thread with no browser-side signal telling
    it a tab was closed (closing the tab only stops that tab's own polling
    requests -- the server keeps listening indefinitely either way), so
    the only normal way to stop it is Ctrl+C in this terminal. Plain
    `server_thread.join()` lets the resulting KeyboardInterrupt propagate
    all the way out of main() -- harmless (the process does exit), but a
    frozen PyInstaller build logs any exception reaching that point as
    "Failed to execute script 'launcher' due to unhandled exception!",
    which reads as a crash even though it isn't one. Catching it here
    turns an intentional Ctrl+C into a normal, quiet exit.

    The join waits in short steps, not all at once: on Windows a wait with
    no timeout can't be interrupted, so Ctrl+C did nothing there (issue
    #288). With a timeout, the KeyboardInterrupt is raised between steps.
    """
    try:
        while server_thread.is_alive() and not stop.is_set():
            server_thread.join(SHUTDOWN_POLL_SECONDS)
        if stop.is_set():
            print("Another version of Gramps Connect was started, so this one stops.")
            time.sleep(0.3)  # the answer to it is still on its way
    except KeyboardInterrupt:
        print("\nShutting down ...")


def allowed_host_names(extra: list[str] | None = None) -> set[str]:
    """Names (not IP addresses) the server answers to: localhost, this
    computer's own names, and any given with --allow-host."""
    names = {"localhost"}
    for name in (socket.gethostname(), socket.getfqdn()):
        if name:
            names.add(name)
            names.add(name.split(".")[0] + ".local")
    names.update(extra or [])
    return {name.lower().rstrip(".") for name in names if name}


def host_is_allowed(host: str, names: set[str]) -> bool:
    """Whether a request's Host header names this server.

    Guards against DNS rebinding: a web page at attacker.example can point
    that name at 127.0.0.1, and the browser then treats this server as part
    of attacker.example and lets the page read its replies. Such requests
    still carry the attacker's name in Host. Any IP address is fine (a
    rebinding attack needs a name), as are localhost and *.localhost
    (browsers never look those up) and the given names."""
    host = (host or "").strip().lower()
    if host.startswith("["):  # [::1]:5050
        host = host[1:].partition("]")[0]
    elif host.count(":") == 1:  # name:5050 or 1.2.3.4:5050
        host = host.partition(":")[0]
    host = host.rstrip(".")
    if not host:
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    return host in names or host.endswith(".localhost")


def install_host_check(app, names: set[str]) -> None:
    """Refuse requests addressed to a name this server doesn't go by, before
    gramps-web-api sees them (see host_is_allowed())."""
    inner = app.wsgi_app

    def wsgi_app(environ, start_response):
        host = environ.get("HTTP_HOST") or ""
        if host_is_allowed(host, names):
            return inner(environ, start_response)
        body = (
            f"Gramps Connect Desktop doesn't answer to the address {host!r}. "
            f"Open {local_url()} instead, or start it with --allow-host NAME "
            "to use another name for this computer.\n"
        ).encode("utf-8")
        start_response(
            "400 Bad Request",
            [("Content-Type", "text/plain; charset=utf-8"), ("Content-Length", str(len(body)))],
        )
        return [body]

    app.wsgi_app = wsgi_app


# File types the frontend can't work without, set here so a computer's own
# settings can't change them. On Windows, Python's mimetypes reads each
# extension's "Content Type" from the registry and lets it override
# Python's built-in table, and some installed programs register .mjs or
# .js as text/plain or application/octet-stream. The browser then refuses
# to run Pyodide's pyodide.asm.mjs as a module ("Failed to fetch
# dynamically imported module"), so no Gramplet can start (issue #198).
SCRIPT_MIME_TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".wasm": "application/wasm",
}


def fix_script_mime_types() -> None:
    """Serve scripts and WebAssembly with their standard types, whatever
    the operating system's registry says (see SCRIPT_MIME_TYPES)."""
    for ext, mime in SCRIPT_MIME_TYPES.items():
        mimetypes.add_type(mime, ext)


def install_avif_transcoder(app) -> None:
    """Rewrite image/avif responses to JPEG before they reach the webview.

    gramps-web-api's thumbnail endpoints serve AVIF unless the request's
    Accept header explicitly lists image/avif -- but Ubuntu's stock
    WebKitGTK (confirmed on 2.52.3, no libavif/dav1d linked) both sends
    "image/avif" in its default image Accept header (a spec-mandated
    default, unrelated to whether the engine was actually built with an
    AVIF decoder) and then can't decode the bytes it asked for: the
    request 200s, and the <img> just renders blank, with no console error
    or broken-image fallback. Server-side Accept negotiation can't fix
    that -- the header lies about decode capability -- so this decodes
    and re-encodes here instead, in the one process that actually has the
    broken renderer, using the Pillow this app already depends on. Every
    other client of gramps-web-api (browsers with real AVIF support, the
    sync/backup tools, plain API callers) is untouched, since this hook
    only runs inside this bundled process.
    """

    @app.after_request
    def _transcode_avif(response):
        if response.status_code != 200 or response.mimetype != "image/avif":
            return response
        response.direct_passthrough = False
        with Image.open(io.BytesIO(response.get_data())) as img:
            if img.mode in ("RGBA", "LA", "P"):
                rgba = img.convert("RGBA")
                background = Image.new("RGB", img.size, (255, 255, 255))
                background.paste(rgba, mask=rgba.split()[-1])
                img = background
            else:
                img = img.convert("RGB")
            buffer = io.BytesIO()
            img.save(buffer, format="JPEG", quality=85)
        response.set_data(buffer.getvalue())
        response.headers["Content-Type"] = "image/jpeg"
        if "ETag" in response.headers:
            etag = response.headers["ETag"].strip('"')
            response.headers["ETag"] = f'"{etag}-jpeg"'
        return response


# gramps-web-api's user-database migrations (alembic.ini + alembic_users/)
# live at its source root, outside the gramps_webapi package, so
# collect_data_files("gramps_webapi") doesn't pick them up -- the spec
# bundles them under this name instead.
ALEMBIC_BUNDLE_DIR = "gramps-webapi-alembic"

# Each user-database schema a pre-migration standalone build's create_all()
# can have left behind with no alembic_version row, newest first, as
# (revision, test). The first standalone build (2026-08-05) shipped
# 6d8f3cb50b71, and later ones d4e9a1c7b3f2 or 7b2e9f4c1a63. c1d2e3f4a5b6,
# one older, is there in case a build came from an older gramps-web-api
# checkout. migrate_user_db() writes the version row from now on, so this
# list never needs a newer entry.
_UNVERSIONED_SCHEMAS = [
    ("7b2e9f4c1a63", lambda i: "label" in _columns(i, "access_tokens")),
    ("d4e9a1c7b3f2", lambda i: "access_tokens" in i.get_table_names()
        and {"email"} not in [set(u["column_names"]) for u in i.get_unique_constraints("users")]),
    ("6d8f3cb50b71", lambda i: "access_tokens" in i.get_table_names()),
    ("c1d2e3f4a5b6", lambda i: "task_tree" in i.get_table_names() and "config" in _columns(i, "trees")),
]


def _columns(inspector, table: str) -> set[str]:
    if table not in inspector.get_table_names():
        return set()
    return {column["name"] for column in inspector.get_columns(table)}


def alembic_dir() -> str:
    """Where alembic.ini and alembic_users/ are: bundled into a frozen
    build (see ALEMBIC_BUNDLE_DIR), or the gramps-web-api checkout the
    installed gramps_webapi package comes from when running from source."""
    bundled = resource_path(ALEMBIC_BUNDLE_DIR)
    if os.path.isfile(os.path.join(bundled, "alembic.ini")):
        return bundled
    import gramps_webapi

    return os.path.dirname(os.path.dirname(os.path.abspath(gramps_webapi.__file__)))


def _newest_backup(db_file: str) -> str | None:
    folder = os.path.dirname(db_file) or "."
    prefix = os.path.basename(db_file) + ".bak-"
    try:
        names = sorted(n for n in os.listdir(folder) if n.startswith(prefix))
    except OSError:
        return None
    return os.path.join(folder, names[-1]) if names else None


def _too_new_message(db_file: str) -> str:
    """What to tell someone who went back to an older build after a newer
    one upgraded users.sqlite: this build's migrations don't know the
    version recorded there, so it can't read or upgrade the file."""
    folder = os.path.dirname(db_file) or "."
    name = os.path.basename(db_file)
    message = (
        "This copy of Gramps Connect is older than the one that last used its data "
        f"folder, and can't read the account file ({name}) that the newer copy "
        "updated. Your family trees are not affected.\n\n"
        "To fix this, install the newer version of Gramps Connect again."
    )
    backup = _newest_backup(db_file)
    if backup:
        message += (
            f"\n\nOr, to keep using this version: replace {name} with the copy "
            f"{os.path.basename(backup)}, made just before the newer version "
            "updated it, then start again. Accounts and passwords changed since "
            f"that copy was made will go back to how they were.\n\nFolder: {folder}"
        )
    return message


def show_startup_error(message: str) -> None:
    """Show a StartupError's message where the person will see it: the
    console and log always, and a dialog box on the Windows and macOS apps,
    whose console closes with the app (Windows) or isn't there (macOS)."""
    print(f"\n{message}\n", file=sys.stderr)
    if windows_webview.is_windows_build():
        windows_webview.show_notice(message, None)
    elif sys.platform == "darwin" and getattr(sys, "frozen", False):
        import subprocess

        script = (
            'on run argv\n'
            '  display alert "Gramps Connect" message (item 1 of argv) as critical\n'
            'end run'
        )
        try:
            subprocess.run(["osascript", "-e", script, message], check=False)
        except OSError:
            pass


def migrate_user_db(db_file: str) -> None:
    """Bring users.sqlite to gramps-web-api's current schema, via the same
    alembic migrations its Docker entrypoint runs (`gramps_webapi user
    migrate`) -- in-process, since a frozen build has no python to run
    `-m alembic` with.

    - No database yet (or an empty file left by a crashed first run):
      `upgrade head` creates it, version row included.
    - A database from a build before this existed: created by
      user_db.create_all(), so it has tables but no alembic_version row.
      Its schema is matched against _UNVERSIONED_SCHEMAS, stamped with that
      revision, then upgraded. An unrecognised one stops startup rather
      than guess.
    - A database a newer build has upgraded past anything this build
      knows: StartupError, before anything is changed.
    - Otherwise: `upgrade head`, a no-op when already current.

    Whenever an existing database is about to change, it's copied to
    users.sqlite.bak-<timestamp> first.
    """
    from alembic import command
    from alembic.config import Config
    from alembic.runtime.migration import MigrationContext
    from alembic.script import ScriptDirectory
    from sqlalchemy import create_engine, inspect

    url = f"sqlite:///{db_file}"
    root = alembic_dir()
    cfg = Config(os.path.join(root, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(root, "alembic_users"))
    script = ScriptDirectory.from_config(cfg)
    head = script.get_current_head()

    stamp = None
    current = None
    has_tables = False
    if os.path.isfile(db_file):
        engine = create_engine(url)
        try:
            with engine.connect() as conn:
                current = MigrationContext.configure(conn).get_current_revision()
            if current is not None and current not in {
                rev.revision for rev in script.walk_revisions()
            }:
                raise StartupError(_too_new_message(db_file))
            inspector = inspect(engine)
            has_tables = bool(inspector.get_table_names())
            if has_tables and current is None:
                stamp = next((rev for rev, test in _UNVERSIONED_SCHEMAS if test(inspector)), None)
                if stamp is None:
                    raise StartupError(
                        f"{db_file} has no schema version and doesn't match any schema a "
                        "gramps-connect-desktop build has created, so it can't be upgraded "
                        "safely. Move it aside to start with a fresh user database."
                    )
        finally:
            engine.dispose()

    if has_tables and (current or stamp) == head:
        if stamp:  # current schema, just never recorded as such
            _run_alembic(command.stamp, cfg, url, stamp)
        return
    if has_tables:
        backup = f"{db_file}.bak-{time.strftime('%Y%m%d-%H%M%S')}"
        with open(db_file, "rb") as src, open(backup, "wb") as dst:
            dst.write(src.read())
        print(f"Upgrading the user database (backup at {backup}) ...")
    if stamp:
        _run_alembic(command.stamp, cfg, url, stamp)
    _run_alembic(command.upgrade, cfg, url, "head")


def _run_alembic(fn, cfg, url: str, revision: str) -> None:
    """Run one alembic command against `url` and only `url`.

    gramps-web-api's alembic_users/env.py picks the database from, in
    order, the config file named by GRAMPS_API_CONFIG, then USER_DB_URI,
    then GRAMPSWEB_USER_DB_URI -- so a tester's own shell setting either of
    the first two would otherwise point the migration at some other
    database. It also calls logging.config.fileConfig(), which by default
    disables every logger that already exists -- harmless in Docker's
    separate `python -m alembic` process, but here it would silence the app
    for the rest of the run -- so that's made a no-op for the duration.
    """
    import logging.config

    from gramps_webapi.const import ENV_CONFIG_FILE

    saved = {key: os.environ.get(key) for key in (ENV_CONFIG_FILE, "USER_DB_URI")}
    os.environ.pop(ENV_CONFIG_FILE, None)
    os.environ["USER_DB_URI"] = url
    file_config = logging.config.fileConfig
    logging.config.fileConfig = lambda *args, **kwargs: None
    try:
        fn(cfg, revision)
    finally:
        logging.config.fileConfig = file_config
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def find_or_create_tree() -> str:
    """The desktop tree's id (its directory name), creating it if missing.

    After the multi-tree migration the id is read from TREE_ID_FILE. Before
    it, the tree is looked up by TREE_NAME, as the single-tree setup always
    did. On a first run there is neither, and it's created as NEW_TREE_NAME.
    """
    from gramps_webapi.dbmanager import WebDbManager

    try:
        with open(data_path(TREE_ID_FILE), encoding="utf8") as f:
            tree_id = f.read().strip()
    except FileNotFoundError:
        tree_id = ""
    db_manager = None
    if tree_id:
        try:
            db_manager = WebDbManager(dirname=tree_id, create_if_missing=False)
        except ValueError:
            # Its folder is gone (deleted by hand): fall back to the name.
            db_manager = None
    if db_manager is None:
        try:
            db_manager = WebDbManager(name=TREE_NAME, create_if_missing=False)
        except ValueError:
            # A new install: create the first tree under a name meant for
            # people, not the old internal one.
            db_manager = WebDbManager(name=NEW_TREE_NAME, create_if_missing=True)
    dbstate = db_manager.get_db(readonly=False)
    dbstate.db.close()
    return db_manager.dirname


def migrate_to_multi_tree(tree_id: str) -> None:
    """Convert a single-tree install to multi-tree mode, once.

    Earlier versions ran gramps-web-api with one fixed tree, where an
    account with no tree belongs to that tree. In multi-tree mode only a
    site admin may have no tree, and any other account without one can't
    sign in at all; and media files move from media/ to media/<tree id>/.
    So, before TREE_ID_FILE exists:

    - the admin account (an Owner with no tree, as earlier versions created
      it) becomes a site admin of the desktop tree;
    - every other account with no tree is given the desktop tree, keeping
      its role;
    - everything in media/ moves into media/<tree id>/.

    Each step is safe to repeat, and TREE_ID_FILE is written last, so a run
    interrupted partway finishes the job on the next launch. A fresh
    install goes through here too, with nothing to change.

    Needs an app context.
    """
    if os.path.isfile(data_path(TREE_ID_FILE)):
        return
    from gramps_webapi.auth import User, user_db
    from gramps_webapi.auth.const import ROLE_ADMIN, ROLE_OWNER

    changed = 0
    for user in user_db.session.query(User).filter(User.tree.is_(None)):
        if user.name == LEGACY_ADMIN_USER and (user.role or 0) <= ROLE_OWNER:
            user.role = ROLE_ADMIN
        if (user.role or 0) < ROLE_ADMIN or user.name == LEGACY_ADMIN_USER:
            user.tree = tree_id
            changed += 1
    user_db.session.commit()

    media = data_path("media")
    tree_media = os.path.join(media, tree_id)
    os.makedirs(tree_media, exist_ok=True)
    moved = 0
    for entry in os.listdir(media):
        if entry == tree_id:
            continue
        target = os.path.join(tree_media, entry)
        if os.path.exists(target):
            print(f"Not moving media/{entry}: media/{tree_id}/{entry} already exists.")
            continue
        shutil.move(os.path.join(media, entry), target)
        moved += 1

    with open(data_path(TREE_ID_FILE), "w", encoding="utf8") as f:
        f.write(tree_id + "\n")
    if changed or moved:
        print(
            f"Converted to multi-tree mode: {changed} account(s) assigned to "
            f"the tree, {moved} media item(s) moved to media/{tree_id}/."
        )


def install_gramps_trees(app):
    """Let the admin use desktop Gramps' own trees in place (gramps_trees.py)."""
    import gramps_trees

    trees = gramps_trees.GrampsTrees(
        data_path, gramps_trees.default_gramps_dirs(ORIGINAL_GRAMPSHOME)
    )
    watcher = gramps_trees.TreeWatcher(trees)
    gramps_trees.install(app, trees, watcher)
    install_tree_trash(app, trees)
    watcher.start()
    for tree_id, entry in trees.state.items():
        problem = watcher.problem.get(tree_id)
        note = f" -- {gramps_trees.problem_message(problem)}" if problem else ""
        print(f"Using Gramps tree {entry['db_path']} in place{note}")
    return trees


def install_tree_trash(app, trees) -> None:
    """Let the admin delete a tree to the computer's Trash (tree_trash.py),
    and put back any tree returned from it since the last start."""
    import tree_trash

    trash = tree_trash.TreeTrash(data_path)
    for name in trash.restore_all():
        print(f"Restored the family tree {name!r} from the Trash")
    tree_trash.install(app, trash, trees, data_path(TREE_ID_FILE))


def install_tree_moves(app):
    """Let the admin move a tree to a hosting service (tree_moves.py)."""
    import tree_moves

    moves = tree_moves.TreeMoves(data_path, local_url)
    tree_moves.install(app, moves)
    return moves


def browser_folder_picker():
    """The folder dialog for "Choose..." when the app is in a browser tab:
    the desktop's own on Linux, none elsewhere (pywebview's needs its
    window), where typing the folder still works."""
    import gramps_trees

    return gramps_trees.linux_folder_picker() if sys.platform.startswith("linux") else None


def ensure_setup(app) -> str:
    """Idempotently ensure the desktop tree exists; returns its id.

    No account is created here: the first person to open the window creates
    one (see install_first_account_tree()).

    Called on *every* launch, not gated behind a "first run" flag: a run
    that crashes partway through this exact function (disk full, or a
    startup bug like the since-fixed locale.textdomain crash hitting
    before this even got a chance to run) can leave users.sqlite created
    but no tree yet. Gating this behind a boolean computed from one file's
    existence made every later launch wrongly conclude setup had already
    finished and skip the rest forever, with no way to recover short of
    deleting the whole data directory by hand. Each step here is safe to
    repeat instead: the user database itself is created/upgraded by
    migrate_user_db() before the app is built (see main());
    find_or_create_tree() opens an existing tree rather than recreating it;
    and migrate_to_multi_tree() runs once, finishing on a later launch if
    interrupted.
    """
    with app.app_context():
        tree_id = find_or_create_tree()
        migrate_to_multi_tree(tree_id)
        record_people_count(tree_id)
        # Uploads create it on demand, but other media requests expect it.
        ensure_media_dir(data_path("media", tree_id))
    return tree_id


def record_people_count(tree_id: str) -> None:
    """Fill in the tree's People count for Manage Family Trees, if missing.

    gramps-web-api only records it after an import or a similar job, so a
    new tree would show "—" there rather than 0. Best effort; needs an app
    context.
    """
    from gramps_webapi.auth import get_tree_usage, set_tree_usage
    from gramps_webapi.dbmanager import WebDbManager

    try:
        usage = get_tree_usage(tree_id)
        if usage is not None and usage["usage_people"] is not None:
            return
        db = WebDbManager(dirname=tree_id, create_if_missing=False).get_db(readonly=True).db
        try:
            people = db.get_number_of_people()
        finally:
            db.close()
        set_tree_usage(tree_id, usage_people=people)
    except Exception:  # pylint: disable=broad-except
        pass


def install_first_account_tree(app, tree_id: str) -> None:
    """Give the first account, created in the window, the desktop tree.

    While no account exists, the sign-in page offers to create one through
    gramps-web-api's POST /api/users/<name>/create_owner/, which makes a
    site admin with no tree. On the desktop that account should open the
    desktop tree straight away, as the built-in admin account of earlier
    versions did, so right after the server creates it, it is given the
    tree. The client signs in only after that request returns, so its token
    already carries the tree.
    """
    from flask import request

    @app.after_request
    def _assign_tree(response):
        if (
            request.method == "POST"
            and request.endpoint == "api.user_create_owner"
            and response.status_code == 201
        ):
            from gramps_webapi.auth import User, user_db

            name = (request.view_args or {}).get("user_name")
            user = user_db.session.query(User).filter_by(name=name).first()
            if user is not None and user.tree is None:
                user.tree = tree_id
                user_db.session.commit()
        return response


def count_accounts(app) -> int:
    """How many accounts exist (0 until someone creates the first one)."""
    from gramps_webapi.auth import User, user_db

    with app.app_context():
        return user_db.session.query(User).count()


def has_default_admin_password(app) -> bool:
    """True while the account earlier versions created still has its
    built-in password."""
    from gramps_webapi.auth import authorized

    with app.app_context():
        try:
            return authorized(LEGACY_ADMIN_USER, LEGACY_ADMIN_PASSWORD)
        except Exception:
            return False


# Werkzeug, the server before waitress, had no upload size limit; waitress
# defaults to 1 GiB, which a big media import could pass.
MAX_UPLOAD_BYTES = 1 << 40


def make_server(app):
    """The app's web server: waitress, a production server (Flask's own
    one warns "Do not use it in a production deployment" at every start),
    with one thread, so requests are handled one at a time -- see main().
    Binds the port here, on the calling thread."""
    from waitress.server import create_server

    return create_server(
        app,
        # waitress refuses "", which Werkzeug took as every IPv4 address.
        host=HOST or "0.0.0.0",
        port=PORT,
        threads=1,
        max_request_body_size=MAX_UPLOAD_BYTES,
    )


def check_window(keep_download_marks: bool) -> int:
    """--check-window: load the native window's libraries the same way a
    real launch does (minus the server and the window itself), and say
    whether they work. CI runs it on a simulated download, see
    build-standalone.yml."""
    if windows_webview.is_windows_build() and not keep_download_marks:
        removed = windows_webview.remove_download_marks(resource_path())
        print(f"Removed the downloaded-file tag from {removed} DLLs")
    if sys.platform == "win32":
        problem = windows_webview.window_problem(resource_path())
        print(f"Problem found before loading: {problem[0] if problem else 'none'}")
    try:
        # Not `from webview import guilib`: webview/__init__.py has a
        # variable of that name (None until started) hiding the module.
        import importlib

        backend = importlib.import_module("webview.guilib").initialize()
    except Exception:
        traceback.print_exc()
        print("The native window's libraries did not load")
        return 1
    # On Windows, pywebview without WebView2 "works" through Internet
    # Explorer's engine, which can't run the app.
    if sys.platform == "win32" and not getattr(backend, "is_chromium", False):
        print(f"Loaded {backend.__name__}, but without WebView2")
        return 1
    print(f"The native window's libraries loaded ({backend.__name__})")
    return 0


def run_in_browser(server_thread: Thread, gramps_trees_in_place, stop: Event, notice=None) -> None:
    """Open the app in the default browser and keep serving it until the
    person quits. `notice`, if given, is called first: a message box saying
    why there's no window of its own."""
    if notice is not None:
        notice()
    gramps_trees_in_place.pick_folder = browser_folder_picker()
    webbrowser.open(local_url())
    print("Press Control+C to quit")
    wait_for_shutdown(server_thread, stop)


def windows_notice(key: str, message: str, link: str | None = None):
    """A notice for run_in_browser(), on the Windows app only (a source
    run on Windows has its console and the log)."""
    if not windows_webview.is_windows_build():
        return None
    return lambda: windows_webview.notice_once(
        key,
        data_path(WINDOW_NOTICE_FILE),
        lambda: windows_webview.show_notice(message, link),
    )


def main() -> None:
    global HOST, PORT
    args = parse_args()
    if args.check_window:
        sys.exit(check_window(args.keep_download_marks))
    HOST, PORT = args.host, args.port
    try:
        # Before start_log(), which would take the running copy's log away.
        if make_way():
            return
    except StartupError as exc:
        show_startup_error(str(exc))
        sys.exit(1)
    log_path = start_log()
    # Used only to word the console message below -- ensure_setup() itself
    # always runs and is safe to repeat, see its own docstring.
    first_run = not os.path.isfile(data_path("users.sqlite"))
    try:
        check_port_available()
    except StartupError as exc:
        show_startup_error(str(exc))
        sys.exit(1)
    ensure_gramps_dirs()
    # Before anything else imports Gramps, which creates the startup locale.
    start_gramps_locale_in_english()
    config = build_config()

    # Before create_app(), which may already read tables a pending
    # migration changes.
    try:
        migrate_user_db(data_path("users.sqlite"))
    except StartupError as exc:
        show_startup_error(str(exc))
        sys.exit(1)

    from gramps_webapi.app import create_app

    app = create_app(config=config, config_from_env=False)
    fix_script_mime_types()
    install_avif_transcoder(app)
    this_copy = running_copy.RunningCopy(data_path(), PORT, shared=not is_loopback(HOST))
    this_copy.install(app)
    install_host_check(app, allowed_host_names(args.allow_host))
    gramps_trees_in_place = install_gramps_trees(app)
    # Another version started meanwhile must not cut a move off.
    this_copy.busy = install_tree_moves(app).busy

    print(
        f"{'First run -- setting up' if first_run else 'Checking'} "
        f"tree in {data_path()} ..."
    )
    tree_id = ensure_setup(app)
    install_first_account_tree(app, tree_id)

    # The server blocks, so it runs on a background thread; the webview
    # needs the main thread for its native event loop (required on
    # macOS/Cocoa, and pywebview enforces it on every platform for
    # consistency).
    #
    # One thread (see make_server()) is deliberate, not a missed perf
    # knob: Gramps' sqlite DBAPI
    # backend (gramps/gen/db/generic.py's close()) calls
    # self._set_all_metadata() -- a write -- *before* self._close(), with
    # no try/finally between them. Two connections racing under a threaded
    # server (e.g. a large import's teardown overlapping the page reload's
    # own requests) can make that metadata write hit SQLite's "database is
    # locked", which raises out of close() before self._close() ever runs
    # -- leaking that connection's lock permanently, wedging the tree for
    # every future request until the whole process is killed. Confirmed
    # live: a real ~10k-object import followed immediately by the client's
    # post-import reload reproduced exactly this, and it never recovered.
    # This is a single-user local app with no need for concurrent
    # request handling, so serializing every request through one thread
    # sidesteps the race entirely rather than patching around it here.
    server = make_server(app)
    server_thread = Thread(target=server.run, daemon=True)
    server_thread.start()
    wait_for_server(server_thread)
    this_copy.note()
    atexit.register(this_copy.forget)
    print(f"Gramps Connect Desktop running at {local_url()}")
    no_accounts = count_accounts(app) == 0
    default_password = not no_accounts and has_default_admin_password(app)
    if no_accounts:
        print("No account yet: create yours in the window that opens.")
    elif default_password:
        print(
            f"The '{LEGACY_ADMIN_USER}' account still has its built-in password "
            f"'{LEGACY_ADMIN_PASSWORD}': change it (your user menu -> Profile)."
        )
    if not is_loopback(HOST):
        lan = lan_address() if HOST in _WILDCARD_HOSTS else HOST
        if lan:
            print(f"Other machines on your network can connect at http://{lan}:{PORT}")
        if no_accounts:
            print(
                "WARNING: listening beyond this computer -- whoever opens it "
                "first creates the administrator account, so create yours now."
            )
        elif default_password:
            print(
                "WARNING: listening beyond this computer -- anyone who can reach "
                f"it can sign in as '{LEGACY_ADMIN_USER}' until you change that password."
            )

    # --browser is an opt-in escape hatch for the native window on
    # macOS/Windows -- e.g. a tester who prefers their browser's
    # devtools/extensions, or is hitting a webview-specific bug and wants
    # to confirm it's the webview and not the app itself.
    if sys.platform.startswith("linux") or args.browser:
        # Linux's only pywebview backend here is GTK/WebKitGTK, which lags
        # upstream WebKit/Chromium enough to have already produced two
        # confirmed bugs (PointerEvents never dispatched, breaking
        # terra-draw's drag; ALLOW_DOWNLOADS's decision.download() called
        # with nothing listening, silently dropping report/export
        # downloads) plus an unverified one (ES module Worker support,
        # needed by the Pyodide add-on PoC). Rather than chase WebKitGTK
        # compatibility issue by issue, Linux always opens in the tester's
        # own actual browser instead of a native window -- whatever they
        # already have there is a real, currently-maintained engine, the
        # same tradeoff the except branch below already falls back to when
        # no native backend is found at all. --browser takes the same path
        # deliberately, on any platform.
        reason = "Linux" if sys.platform.startswith("linux") else "--browser was given"
        print(f"{reason}: opening in your default browser instead of a native window ...")
        run_in_browser(server_thread, gramps_trees_in_place, this_copy.stop)
        return

    if windows_webview.is_windows_build():
        # Before anything loads pythonnet, see windows_webview's docstring.
        removed = windows_webview.remove_download_marks(resource_path())
        if removed:
            log_only(f"Removed the downloaded-file tag from {removed} DLLs")
        problem = windows_webview.window_problem(resource_path())
        if problem:
            key, message, link = problem
            print(f"No native window ({key}) -- opening in your browser instead.")
            log_only(message)
            run_in_browser(
                server_thread, gramps_trees_in_place, this_copy.stop, windows_notice(key, message, link)
            )
            return

    # Only macOS (WKWebView) and Windows (WebView2) reach here now -- Linux
    # returned above. pywebview defaults ALLOW_DOWNLOADS to False, which on
    # the GTK backend used to mean it never even connected WebKit's
    # download-started signal -- clicking a report/export "Download" link
    # still got marked for download internally (on_navigation's
    # decide-policy handler calls decision.download() regardless), but
    # nothing was listening for it, so it silently vanished with no error,
    # dialog, or file. Left enabled here too since it's harmless on the
    # remaining backends (each just wires up its own native save dialog).
    webview.settings["ALLOW_DOWNLOADS"] = True

    webview.create_window(APP_NAME, local_url())
    import gramps_trees

    gramps_trees_in_place.pick_folder = gramps_trees.webview_folder_picker()
    try:
        # webview.start() resolves the platform backend (WKWebView on
        # macOS, WebView2 on Windows) before showing anything -- it raises
        # WebViewException synchronously if none is found, so this is a
        # safe point to fall back rather than a partial/failed launch.
        #
        # private_mode=False: pywebview defaults to private_mode=True, which
        # (at least on the GTK backend this was found against) explicitly
        # disables local storage/IndexedDB -- not flaky, just off. That
        # breaks anything using localStorage with no defensive try/catch
        # (confirmed live, pre-dating the Linux-goes-to-a-browser branch
        # above: browserNotifications.ts's notifyBrowser(), fired on
        # report/job completion, threw "Can't find variable: localStorage"
        # since the API isn't merely empty but doesn't exist as a global at
        # all), and silently no-ops column-width/search-state/map-viewport
        # persistence besides. This is a single-user local app that already
        # persists real data to disk (GRAMPSHOME under DATA_DIR) -- there's
        # no incognito-style privacy need here, so private browsing was
        # actively working against the app's own design. storage_path keeps
        # the resulting profile under DATA_DIR too, consistent with "delete
        # this folder to reset" covering everything, not just the tree.
        this_copy.window = True
        webview.start(private_mode=False, storage_path=data_path("webkit-storage"))
    except Exception as exc:
        this_copy.window = False
        # webview.WebViewException covers "no backend found at all", but a
        # host whose native bindings import fine yet fail at actual use --
        # e.g. an ABI/library-version mismatch -- can surface as some other
        # exception type from deep inside pywebview's platform backend.
        # Anything here means no working native window either way, so fall
        # back the same way rather than crashing.
        print(f"Native webview backend unavailable ({exc}) -- opening in your browser instead.")
        log_only(traceback.format_exc())
        run_in_browser(
            server_thread,
            gramps_trees_in_place,
            this_copy.stop,
            windows_notice(
                f"failed: {type(exc).__name__}", windows_webview.failure_message(log_path)
            ),
        )


if __name__ == "__main__":
    main()
