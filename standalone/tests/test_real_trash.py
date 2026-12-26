"""Delete a tree to this computer's real Trash and bring it back.

Only with REAL_TRASH=1, which .github/workflows/desktop-trash.yml sets on
GitHub's own Windows, macOS and Linux machines: nothing else shows what the
Recycle Bin and the macOS Trash really do. Needs no Gramps.
"""

import os
import shutil
import sqlite3
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

import tree_trash

pytestmark = pytest.mark.skipif(os.environ.get("REAL_TRASH") != "1", reason="uses the real Trash")


@pytest.fixture
def tree():
    # In the home folder, where the app keeps its data, not a temp folder.
    base = Path.home() / f".gramps-connect-trash-test-{uuid.uuid4().hex[:8]}"
    tree_id = "tree-1"
    database = base / "gramps" / "grampsdb" / tree_id
    database.mkdir(parents=True)
    (database / "name.txt").write_text("Test", encoding="utf8")
    con = sqlite3.connect(database / "sqlite.db")
    con.executescript("CREATE TABLE person (h); CREATE TABLE media (h); INSERT INTO person VALUES (1);")
    con.close()
    media = base / "media" / tree_id
    media.mkdir(parents=True)
    (media / "a.jpg").write_bytes(b"x" * 3_000_000)
    trash = tree_trash.TreeTrash(lambda *parts: str(base.joinpath(*parts)))
    trash.restore_all()
    yield trash, base, tree_id, f"Åse {base.name[-8:]}"
    shutil.rmtree(base, ignore_errors=True)


def powershell(script, **env):
    result = subprocess.run(
        ["powershell", "-NoProfile", "-Command", script],
        capture_output=True, text=True, timeout=90, env={**os.environ, **env},
    )
    print(result.stdout, result.stderr)
    return result.stdout.strip()


def put_back(folder: Path):
    """What Restore / Put Back does, by each system's own means."""
    if sys.platform == "win32":
        # The tree's id is in the name, as plain ASCII, so it finds this one only.
        found = powershell(
            "$bin = (New-Object -ComObject Shell.Application).Namespace(10);"
            "$item = $bin.Items() | Where-Object { $_.Name -like ('*' + $env:PART + '*') };"
            "if ($item) { $item.InvokeVerb('undelete'); Start-Sleep 3; 'found' }",
            PART=folder.name.split()[1],
        )
        assert found.endswith("found"), "not in the Recycle Bin"
    elif sys.platform == "darwin":
        binned = Path.home() / ".Trash" / folder.name
        assert binned.is_dir()
        store = Path.home() / ".Trash" / ".DS_Store"
        print("Put Back location recorded:", store.is_file() and b"ptbL" in store.read_bytes())
        os.rename(binned, folder)
    else:
        share = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
        os.rename(share / "Trash" / "files" / folder.name, folder)
        (share / "Trash" / "info" / f"{folder.name}.trashinfo").unlink()


def test_delete_and_put_back(tree):
    trash, base, tree_id, name = tree
    info = trash.describe(tree_id)
    print("describe:", info)
    assert info["problem"] is None
    trash.delete(tree_id, name)
    assert not (base / "gramps" / "grampsdb" / tree_id).exists()
    assert not (base / "media" / tree_id).exists()
    put_back(base / "deleted-trees" / tree_trash.folder_name(name))
    assert trash.restore_all() == [name]
    assert (base / "media" / tree_id / "a.jpg").stat().st_size == 3_000_000
    con = sqlite3.connect(base / "gramps" / "grampsdb" / tree_id / "sqlite.db")
    assert con.execute("SELECT COUNT(*) FROM person").fetchone() == (1,)
    con.close()


@pytest.mark.skipif(sys.platform != "win32", reason="Windows only")
def test_recycle_bin_limit(tree, monkeypatch):
    """A tree over the bin's limit, or a bin that's off, is refused."""
    import winreg

    trash, base, tree_id, name = tree
    real_open, values = winreg.OpenKey, {}
    print(powershell(
        r"Get-ChildItem HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket -Recurse"
        " | Get-ItemProperty | Out-String"
    ))
    real_query = winreg.QueryValueEx
    monkeypatch.setattr(
        winreg, "QueryValueEx", lambda key, value: (values[value], 4) if value in values else real_query(key, value)
    )
    # Any key that exists, should this machine have none for the volume.
    monkeypatch.setattr(
        winreg, "OpenKey", lambda hive, path: real_open(hive, "Software" if "BitBucket" in path else path)
    )
    values.update(MaxCapacity=1, NukeOnDelete=0)
    assert trash.describe(tree_id)["problem"] == "too_big"
    values.update(MaxCapacity=5000)
    assert trash.describe(tree_id)["problem"] is None
    values.update(NukeOnDelete=1)
    assert trash.describe(tree_id)["problem"] == "no_recycle_bin"
