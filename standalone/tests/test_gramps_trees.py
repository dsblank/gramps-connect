"""Tests for gramps_trees.py: using a desktop Gramps tree in place.

Every tree here is made in tmp_path with Gramps itself, and gramps-web-api
is pointed at a tmp_path tree folder through Gramps' database.path
setting, so nothing touches a real Gramps or Gramps Connect data folder.
"""

import json
import os
import sqlite3
import uuid

import pytest

import gramps_trees

GRAMPS_FILES = {
    "rel": "photos/rel.jpg",
    "missing": "photos/gone.jpg",
    "outside": "../elsewhere/out.jpg",
}


def make_gramps_tree(folder, media_dir, absolute_file=None):
    """A Gramps 6.0 SQLite tree, as desktop Gramps would leave it."""
    from gramps.gen.db import DbTxn
    from gramps.gen.db.utils import make_database
    from gramps.gen.lib import Media, Name, Person, Surname

    os.makedirs(folder)
    with open(os.path.join(folder, "database.txt"), "w") as f:
        f.write("sqlite")
    with open(os.path.join(folder, "name.txt"), "w") as f:
        f.write("My Family")
    db = make_database("sqlite")
    db.load(folder)
    db.set_mediapath(str(media_dir))
    paths = dict(GRAMPS_FILES)
    if absolute_file:
        paths["absolute"] = absolute_file
    with DbTxn("setup", db) as trans:
        person = Person()
        name = Name()
        name.set_first_name("Ada")
        surname = Surname()
        surname.set_surname("Test")
        name.add_surname(surname)
        person.set_primary_name(name)
        db.add_person(person, trans)
        for desc, path in paths.items():
            media = Media()
            media.set_path(path)
            media.set_mime_type("image/jpeg")
            media.set_description(desc)
            db.add_media(media, trans)
    db.close()
    return folder


def set_schema(folder, version):
    con = sqlite3.connect(os.path.join(folder, "sqlite.db"))
    con.execute(
        "UPDATE metadata SET json_data = ? WHERE setting = 'version'",
        (json.dumps({"type": "str", "value": str(version)}),),
    )
    con.commit()
    con.close()


@pytest.fixture
def gramps_tree(tmp_path):
    media = tmp_path / "Pictures" / "genealogy"
    (media / "photos").mkdir(parents=True)
    (media / "photos" / "rel.jpg").write_bytes(b"relative file")
    (media / "abs.jpg").write_bytes(b"absolute file")
    (tmp_path / "Pictures" / "elsewhere").mkdir()
    (tmp_path / "Pictures" / "elsewhere" / "out.jpg").write_bytes(b"outside file")
    folder = make_gramps_tree(
        str(tmp_path / "desktop" / "grampsdb" / "6b141d64"), media, absolute_file=str(media / "abs.jpg")
    )
    return folder, str(media)


@pytest.fixture
def data_path(tmp_path):
    base = tmp_path / "gc"
    (base / "gramps" / "grampsdb").mkdir(parents=True)
    (base / "media").mkdir()
    return lambda *parts: os.path.join(base, *parts)


def test_read_tree(gramps_tree):
    folder, media = gramps_tree
    info = gramps_trees.read_tree(folder)
    assert info["name"] == "My Family"
    assert info["people"] == 1
    assert info["schema"] == gramps_trees.GRAMPS_SCHEMA
    assert info["media_path"] == media
    assert info["problem"] is None
    assert info["open_in_gramps"] is False


@pytest.mark.parametrize(
    "offset, problem", [(-1, "schema_older"), (1, "schema_newer"), (0, None)]
)
def test_schema_must_match(gramps_tree, offset, problem):
    folder, _ = gramps_tree
    set_schema(folder, gramps_trees.GRAMPS_SCHEMA + offset)
    assert gramps_trees.read_tree(folder)["problem"] == problem


