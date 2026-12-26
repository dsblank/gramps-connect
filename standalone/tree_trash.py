"""Delete a family tree by moving it to the computer's own Trash.

Desktop app only: the Trash is the way back, and only the person's own
computer has one. A hosted server can disable a tree, never delete it.

A tree is two folders named after its id: its database and its media.
delete() first gathers them into one folder named after the tree, so the
Trash shows "Test tree (Gramps Connect)" and not two long ids:

    deleted-trees/Test tree (Gramps Connect)/
        gramps-connect-tree.json   the tree's id and name
        database/                  was gramps/grampsdb/<id>
        media/                     was media/<id>

and then sends that folder to the Trash. "Put Back" (or "Restore") returns
it to deleted-trees/, and restore_all(), run at every start, puts whatever
it finds there back in use. That also finishes the job if the app stopped
halfway: a tree that never reached the Trash is simply restored.

Accounts keep their tree in users.sqlite, so they work again after a
restore. Everything here moves folders with os.rename(), so nothing is ever
half copied, and a problem at any step puts the tree back as it was.
"""

from __future__ import annotations

import errno
import json
import os
import re
import sqlite3
import sys
from typing import Callable

import gramps_trees

HOLDING_DIR = "deleted-trees"
MARKER_FILE = "gramps-connect-tree.json"
DATABASE = "database"
MEDIA = "media"
TREE_ID = re.compile(r"^[a-zA-Z0-9_-]+$")

MESSAGES = {
    "not_found": "This family tree's folder can't be found.",
    "linked_folder": "This family tree's folder is a link to another place, so it can't be moved to the Trash.",
    "different_drives": "This family tree's database and media are on different drives, "
    "so they can't be moved to the Trash together. Nothing was deleted.",
    "too_big": "This family tree is too big for the Recycle Bin, so Windows would erase it for good. "
    "Nothing was deleted.",
    "no_recycle_bin": "The Recycle Bin is turned off or isn't available for this drive, "
    "so Windows would erase the family tree for good. Nothing was deleted.",
    "trash_failed": "The family tree couldn't be moved to the Trash. Nothing was deleted.",
}


class TrashError(Exception):
    """The tree can't be deleted; it is still in place. str() is the code."""

    @property
    def message(self) -> str:
        return MESSAGES.get(str(self), str(self))


def folder_name(name: str) -> str:
    """A folder name for the tree that every system accepts."""
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", name)
    clean = re.sub(r"\s+", " ", clean).strip(" .")[:80].strip(" .")
    return f"{clean or 'Family tree'} (Gramps Connect)"


def folder_size(path: str) -> int:
    total = 0
    for folder, _dirs, files in os.walk(path):
        for entry in files:
            try:
                total += os.lstat(os.path.join(folder, entry)).st_size
            except OSError:
                pass
    return total


# --------------------------------------------------------------- the Trash


def _windows_bin_problem(path: str, size: int) -> str | None:
    """Whether Windows would erase the folder instead of recycling it.

    It does that, without an error, for a drive with no Recycle Bin, one
    where it's turned off, and anything bigger than the bin's limit. When
    the limit can't be read the answer is no: better a tree that can't be
    deleted than one that can't be brought back.
    """
    import ctypes
    import winreg

    kernel32 = ctypes.windll.kernel32
    root = ctypes.create_unicode_buffer(261)
    if not kernel32.GetVolumePathNameW(ctypes.c_wchar_p(path), root, 261):
        return "no_recycle_bin"
    if kernel32.GetDriveTypeW(root) != 3:  # DRIVE_FIXED
        return "no_recycle_bin"
    volume = ctypes.create_unicode_buffer(64)
    if not kernel32.GetVolumeNameForVolumeMountPointW(root, volume, 64):
        return "no_recycle_bin"
    guid = re.search(r"\{[^}]+\}", volume.value)
    if not guid:
        return "no_recycle_bin"

    explorer = r"Software\Microsoft\Windows\CurrentVersion"
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(hive, explorer + r"\Policies\Explorer") as key:
                if winreg.QueryValueEx(key, "NoRecycleFiles")[0]:
                    return "no_recycle_bin"
        except OSError:
            pass  # not set
    try:
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, explorer + r"\Explorer\BitBucket\Volume" + "\\" + guid.group(0)
        ) as key:
            limit_mb = int(winreg.QueryValueEx(key, "MaxCapacity")[0])
            try:
                off = winreg.QueryValueEx(key, "NukeOnDelete")[0]
            except OSError:
                off = 0
    except (OSError, ValueError, TypeError):
        return "no_recycle_bin"
    if off:
        return "no_recycle_bin"
    return "too_big" if size >= limit_mb * 1024 * 1024 else None


