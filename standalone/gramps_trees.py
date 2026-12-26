"""Use a desktop Gramps tree in place: the very same database and media.

A Gramps 6.0 family tree is a folder (sqlite.db, database.txt, name.txt,
meta_data.db). gramps-web-api lists every folder in its grampsdb/ directory
as a tree, so a *link* there to the Gramps tree's own folder makes it a
tree of this app without copying anything. Likewise a link at
media/<tree id> to the folder Gramps keeps its media in.

Nothing here ever deletes, moves or rewrites the person's Gramps files:
linking creates two links, and "stop using" removes only those links.

Rules that keep this safe, each enforced below or in install():

- Matching version only. The tree's schema version must equal the one the
  bundled Gramps writes. An older tree would be read with the wrong format
  and a newer one can't be read at all; this app never upgrades a
  person's own file, so either way the tree is refused, both when it is
  added and on every later request.
- One writer at a time. Gramps writes a `lock` file while it has the tree
  open, and gramps-web-api refuses writes while it exists, so the tree is
  read-only here while it is open in Gramps. install() turns that refusal
  into a plain message instead of a server error.
- Changes made in Gramps reach this app's caches. The server's own history
  only sees changes made through it, so TreeWatcher notices the database
  changing while Gramps had it open (or while this app wasn't running),
  marks the search index for an update, and moves the tree's `changed`
  stamp, which the client compares against its cached views.

Media paths: only paths relative to the media folder can be shown. Gramps
Web API serves files inside the tree's media folder only, and an absolute
path never resolves to one through the link (tested 2026-12-05). Nothing
is rewritten; such files are counted when the tree is added and show as
missing.
"""

from __future__ import annotations

import ast
import configparser
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from typing import Callable

# What `version` in a tree's metadata must be: the schema the bundled
# Gramps reads and writes (gramps.gen.db.generic.DbGeneric.VERSION).
try:
    from gramps.gen.db.generic import DbGeneric

    GRAMPS_SCHEMA = int(DbGeneric.VERSION[0])
except Exception:  # pragma: no cover - only without Gramps installed
    GRAMPS_SCHEMA = 21

STATE_FILE = "gramps-trees.json"
LOCK_FILE = "lock"
# A lock file has to be seen this many polls in a row, with no request of
# this app in flight, before it counts as Gramps having the tree open:
# gramps-web-api writes the same lock file for the length of each of its own
# write requests.
OPEN_AFTER_POLLS = 2
POLL_SECONDS = 2.0

_WINDOWS_ABS = re.compile(r"^([A-Za-z]:[\\/]|[\\/]{2})")


# ---------------------------------------------------------------- finding


def default_gramps_dirs(original_grampshome: str | None) -> list[str]:
    """Folders desktop Gramps may keep its trees in, most likely first.

    Mirrors gramps.gen.const (USER_DATA) and config's database.path, read
    from the person's own Gramps settings, which this app can't import
    directly: GRAMPSHOME is pointed at this app's own data folder.
    """
    home = os.path.expanduser("~")
    data_dirs: list[str] = []
    config_dirs: list[str] = []
    if original_grampshome:
        data_dirs.append(os.path.join(original_grampshome, "gramps"))
        config_dirs.append(os.path.join(original_grampshome, "gramps"))
    elif sys.platform == "win32":
        appdata = os.environ.get("APPDATA") or os.path.join(home, "AppData", "Roaming")
        data_dirs.append(os.path.join(appdata, "gramps"))
        config_dirs.append(os.path.join(appdata, "gramps"))
    else:
        xdg_data = os.environ.get("XDG_DATA_HOME") or os.path.join(home, ".local", "share")
        xdg_config = os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config")
        data_dirs.append(os.path.join(xdg_data, "gramps"))
        config_dirs.append(os.path.join(xdg_config, "gramps"))
        if sys.platform == "darwin":
            support = os.path.join(home, "Library", "Application Support", "gramps")
            data_dirs.append(support)
            config_dirs.append(support)
        data_dirs.append(os.path.join(home, ".gramps"))
        config_dirs.append(os.path.join(home, ".gramps"))

    found: list[str] = []
    for config_dir in config_dirs:
        path = _ini_database_path(os.path.join(config_dir, "gramps60", "gramps.ini"))
        if path:
            found.append(path)
    found.extend(os.path.join(d, "grampsdb") for d in data_dirs)
    unique: list[str] = []
    for path in found:
        path = os.path.abspath(os.path.expanduser(path))
        if path not in unique:
            unique.append(path)
    return unique