def test_not_sqlite_and_not_a_tree(tmp_path, gramps_tree):
    folder, _ = gramps_tree
    with open(os.path.join(folder, "database.txt"), "w") as f:
        f.write("bsddb")
    assert gramps_trees.read_tree(folder)["problem"] == "not_sqlite"
    assert gramps_trees.read_tree(str(tmp_path))["problem"] == "not_a_tree"
    assert gramps_trees.read_tree(str(tmp_path / "nowhere"))["problem"] == "not_found"


def test_media_report(gramps_tree):
    folder, media = gramps_tree
    report = gramps_trees.media_report(folder, media)
    assert {k: report[k] for k in ("total", "shown", "absolute", "outside", "missing")} == {
        "total": 4,
        "shown": 1,
        "absolute": 1,
        "outside": 1,
        "missing": 1,
    }


def test_windows_paths_count_as_absolute():
    assert gramps_trees.is_absolute_media_path("D:\\media\\a.jpg")
    assert gramps_trees.is_absolute_media_path("\\\\server\\share\\a.jpg")
    assert not gramps_trees.is_absolute_media_path("photos\\a.jpg")


def test_finds_trees_in_gramps_ini_and_default_folder(tmp_path, monkeypatch):
    home = tmp_path / "home"
    ini = home / ".config" / "gramps" / "gramps60" / "gramps.ini"
    ini.parent.mkdir(parents=True)
    ini.write_text("[database]\npath='/somewhere/trees'\n")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("XDG_DATA_HOME", raising=False)
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    monkeypatch.setattr(gramps_trees.sys, "platform", "linux")
    dirs = gramps_trees.default_gramps_dirs(None)
    assert dirs[0] == "/somewhere/trees"
    assert str(home / ".local" / "share" / "gramps" / "grampsdb") in dirs
    assert gramps_trees.default_gramps_dirs(str(tmp_path / "gh"))[-1] == str(tmp_path / "gh" / "gramps" / "grampsdb")


def test_link_and_unlink_touch_only_the_links(gramps_tree, data_path):
    folder, media = gramps_tree
    trees = gramps_trees.GrampsTrees(data_path, [os.path.dirname(folder)])
    assert [t["path"] for t in trees.available()] == [folder]
    result = trees.link(folder, None)
    tree_id = result["tree_id"]
    uuid.UUID(tree_id)
    assert os.path.realpath(trees.tree_link(tree_id)) == os.path.realpath(folder)
    assert os.path.realpath(trees.media_link(tree_id)) == os.path.realpath(media)
    assert trees.available()[0]["linked_as"] == tree_id
    assert trees.check(folder, None)["problem"] == "already_linked"
    with pytest.raises(ValueError, match="already_linked"):
        trees.link(folder, None)
    # survives a restart
    assert gramps_trees.GrampsTrees(data_path, []).state.keys() == {tree_id}
    before = sorted(os.listdir(folder)), sorted(os.listdir(media))
    trees.unlink(tree_id)
    assert not os.path.lexists(trees.tree_link(tree_id))
    assert not os.path.lexists(trees.media_link(tree_id))
    assert (sorted(os.listdir(folder)), sorted(os.listdir(media))) == before


def test_refuses_mismatched_schema(gramps_tree, data_path):
    folder, _ = gramps_tree
    set_schema(folder, gramps_trees.GRAMPS_SCHEMA + 1)
    trees = gramps_trees.GrampsTrees(data_path, [])
    with pytest.raises(ValueError, match="schema_newer"):
        trees.link(folder, None)
    assert os.listdir(data_path("gramps", "grampsdb")) == []


def test_remove_dir_link_never_removes_a_real_folder(tmp_path):
    real = tmp_path / "real"
    real.mkdir()
    with pytest.raises(ValueError):
        gramps_trees.remove_dir_link(str(real))
    assert real.is_dir()


# ------------------------------------------------------------ through the API


