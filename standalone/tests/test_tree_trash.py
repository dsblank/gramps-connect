"""Tests for tree_trash.py: deleting a tree to the Trash and back.

Every tree is made in tmp_path, and the Trash is a folder in tmp_path too
(the freedesktop one, so these run on Linux only where they use it).
"""

import json
import os
import sys

import pytest

import gramps_trees
import tree_trash
from test_gramps_trees import make_gramps_tree

linux_only = pytest.mark.skipif(not sys.platform.startswith("linux"), reason="uses the Linux Trash")


@pytest.fixture
def data_path(tmp_path):
    base = tmp_path / "data"
    (base / "gramps" / "grampsdb").mkdir(parents=True)
    (base / "media").mkdir()
    return lambda *parts: str(base.joinpath(*parts))


@pytest.fixture
def trash(data_path):
    return tree_trash.TreeTrash(data_path)


@pytest.fixture
def bin_dir(tmp_path, monkeypatch):
    """A Trash of our own: never the real one."""
    from send2trash import plat_other

    share = tmp_path / "share"
    monkeypatch.setattr(plat_other, "XDG_DATA_HOME", os.fsencode(share))
    monkeypatch.setattr(plat_other, "HOMETRASH_B", os.fsencode(share / "Trash"))
    # tmp_path may be on another drive than the home folder.
    monkeypatch.setattr(plat_other, "get_dev", lambda path: 1)
    return share / "Trash" / "files"


def own_tree(data_path, tree_id="tree-1", photo=b"jpeg"):
    media = data_path("media", tree_id)
    os.makedirs(media)
    make_gramps_tree(data_path("gramps", "grampsdb", tree_id), media)
    with open(os.path.join(media, "a.jpg"), "wb") as f:
        f.write(photo)
    return tree_id


def contents(folder):
    found = {}
    for base, _dirs, files in os.walk(folder):
        for name in files:
            full = os.path.join(base, name)
            with open(full, "rb") as f:
                found[os.path.relpath(full, folder)] = f.read()
    return found


@pytest.mark.parametrize(
    "name, expected",
    [
        ("Test tree 3", "Test tree 3 (Gramps Connect)"),
        ("Åbenrå: a/b\\c?", "Åbenrå a b c (Gramps Connect)"),
        ("..", "Family tree (Gramps Connect)"),
        ("../../etc", "etc (Gramps Connect)"),
        ("CON", "CON (Gramps Connect)"),
    ],
)
def test_folder_name(name, expected):
    assert tree_trash.folder_name(name) == expected


@linux_only
def test_delete_and_put_back(data_path, trash, bin_dir):
    tree_id = own_tree(data_path)
    other = own_tree(data_path, "tree-2")
    before = contents(data_path("gramps")), contents(data_path("media"))
    trash.restore_all()

    info = trash.describe(tree_id)
    assert (info["people"], info["media"], info["problem"]) == (1, 3, None)
    assert info["size"] > 0
    trash.delete(tree_id, "Test: tree")

    assert not os.path.exists(data_path("gramps", "grampsdb", tree_id))
    assert not os.path.exists(data_path("media", tree_id))
    assert os.path.isdir(data_path("gramps", "grampsdb", other))
    binned = bin_dir / "Test tree (Gramps Connect)"
    assert (binned / "database" / "sqlite.db").is_file()
    assert (binned / "media" / "a.jpg").read_bytes() == b"jpeg"
    assert trash.restore_all() == []

    # Put Back, by where the Trash says it came from.
    record = (bin_dir.parent / "info" / "Test tree (Gramps Connect).trashinfo").read_text()
    from urllib.parse import unquote

    origin = unquote(record.split("Path=")[1].splitlines()[0])
    assert origin == data_path("deleted-trees", "Test tree (Gramps Connect)")
    os.makedirs(data_path("media", tree_id))  # e.g. recreated by a stray request
    os.rename(binned, origin)
    assert trash.restore_all() == ["Test: tree"]
    assert (contents(data_path("gramps")), contents(data_path("media"))) == before
    assert os.listdir(data_path("deleted-trees")) == []