def _windows_trash(path: str) -> None:
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", wintypes.HWND),
            ("wFunc", wintypes.UINT),
            ("pFrom", ctypes.c_void_p),
            ("pTo", ctypes.c_void_p),
            ("fFlags", ctypes.c_ushort),
            ("fAnyOperationsAborted", wintypes.BOOL),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", wintypes.LPCWSTR),
        ]

    # The list of paths ends with an empty one, hence the extra NUL.
    source = ctypes.create_unicode_buffer(path + "\0")
    operation = SHFILEOPSTRUCTW()
    operation.wFunc = 3  # FO_DELETE
    operation.pFrom = ctypes.addressof(source)
    # ALLOWUNDO (the Recycle Bin) | NOCONFIRMATION | WANTNUKEWARNING. The
    # last makes Windows ask before erasing for good after all, a second
    # guard behind _windows_bin_problem(). Not SILENT or NOERRORUI, which
    # could hide that question.
    operation.fFlags = 0x40 | 0x10 | 0x4000
    result = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operation))
    if result or operation.fAnyOperationsAborted:
        raise OSError(f"SHFileOperationW returned {result}")


def trash_problem(path: str, size: int) -> str | None:
    """Why this folder can't go to the Trash, when that can be told ahead."""
    return _windows_bin_problem(path, size) if sys.platform == "win32" else None


def move_to_trash(path: str) -> None:
    """Send a folder to the Trash, or raise OSError and leave it there."""
    if sys.platform == "win32":
        _windows_trash(path)
    elif sys.platform == "darwin":
        from send2trash.mac import send2trash

        send2trash(path)
    else:
        # Not `from send2trash import send2trash`: that prefers GLib, which
        # in the packaged app is a stand-in (rthook_gi_stub.py) whose
        # trash() does nothing and reports success.
        from send2trash.plat_other import send2trash

        send2trash(path)
    if os.path.lexists(path):
        raise OSError(f"{path} is still there")


# --------------------------------------------------------------- the trees


class TreeTrash:
    def __init__(self, data_path: Callable[..., str]):
        self.data_path = data_path

    def database_dir(self, tree_id: str) -> str:
        return self.data_path("gramps", "grampsdb", tree_id)

    def media_dir(self, tree_id: str) -> str:
        return self.data_path("media", tree_id)

    def describe(self, tree_id: str) -> dict:
        """What deleting this tree would remove, for the confirmation."""
        database, media = self.database_dir(tree_id), self.media_dir(tree_id)
        info: dict = {"people": None, "media": None, "size": 0, "media_elsewhere": False, "problem": None}
        if not TREE_ID.match(tree_id) or not os.path.isdir(database):
            info["problem"] = "not_found"
            return info
        if gramps_trees.is_dir_link(database):
            info["problem"] = "linked_folder"
            return info
        try:
            con = gramps_trees._connect_ro(os.path.join(database, "sqlite.db"))
            try:
                for table, key in (("person", "people"), ("media", "media")):
                    info[key] = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            finally:
                con.close()
        except sqlite3.Error:
            pass  # a damaged tree can still be deleted; the counts stay unknown
        info["media_elsewhere"] = gramps_trees.is_dir_link(media)
        info["size"] = folder_size(database)
        if not info["media_elsewhere"]:
            info["size"] += folder_size(media)
        info["problem"] = trash_problem(database, info["size"])
        return info

    def delete(self, tree_id: str, name: str) -> None:
        """Move the tree to the Trash. On TrashError it is back in place."""
        problem = self.describe(tree_id)["problem"]
        if problem:
            raise TrashError(problem)
        database, media = self.database_dir(tree_id), self.media_dir(tree_id)
        base = folder = self.data_path(HOLDING_DIR, folder_name(name))
        number = 2
        while os.path.lexists(folder):
            folder = f"{base} {number}"
            number += 1
        marker = {"tree_id": tree_id, "name": name}
        if gramps_trees.is_dir_link(media):
            # The photos live somewhere the person chose: only the link goes.
            marker["media_link"] = os.path.realpath(media)
        try:
            os.makedirs(folder)
            # First, so that whatever happens next can be put back.
            with open(os.path.join(folder, MARKER_FILE), "w", encoding="utf8") as f:
                json.dump(marker, f, indent=2, ensure_ascii=False)
            os.rename(database, os.path.join(folder, DATABASE))
            if "media_link" in marker:
                gramps_trees.remove_dir_link(media)
            elif os.path.isdir(media):
                os.rename(media, os.path.join(folder, MEDIA))
            move_to_trash(folder)
        except Exception as exc:
            print(f"Moving {name!r} ({tree_id}) to the Trash: {exc}")
            if os.path.isdir(folder):
                self.restore(folder)
            different = isinstance(exc, OSError) and exc.errno == errno.EXDEV
            raise TrashError("different_drives" if different else "trash_failed") from exc

    def restore(self, folder: str) -> str | None:
        """Put one gathered tree back in use. Returns its name, or None if
        the folder isn't one, or something is already in its place (then
        nothing is moved)."""
        try:
            with open(os.path.join(folder, MARKER_FILE), encoding="utf8") as f:
                marker = json.load(f)
            tree_id = marker["tree_id"]
            name = str(marker.get("name") or tree_id)
            if not TREE_ID.match(tree_id):
                raise ValueError("bad tree id")
        except (OSError, ValueError, KeyError, TypeError):
            return None
        moves = []
        for part, target in ((DATABASE, self.database_dir(tree_id)), (MEDIA, self.media_dir(tree_id))):
            source = os.path.join(folder, part)
            if not os.path.isdir(source):
                continue
            if os.path.lexists(target):
                try:
                    os.rmdir(target)  # an empty folder made meanwhile
                except OSError:
                    print(f"Not restoring {name!r}: {target} already exists. It is still in {folder}")
                    return None
            moves.append((source, target))
        # The database last: until it is there, the tree isn't listed.
        for source, target in reversed(moves):
            os.makedirs(os.path.dirname(target), exist_ok=True)
            os.rename(source, target)
        link, media = marker.get("media_link"), self.media_dir(tree_id)
        if link and not os.path.lexists(media):
            if os.path.isdir(link):
                gramps_trees.make_dir_link(link, media)
            else:
                print(f"The media folder of {name!r}, {link}, can't be found.")
        try:
            os.unlink(os.path.join(folder, MARKER_FILE))
            os.rmdir(folder)
        except OSError:
            pass  # something else was put in it: leave that alone
        return name

    def restore_all(self) -> list[str]:
        """Put back every tree returned from the Trash. Run at start-up,
        before anything looks for trees."""
        holding = self.data_path(HOLDING_DIR)
        # Always there: a Trash can only put a folder back where it was if
        # the folder around it still exists.
        os.makedirs(holding, exist_ok=True)
        restored = []
        for entry in sorted(os.listdir(holding)):
            try:
                name = self.restore(os.path.join(holding, entry))
            except OSError as exc:
                print(f"Restoring {entry}: {exc}")
                continue
            if name:
                restored.append(name)
        return restored