@pytest.fixture
def api(gramps_tree, data_path, tmp_path, monkeypatch):
    from gramps.gen.config import config as gramps_config
    from gramps_webapi.app import create_app
    from gramps_webapi.auth import add_user, user_db
    from gramps_webapi.auth.const import ROLE_ADMIN

    folder, media = gramps_tree
    old = gramps_config.get("database.path")
    gramps_config.set("database.path", data_path("gramps", "grampsdb"))
    app = create_app(
        config={
            "TESTING": True,
            "RATELIMIT_ENABLED": False,
            "SECRET_KEY": "x" * 40,
            "TREE": "*",
            "MEDIA_PREFIX_TREE": True,
            "MEDIA_BASE_DIR": data_path("media"),
            "USER_DB_URI": f"sqlite:///{data_path('users.sqlite')}",
            "SEARCH_INDEX_DB_URI": f"sqlite:///{data_path('search.sqlite')}",
            "REPORT_DIR": data_path("reports"),
            "EXPORT_DIR": data_path("exports"),
        },
        config_from_env=False,
    )
    trees = gramps_trees.GrampsTrees(data_path, [os.path.dirname(folder)])
    watcher = gramps_trees.TreeWatcher(trees)
    gramps_trees.install(app, trees, watcher)
    with app.app_context():
        user_db.create_all()
        add_user(name="admin", password="admin", role=ROLE_ADMIN)
    client = app.test_client()

    def login():
        token = client.post("/api/token/", json={"username": "admin", "password": "admin"}).json
        return {"Authorization": f"Bearer {token['access_token']}"}

    yield app, client, login, trees, watcher, folder, media
    gramps_config.set("database.path", old)


def _use_tree(app, tree_id):
    from gramps_webapi.auth import User, user_db

    with app.app_context():
        user = user_db.session.query(User).filter_by(name="admin").one()
        user.tree = tree_id
        user_db.session.commit()


def _notes_in(folder):
    con = sqlite3.connect(os.path.join(folder, "sqlite.db"))
    rows = [json.loads(r[0])["text"]["string"] for r in con.execute("SELECT json_data FROM note")]
    con.close()
    return rows


def _add_note(client, headers, text):
    return client.post(
        "/api/notes/", headers=headers, json={"_class": "Note", "text": {"_class": "StyledText", "string": text}}
    )


def test_hello_answers_before_signing_in(api):
    _app, client, *_ = api
    assert client.get("/api/desktop/hello").json == {"desktop": True}