@pytest.mark.parametrize("fail_at", ["trash", "media"])
def test_a_failure_puts_everything_back(data_path, trash, monkeypatch, fail_at):
    tree_id = own_tree(data_path)
    before = contents(data_path())
    if fail_at == "trash":
        monkeypatch.setattr(tree_trash, "move_to_trash", lambda path: (_ for _ in ()).throw(OSError("full")))
    else:
        rename = os.rename

        def broken(source, target):
            if source == data_path("media", tree_id):
                raise OSError(18, "Invalid cross-device link")
            rename(source, target)

        monkeypatch.setattr(os, "rename", broken)
    with pytest.raises(tree_trash.TrashError) as caught:
        trash.delete(tree_id, "Test")
    assert str(caught.value) == ("trash_failed" if fail_at == "trash" else "different_drives")
    assert contents(data_path()) == before


def test_too_big_is_refused_before_anything_moves(data_path, trash, monkeypatch):
    tree_id = own_tree(data_path)
    before = contents(data_path())
    monkeypatch.setattr(tree_trash, "trash_problem", lambda path, size: "too_big")
    monkeypatch.setattr(tree_trash, "move_to_trash", lambda path: pytest.fail("must not be reached"))
    with pytest.raises(tree_trash.TrashError, match="too_big"):
        trash.delete(tree_id, "Test")
    assert contents(data_path()) == before


def test_stopped_halfway_is_restored_at_the_next_start(data_path, trash, monkeypatch):
    tree_id = own_tree(data_path)
    before = contents(data_path())
    monkeypatch.setattr(tree_trash, "move_to_trash", lambda path: (_ for _ in ()).throw(KeyboardInterrupt()))
    with pytest.raises(KeyboardInterrupt):
        trash.delete(tree_id, "Test")
    assert not os.path.exists(data_path("gramps", "grampsdb", tree_id))
    assert trash.restore_all() == ["Test"]
    assert contents(data_path()) == before


@linux_only
def test_linked_media_is_never_touched(data_path, trash, bin_dir, tmp_path):
    photos = tmp_path / "photos"
    photos.mkdir()
    (photos / "gran.jpg").write_bytes(b"gran")
    tree_id = "tree-1"
    make_gramps_tree(data_path("gramps", "grampsdb", tree_id), photos)
    gramps_trees.make_dir_link(str(photos), data_path("media", tree_id))
    trash.restore_all()

    assert trash.describe(tree_id)["media_elsewhere"] is True
    trash.delete(tree_id, "Test")
    assert (photos / "gran.jpg").read_bytes() == b"gran"
    assert not os.path.lexists(data_path("media", tree_id))

    os.rename(bin_dir / "Test (Gramps Connect)", data_path("deleted-trees", "Test"))
    assert trash.restore_all() == ["Test"]
    assert os.path.realpath(data_path("media", tree_id)) == str(photos)


def test_a_linked_tree_and_a_bad_id_are_refused(data_path, trash, tmp_path):
    gramps = make_gramps_tree(str(tmp_path / "gramps-own"), tmp_path)
    gramps_trees.make_dir_link(gramps, data_path("gramps", "grampsdb", "linked"))
    for tree_id, problem in (("linked", "linked_folder"), ("..", "not_found"), ("nope", "not_found")):
        with pytest.raises(tree_trash.TrashError, match=problem):
            trash.delete(tree_id, "Test")
    assert os.path.isfile(os.path.join(gramps, "sqlite.db"))


def test_restore_never_replaces_a_tree(data_path, trash):
    tree_id = own_tree(data_path)
    folder = data_path("deleted-trees", "Old")
    make_gramps_tree(os.path.join(folder, "database"), folder)
    with open(os.path.join(folder, tree_trash.MARKER_FILE), "w") as f:
        json.dump({"tree_id": tree_id, "name": "Old"}, f)
    before = contents(data_path())
    assert trash.restore_all() == []
    assert contents(data_path()) == before


