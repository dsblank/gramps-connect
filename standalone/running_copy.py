"""What to do when Gramps Connect is started while a copy is running.

On Linux, and wherever there is no window of its own, the app keeps running
after its browser tab is closed, and nothing shows that it does. So:

- the same version: open it in the browser again;
- another version (the app was just updated): stop it, and start this one;
- one that is working on something, is shared with the network, or has a
  window of its own, where stopping it could lose what is being typed: leave
  it alone and say what to do.

A running copy notes itself in its data folder, with a secret that only
someone who can read that folder has, and answers to it at PATH. The server
handles one request at a time, so a copy that doesn't answer is busy.

Copies from before this can't be asked. On Linux they are found through
/proc and stopped like with Control+C in their terminal, if they aren't busy.
"""

from __future__ import annotations

import hmac
import json
import os
import secrets
import signal
import sys
import time
import urllib.error
import urllib.request
from threading import Event
from typing import Callable
from urllib.parse import parse_qsl

PATH = "/api/desktop/running"
SECRET_HEADER = "X-Running-Secret"
ANSWER_SECONDS = 4.0
STOP_SECONDS = 15.0

BUSY = (
    "Gramps Connect is already running and is working on something, such as an "
    "import or a move to a host. Wait until it has finished, then start it again."
)
ALREADY_OPEN = "Gramps Connect is already open. Look for its window."
IN_WINDOW = (
    "Gramps Connect is already open in another window. To use the version you "
    "just started, close that window first, then start it again."
)
SHARED = (
    "Another version of Gramps Connect is already running, and other computers "
    "can use it. Stop it where it was started, then start this one again."
)


class CannotTakeOver(RuntimeError):
    """The running copy stays. str() says what the person can do."""


def build_id() -> str:
    """Tells one version of the app from another, also two test builds with
    the same version number."""
    program = sys.executable if getattr(sys, "frozen", False) else __file__
    try:
        return str(int(os.path.getmtime(program)))
    except OSError:
        return "unknown"


def _note_path(folder: str, port: int) -> str:
    return os.path.join(folder, f"running-{port}.json")


# -- the running copy --------------------------------------------------------


class RunningCopy:
    """This process, as the next one to start finds it."""

    def __init__(self, folder: str, port: int, shared: bool) -> None:
        self.stop = Event()
        self.build = build_id()  # now: the file may be replaced while we run
        self.window = False
        self.busy: Callable[[], bool] = lambda: False
        self._path = _note_path(folder, port)
        self._shared = shared
        self._secret = secrets.token_urlsafe(32)

    def install(self, app) -> None:
        """Answer at PATH, before gramps-web-api sees the request."""
        inner = app.wsgi_app

        def wsgi_app(environ, start_response):
            if environ.get("PATH_INFO") == PATH and environ["REQUEST_METHOD"] == "POST":
                given = environ.get("HTTP_" + SECRET_HEADER.upper().replace("-", "_"), "")
                if hmac.compare_digest(given.encode("latin-1"), self._secret.encode()):
                    return self._answer(environ, start_response)
            if self.stop.is_set():
                return _reply(start_response, "503 Service Unavailable", {"stopping": True})
            return inner(environ, start_response)

        app.wsgi_app = wsgi_app

    def _answer(self, environ, start_response):
        busy = self.busy()
        # Decided here, so that nothing can begin between asking and stopping.
        asked = dict(parse_qsl(environ.get("QUERY_STRING", "")))
        same = asked.get("unless") == self.build
        # Having been busy, this may come to it only after the other gave up.
        late = time.time() > float(asked.get("until", 0))
        stopping = not (same or late or busy or self.window or self._shared)
        if stopping:
            self.stop.set()
        return _reply(start_response, "200 OK", {
            "build": self.build, "window": self.window, "shared": self._shared,
            "busy": busy, "stopping": stopping,
        })

    def note(self) -> None:
        """Say that we run. Not being able to only means that the next copy
        can't ask us anything."""
        try:
            if os.path.exists(self._path):
                os.remove(self._path)  # its permissions could be another's
            fd = os.open(self._path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w", encoding="utf8") as f:
                json.dump({"secret": self._secret}, f)
        except OSError:
            pass

    def forget(self) -> None:
        if _read_secret(self._path) == self._secret:
            try:
                os.remove(self._path)
            except OSError:
                pass


def _reply(start_response, status: str, body: dict):
    data = json.dumps(body).encode()
    start_response(status, [("Content-Type", "application/json"), ("Content-Length", str(len(data)))])
    return [data]


def _read_secret(path: str) -> str | None:
    try:
        with open(path, encoding="utf8") as f:
            return json.load(f)["secret"]
    except (OSError, ValueError, KeyError, TypeError):
        return None


# -- the copy that starts ----------------------------------------------------

# Never through a proxy: this is about our own computer.
_open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open


def make_way(folder: str, port: int, url: str, port_is_free: Callable[[], bool]) -> str:
    """Call when the port is taken. Returns "open" if the running copy can be
    used as it is, "stopped" if it has made way, or "unknown" if it's some
    other program. Raises CannotTakeOver."""
    secret = _read_secret(_note_path(folder, port))
    answer = _ask(url, secret) if secret else None
    if answer is not None:
        if answer["build"] == build_id():
            if answer["window"]:
                raise CannotTakeOver(ALREADY_OPEN)
            return "open"
        if not answer["stopping"]:
            raise CannotTakeOver(
                BUSY if answer["busy"] else IN_WINDOW if answer["window"] else SHARED
            )
    else:
        pid = _older_copy(folder, port)
        if pid is None:
            return "unknown"
        if _shared_with_network(pid):
            raise CannotTakeOver(SHARED)
        if not _answers(url):
            raise CannotTakeOver(BUSY)
        # It isn't working on a request, and everything it was told to save is
        # on the disk. Control+C does nothing to one started in a script's
        # background, so then it's told the other usual way.
        os.kill(pid, signal.SIGINT)
        if not _wait_for(port_is_free, 3):
            os.kill(pid, signal.SIGTERM)
    if not _wait_for(port_is_free):
        raise CannotTakeOver(BUSY)
    return "stopped"


def _ask(url: str, secret: str) -> dict | None:
    """None if that isn't the copy the secret is from."""
    until = time.time() + ANSWER_SECONDS
    request = urllib.request.Request(
        f"{url}{PATH}?unless={build_id()}&until={until}", data=b"", headers={SECRET_HEADER: secret}
    )
    try:
        with _open(request, timeout=ANSWER_SECONDS) as response:
            answer = json.load(response)
        return answer if isinstance(answer, dict) and "build" in answer else None
    except urllib.error.HTTPError:
        return None
    except TimeoutError:
        raise CannotTakeOver(BUSY) from None
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, TimeoutError):
            raise CannotTakeOver(BUSY) from None
        return None
    except (OSError, ValueError):
        return None