def test_in_place_through_the_api(api):
    app, client, login, trees, watcher, folder, media = api
    headers = login()
    listing = client.get("/api/desktop/gramps-trees", headers=headers).json
    assert listing["trees"][0]["path"] == folder
    check = client.post("/api/desktop/gramps-trees/check", headers=headers, json={"db_path": folder}).json
    assert check["chosen_media_path"] == media
    assert check["media"]["shown"] == 1
    rv = client.post("/api/desktop/gramps-trees", headers=headers, json={"db_path": folder})
    assert rv.status_code == 201
    tree_id = rv.json["tree_id"]
    listed = {t["id"]: t for t in client.get("/api/trees/", headers=headers).json}
    assert tree_id in listed
    # Manage Family Trees shows the people count straight away.
    assert listed[tree_id]["usage_people"] == 1

    _use_tree(app, tree_id)
    headers = login()
    watcher.poll()
    status = client.get("/api/desktop/status", headers=headers).json
    assert status["linked"] and not status["open_in_gramps"] and status["problem"] is None
    first_stamp = status["changed"]

    assert [p["primary_name"]["first_name"] for p in client.get("/api/people/", headers=headers).json] == ["Ada"]
    files = {m["desc"]: client.get(f"/api/media/{m['handle']}/file", headers=headers) for m in client.get("/api/media/", headers=headers).json}
    assert files["rel"].status_code == 200 and files["rel"].data == b"relative file"
    assert files["absolute"].status_code == 404
    assert files["outside"].status_code != 200

    # Writes go to the Gramps file itself, and aren't news to the watcher.
    assert _add_note(client, headers, "from GC").status_code == 201
    assert _notes_in(folder) == ["from GC"]
    watcher.poll()
    assert client.get("/api/desktop/status", headers=headers).json["changed"] == first_stamp

    # Gramps opens the tree: read-only here, with a plain message.
    from gramps.gen.db import DbTxn
    from gramps.gen.db.utils import make_database
    from gramps.gen.lib import Note

    gramps = make_database("sqlite")
    gramps.load(folder)  # writes Gramps' lock file
    watcher.poll()
    watcher.poll()
    assert client.get("/api/desktop/status", headers=headers).json["open_in_gramps"] is True
    rv = _add_note(client, headers, "while open")
    assert rv.status_code == 423 and rv.json["error"] == "open_in_gramps"
    assert client.get("/api/people/", headers=headers).status_code == 200
    with DbTxn("edit in Gramps", gramps) as trans:
        note = Note()
        note.set("from Gramps")
        gramps.add_note(note, trans)
    gramps.close()  # clears the lock
    watcher.poll()
    status = client.get("/api/desktop/status", headers=headers).json
    assert status["open_in_gramps"] is False
    assert status["changed"] != first_stamp
    assert trees.state[tree_id]["needs_reindex"] is False  # done by the status request
    assert _add_note(client, headers, "after close").status_code == 201

    # Never upgrade the person's file, and refuse a tree Gramps upgraded.
    assert client.post(f"/api/trees/{tree_id}/migrate", headers=headers).status_code == 409
    set_schema(folder, gramps_trees.GRAMPS_SCHEMA + 1)
    watcher.poll()
    rv = client.get("/api/people/", headers=headers)
    assert rv.status_code == 409 and rv.json["error"] == "schema_newer"
    assert client.get("/api/desktop/status", headers=headers).json["problem"] == "schema_newer"
    set_schema(folder, gramps_trees.GRAMPS_SCHEMA)
    watcher.poll()
    assert client.get("/api/people/", headers=headers).status_code == 200

    # Stop using it: refused while an account is on it, then only links go.
    assert client.delete(f"/api/desktop/gramps-trees/{tree_id}", headers=headers).status_code == 409
    _use_tree(app, None)
    assert client.delete(f"/api/desktop/gramps-trees/{tree_id}", headers=login()).status_code == 204
    assert os.path.isfile(os.path.join(folder, "sqlite.db"))
    assert os.path.isfile(os.path.join(media, "photos", "rel.jpg"))


def test_linking_builds_the_search_index_even_while_open_in_gramps(api):
    """Issue #122: a tree linked while Gramps had it open searched empty,
    because nothing built its search index."""
    from gramps.gen.db.utils import make_database

    app, client, login, trees, watcher, folder, media = api
    gramps = make_database("sqlite")
    gramps.load(folder)  # Gramps has it open: read-only here
    try:
        rv = client.post("/api/desktop/gramps-trees", headers=login(), json={"db_path": folder})
        assert rv.status_code == 201
        tree_id = rv.json["tree_id"]
        _use_tree(app, tree_id)
        headers = login()
        hits = client.get("/api/search/?query=Ada", headers=headers).json
        assert [h["object_type"] for h in hits] == ["person"]
    finally:
        gramps.close()


def test_change_made_while_not_running(gramps_tree, data_path):
    from gramps.gen.db import DbTxn
    from gramps.gen.db.utils import make_database
    from gramps.gen.lib import Note

    folder, _ = gramps_tree
    trees = gramps_trees.GrampsTrees(data_path, [])
    tree_id = trees.link(folder, None)["tree_id"]
    stamp = trees.state[tree_id]["changed"]
    gramps = make_database("sqlite")
    gramps.load(folder)
    with DbTxn("edit in Gramps", gramps) as trans:
        note = Note()
        note.set("offline edit")
        gramps.add_note(note, trans)
    gramps.close()
    restarted = gramps_trees.GrampsTrees(data_path, [])
    gramps_trees.TreeWatcher(restarted).poll()
    assert restarted.state[tree_id]["changed"] != stamp
    assert restarted.state[tree_id]["needs_reindex"] is True