def _ini_database_path(ini: str) -> str | None:
    """database.path from a Gramps gramps.ini, if set there."""
    if not os.path.isfile(ini):
        return None
    parser = configparser.RawConfigParser()
    try:
        parser.read(ini, encoding="utf8")
        raw = parser.get("database", "path", fallback=None)
        if raw is None:
            return None
        value = ast.literal_eval(raw.strip())
        return value if isinstance(value, str) and value else None
    except Exception:
        return None


def _connect_ro(db_file: str) -> sqlite3.Connection:
    uri = "file:" + db_file.replace("?", "%3f").replace("#", "%23") + "?mode=ro"
    return sqlite3.connect(uri, uri=True, timeout=5)


def _metadata(con: sqlite3.Connection, setting: str):
    row = con.execute("SELECT json_data FROM metadata WHERE setting = ?", (setting,)).fetchone()
    if not row or row[0] is None:
        return None
    try:
        return json.loads(row[0]).get("value")
    except (ValueError, AttributeError):
        return None


def expand_media_path(raw: str | None, tree_dir: str) -> str:
    """The tree's base media folder as Gramps would use it ("" if unset).

    Gramps expands ~ and environment variables and reads a relative base
    path as relative to the tree's own folder.
    """
    if not raw:
        return ""
    path = os.path.expandvars(os.path.expanduser(raw))
    if not os.path.isabs(path):
        path = os.path.join(tree_dir, path)
    return os.path.normpath(path)


def lock_info(tree_dir: str) -> dict | None:
    """Who locked the tree and since when, from Gramps' lock file, or None.

    Gramps writes "user@host" into it while the tree is open. A lock left
    behind when Gramps (or a script) stopped without closing the tree
    looks exactly the same, which is why unlocking is offered at all.
    """
    path = os.path.join(tree_dir, LOCK_FILE)
    try:
        since = os.path.getmtime(path)
        with open(path, encoding="utf8", errors="replace") as f:
            by = f.read().strip()
    except OSError:
        return None
    return {"by": by, "since": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(since))}


def unlock(tree_dir: str) -> bool:
    """Remove Gramps' lock file from a tree folder, as Gramps' own "break
    lock" does. Only ever that file, and only in a Gramps tree folder."""
    if not os.path.isfile(os.path.join(tree_dir, "database.txt")):
        raise ValueError("not_a_tree")
    path = os.path.join(tree_dir, LOCK_FILE)
    if not os.path.isfile(path):
        return False
    os.remove(path)
    return True


def read_tree(path: str) -> dict:
    """Describe a Gramps tree folder, and say why it can't be used, if so.

    Reads the database read-only with plain sqlite3, never through Gramps,
    so looking at a tree writes nothing (not even a lock file).
    """
    path = os.path.abspath(os.path.expanduser(path))
    info: dict = {
        "path": path,
        "name": "",
        "people": None,
        "schema": None,
        "media_path": "",
        "open_in_gramps": os.path.exists(os.path.join(path, LOCK_FILE)),
        "lock": lock_info(path),
        "problem": None,
    }
    try:
        with open(os.path.join(path, "name.txt"), encoding="utf8") as f:
            info["name"] = f.read().strip()
    except OSError:
        info["name"] = os.path.basename(path)
    backend_file = os.path.join(path, "database.txt")
    if not os.path.isdir(path):
        info["problem"] = "not_found"
        return info
    if not os.path.isfile(backend_file):
        info["problem"] = "not_a_tree"
        return info
    with open(backend_file, encoding="utf8") as f:
        backend = f.read().strip()
    if backend != "sqlite":
        info["problem"] = "not_sqlite"
        info["backend"] = backend
        return info
    db_file = os.path.join(path, "sqlite.db")
    if not os.path.isfile(db_file):
        info["problem"] = "not_a_tree"
        return info
    try:
        con = _connect_ro(db_file)
        try:
            version = _metadata(con, "version")
            info["schema"] = int(version) if version is not None else None
            info["media_path"] = expand_media_path(_metadata(con, "media-path"), path)
            info["people"] = con.execute("SELECT COUNT(*) FROM person").fetchone()[0]
        finally:
            con.close()
    except (sqlite3.Error, ValueError, TypeError):
        info["problem"] = "unreadable"
        return info
    info["problem"] = schema_problem(info["schema"])
    return info