def test_restore_ignores_other_folders_and_bad_ids(data_path, trash):
    os.makedirs(data_path("deleted-trees", "stray"))
    evil = data_path("deleted-trees", "evil")
    os.makedirs(os.path.join(evil, "database"))
    with open(os.path.join(evil, tree_trash.MARKER_FILE), "w") as f:
        json.dump({"tree_id": "../../outside"}, f)
    assert trash.restore_all() == []
    assert os.path.isdir(os.path.join(evil, "database"))


@pytest.fixture
def api(data_path, monkeypatch):
    from gramps.gen.config import config
    from gramps_webapi.app import create_app
    from gramps_webapi.auth import User, add_user, user_db
    from gramps_webapi.auth.const import ROLE_ADMIN, ROLE_OWNER

    old = config.get("database.path")
    config.set("database.path", data_path("gramps", "grampsdb"))
    app = create_app(
        config={
            "TESTING": True,
            "RATELIMIT_ENABLED": False,
            "TREE": "*",
            "MEDIA_PREFIX_TREE": True,
            "SECRET_KEY": "test-secret-key-long-enough-for-hs256",
            "USER_DB_URI": f"sqlite:///{data_path('users.sqlite')}",
            "MEDIA_BASE_DIR": data_path("media"),
            "SEARCH_INDEX_DB_URI": f"sqlite:///{data_path('search.sqlite')}",
        },
        config_from_env=False,
    )
    trees = gramps_trees.GrampsTrees(data_path, [])
    gramps_trees.install(app, trees, gramps_trees.TreeWatcher(trees))
    trash = tree_trash.TreeTrash(data_path)
    trash.restore_all()
    tree_trash.install(app, trash, trees, data_path("tree-id"))
    own_tree(data_path, "first")
    own_tree(data_path, "current")
    with open(data_path("tree-id"), "w") as f:
        f.write("first\n")
    with app.app_context():
        user_db.create_all()
        add_user(name="admin", password="pw", role=ROLE_ADMIN, tree="current")
        add_user(name="gran", password="pw", role=ROLE_OWNER, tree="first")
    client = app.test_client()

    def login(name):
        token = client.post("/api/token/", json={"username": name, "password": "pw"}).json["access_token"]
        return {"Authorization": f"Bearer {token}"}

    yield client, login, trees
    config.set("database.path", old)


@linux_only
def test_through_the_api(api, data_path, bin_dir):
    client, login, trees = api
    admin = login("admin")
    url = "/api/desktop/own-trees/"
    assert client.get("/api/desktop/gramps-trees", headers=admin).json["can_delete_trees"] is True

    info = client.get(url + "first", headers=admin).json
    assert (info["people"], info["media"], info["accounts"], info["problem"]) == (1, 3, 1, None)

    assert client.delete(url + "first").status_code == 401
    assert client.delete(url + "current", headers=login("gran")).status_code == 403
    away = {"REMOTE_ADDR": "192.168.1.5"}
    assert client.delete(url + "first", headers=admin, environ_base=away).status_code == 403
    assert client.delete(url + "current", headers=admin).json["error"] == "in_use"
    assert client.delete(url + "nope", headers=admin).status_code == 404
    trees.state["first"] = {"db_path": "x"}
    assert client.delete(url + "first", headers=admin).json["error"] == "gramps_tree"
    del trees.state["first"]
    assert os.path.isdir(data_path("gramps", "grampsdb", "first"))

    assert client.delete(url + "first", headers=admin).status_code == 204
    assert [t["id"] for t in client.get("/api/trees/", headers=admin).json] == ["current"]
    # The launcher opens another tree from now on, not a new empty one.
    assert open(data_path("tree-id")).read().strip() == "current"

    os.rename(bin_dir / "My Family (Gramps Connect)", data_path("deleted-trees", "x"))
    assert tree_trash.TreeTrash(data_path).restore_all() == ["My Family"]
    people = client.get("/api/people/", headers=login("gran")).json
    assert [p["primary_name"]["first_name"] for p in people] == ["Ada"]