def install(app, trash: TreeTrash, trees: "gramps_trees.GrampsTrees", tree_id_file: str) -> None:
    """Add the endpoints. After gramps_trees.install(), whose "Stop using"
    is the counterpart for trees that belong to Gramps."""
    from flask import Blueprint, jsonify, request
    from flask_jwt_extended import get_jwt_identity, verify_jwt_in_request
    from gramps_webapi.api.auth import has_permissions
    from gramps_webapi.api.util import get_tree_from_jwt
    from gramps_webapi.auth import User, user_db
    from gramps_webapi.auth.const import PERM_ADD_TREE
    from gramps_webapi.dbmanager import WebDbManager

    bp = Blueprint("tree_trash", __name__, url_prefix="/api/desktop")

    def error(status: int, code: str, message: str):
        response = jsonify({"code": status, "error": code, "message": message})
        response.status_code = status
        return response

    def denied(tree_id: str):
        verify_jwt_in_request()
        if not has_permissions([PERM_ADD_TREE]):
            return error(403, "forbidden", "Only the site administrator can do this.")
        if not gramps_trees.is_this_computer(request.remote_addr):
            # Someone elsewhere couldn't get it back out of the Trash.
            return error(403, "not_this_computer", "A family tree can only be deleted on the computer it is on.")
        if tree_id in trees.state:
            return error(409, "gramps_tree", "This family tree belongs to Gramps. Use Stop using instead.")
        user = user_db.session.query(User).filter_by(id=get_jwt_identity()).first()
        if tree_id == get_tree_from_jwt() or (user is not None and user.tree == tree_id):
            return error(409, "in_use", "This is the family tree you are using. Switch to another one first.")
        return None

    @bp.get("/own-trees/<tree_id>")
    def describe_tree(tree_id: str):
        refused = denied(tree_id)
        if refused:
            return refused
        info = trash.describe(tree_id)
        info["accounts"] = user_db.session.query(User).filter_by(tree=tree_id).count()
        if info["problem"]:
            info["message"] = MESSAGES[info["problem"]]
        return jsonify(info)

    @bp.delete("/own-trees/<tree_id>")
    def delete_tree(tree_id: str):
        refused = denied(tree_id)
        if refused:
            return refused
        try:
            name = WebDbManager(dirname=tree_id, create_if_missing=False).name
        except ValueError:
            return error(404, "not_found", MESSAGES["not_found"])
        try:
            trash.delete(tree_id, name)
        except TrashError as exc:
            return error(409, str(exc), exc.message)
        _replace_first_tree(tree_id)
        return ("", 204)

    def _replace_first_tree(deleted: str) -> None:
        """The launcher opens the tree named in this file at every start,
        and makes a new empty one if it's gone: name another instead. Never
        a tree used in place, which the launcher mustn't open for writing."""
        try:
            with open(tree_id_file, encoding="utf8") as f:
                if f.read().strip() != deleted:
                    return
        except OSError:
            return
        base = trash.data_path("gramps", "grampsdb")
        own = [
            entry
            for entry in sorted(os.listdir(base))
            if entry not in trees.state and os.path.isfile(os.path.join(base, entry, "database.txt"))
        ]
        current = get_tree_from_jwt()
        if own:
            with open(tree_id_file, "w", encoding="utf8") as f:
                f.write((current if current in own else own[0]) + "\n")

    app.register_blueprint(bp)