def test_folder_dialog_only_for_this_computer(api):
    app, client, login, trees, watcher, folder, media = api
    headers = login()
    assert client.get("/api/desktop/gramps-trees", headers=headers).json["can_pick_folder"] is False
    assert client.post("/api/desktop/pick-folder", headers=headers, json={"kind": "tree"}).status_code == 404

    asked = []
    trees.pick_folder = lambda title, start: asked.append((title, start)) or folder
    assert client.get("/api/desktop/gramps-trees", headers=headers).json["can_pick_folder"] is True
    rv = client.post("/api/desktop/pick-folder", headers=headers, json={"kind": "tree"})
    assert rv.json == {"path": folder}
    # starts in Gramps' own tree folder
    assert asked == [("Choose the family tree folder", os.path.dirname(folder))]
    rv = client.post("/api/desktop/pick-folder", headers=headers, json={"kind": "media", "start": media})
    assert asked[-1] == ("Choose the media folder", media)

    trees.pick_folder = lambda title, start: None  # cancelled
    assert client.post("/api/desktop/pick-folder", headers=headers, json={"kind": "media"}).json == {"path": None}

    # Never pops up a dialog for another computer on the network.
    remote = {"REMOTE_ADDR": "192.168.1.20"}
    assert client.get("/api/desktop/gramps-trees", headers=headers, environ_base=remote).json["can_pick_folder"] is False
    assert client.post("/api/desktop/pick-folder", headers=headers, json={}, environ_base=remote).status_code == 404


def test_linux_picker_uses_zenity(tmp_path, monkeypatch):
    fake = tmp_path / "zenity"
    fake.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$(dirname "$0")/args"; echo /chosen/folder\n')
    fake.chmod(0o755)
    monkeypatch.setattr(gramps_trees.shutil, "which", lambda name: str(fake) if name == "zenity" else None)
    pick = gramps_trees.linux_folder_picker()
    assert pick("Choose the media folder", str(tmp_path)) == "/chosen/folder"
    args = (tmp_path / "args").read_text().split("\n")
    assert "--directory" in args and f"--filename={tmp_path}/" in args


def test_no_linux_picker_without_zenity_or_kdialog(monkeypatch):
    monkeypatch.setattr(gramps_trees.shutil, "which", lambda name: None)
    assert gramps_trees.linux_folder_picker() is None


def test_system_programs_get_the_original_library_path(monkeypatch):
    monkeypatch.setenv("LD_LIBRARY_PATH", "/bundle/libs")
    monkeypatch.setenv("LD_LIBRARY_PATH_ORIG", "/usr/lib/custom")
    assert gramps_trees._system_env()["LD_LIBRARY_PATH"] == "/usr/lib/custom"


def test_data_folder_can_be_moved(tmp_path, monkeypatch):
    import launcher

    monkeypatch.setenv("GRAMPS_CONNECT_DESKTOP_DIR", str(tmp_path / "gc-data"))
    assert launcher.data_path("media") == str(tmp_path / "gc-data" / "media")
    monkeypatch.delenv("GRAMPS_CONNECT_DESKTOP_DIR")
    assert launcher.data_path() == os.path.join(os.path.expanduser("~"), ".gramps-connect-desktop")


@pytest.mark.parametrize("schema", [22, 23])  # Gramps 6.1, and master after it
def test_gramps_61_and_later_trees_are_refused(gramps_tree, data_path, schema):
    folder, _ = gramps_tree
    set_schema(folder, schema)
    trees = gramps_trees.GrampsTrees(data_path, [os.path.dirname(folder)])
    assert trees.available()[0]["problem"] == "schema_newer"
    assert trees.check(folder, None)["problem"] == "schema_newer"
    with pytest.raises(ValueError, match="schema_newer"):
        trees.link(folder, None)