def current_problem(path: str) -> str | None:
    """Why the tree can't be used right now, checked straight from its
    files: cheap enough for every request (one read-only query), so a tree
    Gramps upgraded a moment ago is refused before the server opens it."""
    db_file = os.path.join(path, "sqlite.db")
    if not os.path.isfile(db_file):
        return "not_found" if not os.path.isdir(path) else "not_a_tree"
    try:
        con = _connect_ro(db_file)
        try:
            version = _metadata(con, "version")
        finally:
            con.close()
        return schema_problem(int(version) if version is not None else None)
    except (sqlite3.Error, ValueError, TypeError):
        return "unreadable"


def schema_problem(schema: int | None) -> str | None:
    """None if this app can use a tree with this schema version."""
    if schema is None:
        return "unreadable"
    if schema < GRAMPS_SCHEMA:
        return "schema_older"
    if schema > GRAMPS_SCHEMA:
        return "schema_newer"
    return None


def list_gramps_trees(dirs: list[str]) -> list[dict]:
    """Every tree folder in the given Gramps tree directories."""
    trees: list[dict] = []
    for base in dirs:
        if not os.path.isdir(base):
            continue
        for entry in sorted(os.listdir(base)):
            full = os.path.join(base, entry)
            if os.path.isfile(os.path.join(full, "database.txt")):
                trees.append(read_tree(full))
    return trees


def is_absolute_media_path(path: str) -> bool:
    return os.path.isabs(path) or bool(_WINDOWS_ABS.match(path))


def media_report(tree_dir: str, media_dir: str, examples: int = 5) -> dict:
    """Which of the tree's media files this app will be able to show.

    Mirrors what gramps-web-api does with a media path: a relative path is
    looked up inside the media folder and must stay inside it.
    """
    counts = {"total": 0, "shown": 0, "absolute": 0, "outside": 0, "missing": 0}
    samples: dict[str, list[str]] = {"absolute": [], "outside": [], "missing": []}
    base = os.path.realpath(media_dir) if media_dir else ""
    con = _connect_ro(os.path.join(tree_dir, "sqlite.db"))
    try:
        rows = con.execute("SELECT path FROM media").fetchall()
    finally:
        con.close()
    for (stored,) in rows:
        stored = stored or ""
        counts["total"] += 1
        if is_absolute_media_path(stored):
            kind = "absolute"
        elif not base:
            kind = "missing"
        else:
            full = os.path.realpath(os.path.join(base, stored.replace("\\", "/")))
            if os.path.commonpath([base, full]) != base:
                kind = "outside"
            elif not os.path.isfile(full):
                kind = "missing"
            else:
                kind = "shown"
        counts[kind] += 1
        if kind != "shown" and len(samples[kind]) < examples:
            samples[kind].append(stored)
    return {**counts, "examples": samples}


# ---------------------------------------------------------------- links


def is_dir_link(path: str) -> bool:
    """A symlink, or on Windows a directory junction."""
    if os.path.islink(path):
        return True
    isjunction = getattr(os.path, "isjunction", None)
    return bool(isjunction and isjunction(path))


def make_dir_link(target: str, link: str) -> None:
    """Link `link` to the folder `target`.

    Windows gets a directory junction: unlike a symlink it needs no
    administrator rights or developer mode.
    """
    if sys.platform == "win32":
        import _winapi

        _winapi.CreateJunction(target, link)
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_dir_link(link: str) -> None:
    """Remove a link made by make_dir_link(), never what it points to."""
    if not os.path.lexists(link):
        return
    if not is_dir_link(link):
        raise ValueError(f"{link} is not a link; not removing it")
    if os.path.islink(link):
        os.unlink(link)
    else:
        os.rmdir(link)  # a junction: removes the junction only