def _answers(url: str) -> bool:
    try:
        with _open(url + "/", timeout=ANSWER_SECONDS):
            return True
    except (OSError, ValueError):
        return False


def _wait_for(done: Callable[[], bool], seconds: float = STOP_SECONDS) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if done():
            return True
        time.sleep(0.1)
    return False


# -- copies from before they could be asked (Linux) --------------------------

PROGRAM = "gramps-connect-desktop"


def _older_copy(folder: str, port: int) -> int | None:
    """The process of the person's own Gramps Connect at this port, using the
    same data folder."""
    if not sys.platform.startswith("linux"):
        return None
    sockets = {f"socket:[{inode}]" for inode in _listening(port)}
    for name in os.listdir("/proc") if sockets else ():
        if not name.isdigit() or int(name) == os.getpid():
            continue
        proc = f"/proc/{name}"
        try:
            # An updated program's file is gone: "... (deleted)".
            exe = os.readlink(f"{proc}/exe").removesuffix(" (deleted)")
            if os.path.basename(exe) != PROGRAM or os.stat(proc).st_uid != os.getuid():
                continue
            if not any(_link(f"{proc}/fd/{fd}") in sockets for fd in os.listdir(f"{proc}/fd")):
                continue
            with open(f"{proc}/environ", "rb") as f:
                env = dict(e.split(b"=", 1) for e in f.read().split(b"\0") if b"=" in e)
        except OSError:
            continue  # not ours, or just gone
        theirs = os.fsdecode(env.get(b"GRAMPS_CONNECT_DESKTOP_DIR", b"")) or os.path.join(
            os.fsdecode(env.get(b"HOME", b"")), f".{PROGRAM}"
        )
        if os.path.realpath(theirs) == os.path.realpath(folder):
            return int(name)
    return None


def _link(path: str) -> str:
    try:
        return os.readlink(path)
    except OSError:
        return ""


def _listening(port: int) -> set[str]:
    found = set()
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        try:
            with open(table, encoding="ascii") as f:
                rows = [line.split() for line in f.readlines()[1:]]
        except OSError:
            continue
        found |= {r[9] for r in rows if r[3] == "0A" and int(r[1].rsplit(":", 1)[1], 16) == port}
    return found


def _shared_with_network(pid: int) -> bool:
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            args = f.read().split(b"\0")
    except OSError:
        return False
    return any(arg == b"--host" or arg.startswith(b"--host=") for arg in args)