def test_upgraded_tree_refused_before_the_watcher_notices(api):
    """Gramps 6.1 upgrades an added tree: the very next request is refused,
    without waiting for the watcher's poll, and nothing opens the tree."""
    app, client, login, trees, watcher, folder, media = api
    headers = login()
    tree_id = client.post("/api/desktop/gramps-trees", headers=headers, json={"db_path": folder}).json["tree_id"]
    _use_tree(app, tree_id)
    headers = login()
    watcher.poll()
    assert client.get("/api/people/", headers=headers).status_code == 200
    set_schema(folder, 22)  # no poll after this
    for method, path in [("get", "/api/people/"), ("get", "/api/metadata/"), ("post", "/api/notes/")]:
        rv = getattr(client, method)(path, headers=headers, json={} if method == "post" else None)
        assert rv.status_code == 409, path
        assert rv.json["error"] == "schema_newer"
    con = sqlite3.connect(os.path.join(folder, "sqlite.db"))
    version = con.execute("SELECT json_data FROM metadata WHERE setting = 'version'").fetchone()[0]
    con.close()
    assert json.loads(version)["value"] == "22"  # never downgraded or touched


def test_missing_media_folder_does_not_stop_the_tree(gramps_tree, data_path, tmp_path):
    folder, _ = gramps_tree
    trees = gramps_trees.GrampsTrees(data_path, [])
    gone = str(tmp_path / "unplugged-drive" / "media")
    check = trees.check(folder, gone)
    assert check["problem"] is None
    assert check["media_problem"] == "media_not_found"
    assert check["media"]["shown"] == 0
    tree_id = trees.link(folder, gone)["tree_id"]
    media_link = trees.media_link(tree_id)
    assert os.path.isdir(media_link) and not gramps_trees.is_dir_link(media_link)
    assert trees.state[tree_id]["media_path"] == ""
    # Stop using removes only links: the tree's own media folder, and
    # anything added to it here, is left alone.
    trees.unlink(tree_id)
    assert os.path.isdir(media_link)


def test_lock_info_and_unlock(gramps_tree, tmp_path):
    folder, _ = gramps_tree
    assert gramps_trees.lock_info(folder) is None
    with open(os.path.join(folder, "lock"), "w") as f:
        f.write("someone@laptop")
    info = gramps_trees.read_tree(folder)
    assert info["open_in_gramps"] is True
    assert info["lock"]["by"] == "someone@laptop" and info["lock"]["since"]
    assert gramps_trees.unlock(folder) is True
    assert not os.path.exists(os.path.join(folder, "lock"))
    assert gramps_trees.unlock(folder) is False  # nothing left to remove
    # Never removes a file called "lock" from a folder that isn't a tree.
    other = tmp_path / "not-a-tree"
    other.mkdir()
    (other / "lock").write_text("x")
    with pytest.raises(ValueError, match="not_a_tree"):
        gramps_trees.unlock(str(other))
    assert (other / "lock").exists()


def test_unlock_through_the_api(api):
    app, client, login, trees, watcher, folder, media = api
    headers = login()
    tree_id = client.post("/api/desktop/gramps-trees", headers=headers, json={"db_path": folder}).json["tree_id"]
    _use_tree(app, tree_id)
    headers = login()
    with open(os.path.join(folder, "lock"), "w") as f:
        f.write("dsblank@precision")  # left behind by a Gramps that stopped
    watcher.poll()
    watcher.poll()
    status = client.get("/api/desktop/status", headers=headers).json
    assert status["open_in_gramps"] is True and status["lock"]["by"] == "dsblank@precision"
    rv = _add_note(client, headers, "while locked")
    assert rv.status_code == 423 and "locked by Gramps" in rv.json["message"]

    rv = client.post("/api/desktop/gramps-trees/unlock", headers=headers, json={"tree_id": tree_id})
    assert rv.json == {"unlocked": True}
    assert client.get("/api/desktop/status", headers=headers).json["open_in_gramps"] is False
    assert _add_note(client, headers, "after unlock").status_code == 201

    # by folder, for a tree not in use here
    with open(os.path.join(folder, "lock"), "w") as f:
        f.write("x")
    rv = client.post("/api/desktop/gramps-trees/unlock", headers=headers, json={"db_path": folder})
    assert rv.json == {"unlocked": True}