class GrampsTrees:
    """The trees used in place, their links, and what's known about them.

    State lives in STATE_FILE in this app's data folder, keyed by tree id
    (the link's name, a UUID; see link()).
    """

    def __init__(self, data_path: Callable[..., str], gramps_dirs: list[str]):
        self.data_path = data_path
        self.gramps_dirs = gramps_dirs
        # Set by the launcher once it knows how the app is shown.
        self.pick_folder: FolderPicker | None = None
        self.lock = threading.RLock()
        self.state: dict[str, dict] = self._load()

    # state file
    def _load(self) -> dict:
        try:
            with open(self.data_path(STATE_FILE), encoding="utf8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def save(self) -> None:
        with self.lock:
            tmp = self.data_path(STATE_FILE + ".tmp")
            with open(tmp, "w", encoding="utf8") as f:
                json.dump(self.state, f, indent=2)
            os.replace(tmp, self.data_path(STATE_FILE))

    def tree_link(self, tree_id: str) -> str:
        return self.data_path("gramps", "grampsdb", tree_id)

    def media_link(self, tree_id: str) -> str:
        return self.data_path("media", tree_id)

    def linked_id_for(self, path: str) -> str | None:
        real = os.path.realpath(path)
        for tree_id, entry in self.state.items():
            if os.path.realpath(entry["db_path"]) == real:
                return tree_id
        return None

    def available(self) -> list[dict]:
        trees = list_gramps_trees(self.gramps_dirs)
        for tree in trees:
            tree["linked_as"] = self.linked_id_for(tree["path"])
        return trees

    def check(self, db_path: str, media_path: str | None) -> dict:
        """What adding this tree would do, without doing it."""
        info = read_tree(db_path)
        own = os.path.realpath(self.data_path())
        if os.path.commonpath([own, os.path.realpath(info["path"])]) == own:
            info["problem"] = "own_tree"
        if not info["problem"] and self.linked_id_for(info["path"]):
            info["problem"] = "already_linked"
        media = os.path.abspath(os.path.expanduser(media_path)) if media_path else info["media_path"]
        info["chosen_media_path"] = media
        if info["problem"] is None:
            if media and not os.path.isdir(media):
                # Not a reason to refuse the tree: it's used without its
                # media, which then shows as missing.
                info["media_problem"] = "media_not_found"
            info["media"] = media_report(info["path"], media if media and os.path.isdir(media) else "")
        return info

    def link(self, db_path: str, media_path: str | None) -> dict:
        with self.lock:
            info = self.check(db_path, media_path)
            if info["problem"]:
                raise ValueError(info["problem"])
            # The link's name is the tree's id in multi-tree mode, which
            # gramps-web-api requires to match [a-zA-Z0-9_-]+. A Gramps
            # folder name usually does, but not one renamed by hand, so the
            # link gets a fresh UUID, like the trees gramps-web-api creates.
            tree_id = str(uuid.uuid4())
            link = self.tree_link(tree_id)
            if os.path.lexists(link):
                raise ValueError("name_taken")
            media_link = self.media_link(tree_id)
            if os.path.lexists(media_link):
                if is_dir_link(media_link) or os.listdir(media_link):
                    raise ValueError("name_taken")
                os.rmdir(media_link)  # an empty folder made for an earlier tree of that name
            media = info["chosen_media_path"]
            if media and not os.path.isdir(media):
                media = ""  # can't be found: the tree gets an empty media folder of its own
            make_dir_link(info["path"], link)
            try:
                if media:
                    make_dir_link(media, media_link)
                else:
                    os.makedirs(media_link, exist_ok=True)
            except OSError:
                remove_dir_link(link)
                raise
            self.state[tree_id] = {
                "db_path": info["path"],
                "media_path": media,
                "seen": signature(info["path"]),
                "changed": f"{time.time():.3f}",
                "needs_reindex": False,
            }
            self.save()
            return {"tree_id": tree_id, **info}

    def unlink(self, tree_id: str) -> None:
        with self.lock:
            if tree_id not in self.state:
                raise KeyError(tree_id)
            media_link = self.media_link(tree_id)
            if is_dir_link(media_link):
                remove_dir_link(media_link)
            remove_dir_link(self.tree_link(tree_id))
            del self.state[tree_id]
            self.save()


# ---------------------------------------------------------------- watching


def signature(tree_dir: str) -> list:
    """What changes when the tree's data changes."""
    sig: list = []
    for name in ("sqlite.db", "sqlite.db-wal"):
        try:
            st = os.stat(os.path.join(tree_dir, name))
            sig.extend([st.st_mtime_ns, st.st_size])
        except OSError:
            sig.extend([0, 0])
    return sig


class TreeWatcher:
    """Notices Gramps opening, changing and closing the linked trees.

    `in_flight` counts this app's own requests (install() maintains it):
    while one runs, its own lock file and writes are expected, so a poll
    then decides nothing.
    """

    def __init__(self, trees: GrampsTrees):
        self.trees = trees
        self.in_flight = 0
        self._lock_polls: dict[str, int] = {}
        self.open: dict[str, bool] = {}
        self._was_open: dict[str, bool] = {}
        self._polled: set[str] = set()
        self.problem: dict[str, str | None] = {}
        self._stop = threading.Event()

    def start(self) -> None:
        self.poll()
        threading.Thread(target=self._run, daemon=True, name="gramps-tree-watcher").start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        while not self._stop.wait(POLL_SECONDS):
            try:
                self.poll()
            except Exception as exc:  # never let the watcher die
                print(f"Watching Gramps trees: {exc}")

    def poll(self) -> None:
        with self.trees.lock:
            changed_state = False
            for tree_id, entry in list(self.trees.state.items()):
                tree_dir = entry["db_path"]
                info = read_tree(tree_dir)
                problem = info["problem"]
                if problem == "unreadable" and info["open_in_gramps"]:
                    # Possibly mid-write in Gramps: keep what was known
                    # until a later poll can tell. Requests are checked on
                    # their own anyway (current_problem()).
                    problem = self.problem.get(tree_id, problem)
                self.problem[tree_id] = problem
                if self.in_flight:
                    continue
                locked = info["open_in_gramps"]
                polls = self._lock_polls.get(tree_id, 0) + 1 if locked else 0
                self._lock_polls[tree_id] = polls
                if polls >= OPEN_AFTER_POLLS:
                    self.open[tree_id] = True
                    self._was_open[tree_id] = True
                    continue
                if locked:
                    continue  # not sure yet whose lock it is
                self.open[tree_id] = False
                sig = signature(tree_dir)
                if sig != entry.get("seen"):
                    # This app's own writes change it too, and are simply
                    # absorbed. A change counts as made in Gramps when the
                    # tree was seen open since the last poll, or when it
                    # happened while this app wasn't running (first poll).
                    if self._was_open.get(tree_id) or tree_id not in self._polled:
                        entry["changed"] = f"{time.time():.3f}"
                        entry["needs_reindex"] = True
                    entry["seen"] = sig
                    changed_state = True
                self._was_open[tree_id] = False
                self._polled.add(tree_id)
            if changed_state:
                self.trees.save()

    def status(self, tree_id: str | None) -> dict:
        entry = self.trees.state.get(tree_id or "")
        if entry is None:
            return {"linked": False}
        return {
            "linked": True,
            "db_path": entry["db_path"],
            "media_path": entry["media_path"],
            "open_in_gramps": bool(self.open.get(tree_id, False)),
            "lock": lock_info(entry["db_path"]) if self.open.get(tree_id) else None,
            "changed": entry.get("changed", ""),
            "problem": self.problem.get(tree_id),
            "schema": GRAMPS_SCHEMA,
        }


# ---------------------------------------------------------------- folder dialogs

# A page can't learn a folder's path from the browser's own folder picker
# (it gets the folder's contents, never where it is), so the launcher shows
# the operating system's folder dialog instead and returns the path. It
# runs on the computer the launcher runs on, so install() only offers it to
# requests from that same computer.

FolderPicker = Callable[[str, str], "str | None"]


def _system_env() -> dict:
    """The environment for a system program started from a frozen build.

    PyInstaller points LD_LIBRARY_PATH at the bundle's own libraries, which
    can break system programs such as zenity; it keeps the original in
    LD_LIBRARY_PATH_ORIG.
    """
    env = dict(os.environ)
    if "LD_LIBRARY_PATH_ORIG" in env:
        env["LD_LIBRARY_PATH"] = env["LD_LIBRARY_PATH_ORIG"]
    elif getattr(sys, "frozen", False):
        env.pop("LD_LIBRARY_PATH", None)
    return env


def linux_folder_picker() -> FolderPicker | None:
    """The desktop's own folder dialog through zenity (GNOME and most
    others) or kdialog (KDE), or None if neither is installed."""
    zenity = shutil.which("zenity")
    kdialog = shutil.which("kdialog")
    if not zenity and not kdialog:
        return None

    def pick(title: str, start: str) -> str | None:
        start = start if start and os.path.isdir(start) else os.path.expanduser("~")
        if zenity:
            cmd = [zenity, "--file-selection", "--directory", f"--title={title}",
                   f"--filename={os.path.join(start, '')}"]
        else:
            cmd = [kdialog, "--getexistingdirectory", start, "--title", title]
        result = subprocess.run(cmd, capture_output=True, text=True, env=_system_env())
        chosen = result.stdout.strip()
        return chosen if result.returncode == 0 and chosen else None

    return pick


def webview_folder_picker() -> FolderPicker:
    """pywebview's native folder dialog, for the app's own window (macOS,
    Windows)."""

    def pick(title: str, start: str) -> str | None:
        import webview

        if not webview.windows:
            return None
        start = start if start and os.path.isdir(start) else os.path.expanduser("~")
        chosen = webview.windows[0].create_file_dialog(webview.FileDialog.FOLDER, directory=start)
        if not chosen:
            return None
        return chosen[0] if isinstance(chosen, (list, tuple)) else str(chosen)

    return pick


# ---------------------------------------------------------------- server


# Requests a tree that can't be used must still be able to make: signing
# in, the tree list and switching trees, and this module's own endpoints.
# Not /api/metadata/: answering it opens the tree.
_ALWAYS_ALLOWED = ("/api/desktop/", "/api/token/", "/api/trees/", "/api/users/")

_PROBLEM_MESSAGES = {
    "schema_older": "This family tree was made by an older version of Gramps. "
    "Open it in Gramps {gramps} first to bring it up to date.",
    "schema_newer": "This family tree was made by a newer version of Gramps "
    "than the one Gramps Connect uses ({gramps}), so it can't be opened here.",
    "not_found": "This family tree's folder can't be found. It may be on a drive "
    "that isn't connected.",
    "not_a_tree": "This folder isn't a Gramps family tree.",
    "not_sqlite": "Only family trees stored in SQLite, the Gramps 6 default, can be used.",
    "unreadable": "This family tree's database can't be read.",
    "own_tree": "This folder already belongs to Gramps Connect.",
    "already_linked": "Gramps Connect is already using this family tree: it's in "
    "the Family Trees list, marked Gramps. To add it again, select it there and "
    "click Stop using first.",
    "name_taken": "A tree with this name is already here.",
    "media_not_found": "The media folder can't be found.",
}


def is_this_computer(address: str | None) -> bool:
    return address in ("127.0.0.1", "::1", "::ffff:127.0.0.1")


def problem_message(problem: str) -> str:
    from gramps.version import VERSION

    return _PROBLEM_MESSAGES.get(problem, problem).format(gramps=VERSION)


def _site_admin(User, user_db):
    """The first site admin account, to record as the user behind the
    background search-index updates for trees used in place. None if there
    is no admin yet, which those updates accept."""
    from gramps_webapi.auth.const import ROLE_ADMIN

    return (
        user_db.session.query(User)
        .filter(User.role >= ROLE_ADMIN)
        .order_by(User.id)
        .first()
    )


def install(app, trees: GrampsTrees, watcher: TreeWatcher) -> None:
    """Add the endpoints and request hooks to gramps-web-api's Flask app."""
    from flask import Blueprint, jsonify, request
    from flask_jwt_extended import verify_jwt_in_request
    from gramps.gen.db.exceptions import DbUpgradeRequiredError, DbVersionError
    from gramps_webapi.api.auth import has_permissions
    from gramps_webapi.api.util import get_tree_from_jwt
    from gramps_webapi.auth.const import PERM_ADD_TREE
    from gramps_webapi.dbloader import DbLockedError

    def error(status: int, code: str, message: str = ""):
        response = jsonify({"code": status, "error": code, "message": message or code})
        response.status_code = status
        return response

    def tree_of_request() -> str | None:
        try:
            verify_jwt_in_request(optional=True)
            return get_tree_from_jwt()
        except Exception:
            return None

    @app.before_request
    def _count_and_guard():
        watcher.in_flight += 1
        path = request.path
        upgrade = re.match(r"^/api/trees/([^/]+)/migrate/?$", path)
        if upgrade and upgrade.group(1) in trees.state:
            # Never upgrade the schema of the person's own Gramps file.
            return error(409, "no_upgrade", "Upgrade this family tree in Gramps itself.")
        if not path.startswith("/api/") or path.startswith(_ALWAYS_ALLOWED):
            return None
        tree_id = tree_of_request()
        entry = trees.state.get(tree_id or "")
        if entry is None:
            return None
        # Straight from the files, not the watcher's last poll: a tree made
        # or upgraded by a newer Gramps (6.1 writes schema 22) must never be
        # opened by the bundled Gramps, not even for a moment.
        problem = current_problem(entry["db_path"])
        if problem:
            return error(409, problem, problem_message(problem))
        return None

    @app.teardown_request
    def _uncount(_exc):
        watcher.in_flight = max(0, watcher.in_flight - 1)

    @app.errorhandler(DbLockedError)
    def _locked(_exc):
        return error(
            423,
            "open_in_gramps",
            "This family tree is locked by Gramps, so nothing can be changed here. "
            "Gramps has it open, or stopped without unlocking it: close the tree in "
            "Gramps, or open and close it there, to make changes.",
        )

    @app.errorhandler(DbVersionError)
    @app.errorhandler(DbUpgradeRequiredError)
    def _version(_exc):
        return error(409, "schema_mismatch", problem_message("schema_newer"))

    bp = Blueprint("gramps_trees", __name__, url_prefix="/api/desktop")

    def require_admin():
        verify_jwt_in_request()
        if not has_permissions([PERM_ADD_TREE]):
            return error(403, "forbidden", "Only the site administrator can do this.")
        return None

    @bp.get("/hello")
    def hello():
        """Says this server is the desktop app, before anyone signs in.

        The first-account form uses it to leave out the email address,
        which only matters on a shared server (password resets, invites):
        nothing on a person's own computer sends mail.
        """
        return jsonify({"desktop": True})

    @bp.get("/status")
    def status():
        verify_jwt_in_request()
        tree_id = get_tree_from_jwt()
        entry = trees.state.get(tree_id or "")
        if entry and entry.get("needs_reindex") and not watcher.open.get(tree_id) and not watcher.problem.get(tree_id):
            _reindex(tree_id)
        return jsonify(watcher.status(tree_id))

    def _reindex(tree_id: str) -> None:
        """Bring the search index up to date with changes made in Gramps.

        Runs in the request, like every other database access here (the
        server is single-threaded on purpose, see launcher.main()). An
        index that was never built (a tree linked before linking built
        one, or whose build failed) is left to the app's own "build the
        search index" prompt.
        """
        from gramps_webapi.api.search import get_search_indexer
        from gramps_webapi.api.tasks import _search_reindex_incremental
        from gramps_webapi.auth import User, user_db

        try:
            if get_search_indexer(tree_id).is_built():
                admin = _site_admin(User, user_db)
                _search_reindex_incremental(tree=tree_id, user_id=str(admin.id) if admin else "")
            with trees.lock:
                if tree_id in trees.state:
                    trees.state[tree_id]["needs_reindex"] = False
                    trees.save()
        except Exception as exc:
            print(f"Updating the search index of {tree_id}: {exc}")

    def _build_index(tree_id: str) -> None:
        """Build a newly linked tree's search index, so searching it (View >
        Search, the board's "Add to the board") finds records from the
        start. Reading is all it needs, so it works while Gramps has the
        tree open too. Runs in the link request, which the dialog already
        waits on; if it fails, the app's own "build the search index"
        prompt is still there.
        """
        from gramps_webapi.api.search import get_search_indexer
        from gramps_webapi.api.tasks import _search_reindex_full
        from gramps_webapi.auth import User, user_db

        try:
            if not get_search_indexer(tree_id).is_built():
                admin = _site_admin(User, user_db)
                _search_reindex_full(tree=tree_id, user_id=str(admin.id) if admin else "")
        except Exception as exc:
            print(f"Building the search index of {tree_id}: {exc}")

    def from_this_computer() -> bool:
        return is_this_computer(request.remote_addr)

    @bp.get("/gramps-trees")
    def list_trees():
        denied = require_admin()
        if denied:
            return denied
        return jsonify(
            {
                "schema": GRAMPS_SCHEMA,
                "can_pick_folder": trees.pick_folder is not None and from_this_computer(),
                # Deleting puts a tree in this computer's Trash (tree_trash.py),
                # which only someone sitting at it can undo.
                "can_delete_trees": from_this_computer(),
                "recycle_bin": sys.platform == "win32",
                "folders": trees.gramps_dirs,
                "trees": trees.available(),
                "linked": {
                    tree_id: {"db_path": e["db_path"], "media_path": e["media_path"]}
                    for tree_id, e in trees.state.items()
                },
            }
        )

    def _body() -> tuple[str, str | None]:
        data = request.get_json(silent=True) or {}
        db_path = str(data.get("db_path") or "").strip()
        media_path = str(data.get("media_path") or "").strip() or None
        return db_path, media_path

    def _with_messages(info: dict) -> dict:
        if info.get("problem"):
            info["message"] = problem_message(info["problem"])
        return info

    @bp.post("/pick-folder")
    def pick_folder():
        """Show a folder dialog on this computer; {"path": chosen or null}."""
        denied = require_admin()
        if denied:
            return denied
        if trees.pick_folder is None or not from_this_computer():
            return error(404, "no_folder_dialog", "Choosing a folder isn't available here.")
        data = request.get_json(silent=True) or {}
        kind = data.get("kind")
        title = "Choose the media folder" if kind == "media" else "Choose the family tree folder"
        start = str(data.get("start") or "").strip()
        if not start and kind != "media":
            start = next((d for d in trees.gramps_dirs if os.path.isdir(d)), "")
        try:
            return jsonify({"path": trees.pick_folder(title, os.path.expanduser(start))})
        except Exception as exc:
            return error(500, "folder_dialog_failed", f"The folder dialog couldn't be shown: {exc}")

    @bp.post("/gramps-trees/check")
    def check_tree():
        denied = require_admin()
        if denied:
            return denied
        db_path, media_path = _body()
        if not db_path:
            return error(422, "db_path_required")
        return jsonify(_with_messages(trees.check(db_path, media_path)))

    def _record_people_count(tree_id: str) -> None:
        """Fill in the tree's People count for Manage Family Trees.

        gramps-web-api only records it after an import or a similar job, so a
        linked tree would show "—" there until then. Best effort.
        """
        from flask_jwt_extended import get_jwt_identity
        from gramps_webapi.api.util import update_usage_people

        try:
            update_usage_people(tree=tree_id, user_id=get_jwt_identity())
        except Exception:  # pylint: disable=broad-except
            pass

    @bp.post("/gramps-trees")
    def link_tree():
        denied = require_admin()
        if denied:
            return denied
        db_path, media_path = _body()
        if not db_path:
            return error(422, "db_path_required")
        try:
            result = trees.link(db_path, media_path)
        except ValueError as exc:
            return error(409, str(exc), problem_message(str(exc)))
        except OSError as exc:
            return error(500, "link_failed", f"Couldn't link the folder: {exc}")
        watcher.problem[result["tree_id"]] = None
        _build_index(result["tree_id"])
        _record_people_count(result["tree_id"])
        response = jsonify(_with_messages(result))
        response.status_code = 201
        return response

    @bp.post("/gramps-trees/unlock")
    def unlock_tree():
        """Remove Gramps' lock from a tree: given by folder, or by the id of
        a tree used here. The admin is asked first, in the app."""
        denied = require_admin()
        if denied:
            return denied
        data = request.get_json(silent=True) or {}
        tree_id = str(data.get("tree_id") or "")
        if tree_id:
            entry = trees.state.get(tree_id)
            if entry is None:
                return error(404, "not_linked")
            path = entry["db_path"]
        else:
            path = os.path.abspath(os.path.expanduser(str(data.get("db_path") or "")))
        try:
            removed = unlock(path)
        except ValueError as exc:
            return error(409, str(exc), problem_message(str(exc)))
        except OSError as exc:
            return error(500, "unlock_failed", f"Couldn't remove the lock: {exc}")
        linked = tree_id or trees.linked_id_for(path)
        if linked:
            watcher._lock_polls[linked] = 0
            watcher.open[linked] = False
        return jsonify({"unlocked": removed})

    @bp.delete("/gramps-trees/<tree_id>")
    def unlink_tree(tree_id: str):
        denied = require_admin()
        if denied:
            return denied
        from gramps_webapi.auth import User, user_db

        if tree_id not in trees.state:
            return error(404, "not_linked")
        if user_db.session.query(User).filter_by(tree=tree_id).count():
            return error(
                409,
                "in_use",
                "Accounts still belong to this tree. Switch them to another tree first.",
            )
        trees.unlink(tree_id)
        for table in (watcher.open, watcher.problem, watcher._was_open):
            table.pop(tree_id, None)
        watcher._polled.discard(tree_id)
        return ("", 204)

    app.register_blueprint(bp)
