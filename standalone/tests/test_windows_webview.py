"""windows_webview.py's checks, run on any platform: the registry and the
drive type are passed in, and on Linux "<file>:Zone.Identifier" is just an
ordinary file name standing in for the NTFS stream."""

import sys

import pytest

import launcher
import windows_webview as ww

NDP = r"SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full"
WV2 = rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{ww.WEBVIEW2_CLIENT_ID}"


def registry(values):
    return lambda root, key, name: values.get((root, key, name))


GOOD = {
    ("HKEY_LOCAL_MACHINE", NDP, "Release"): 533325,
    ("HKEY_LOCAL_MACHINE", WV2, "pv"): "131.0.2903.70",
}


def problem(values, network=False):
    return ww.window_problem("C:\\app", read=registry(values), network=lambda _: network)


def test_no_problem_with_dotnet_and_webview2():
    assert problem(GOOD) is None


def test_network_drive_comes_first():
    key, message, link = problem(GOOD, network=True)
    assert key == "network-drive"
    assert link is None
    assert "copy the gramps-connect-desktop folder" in message


@pytest.mark.parametrize("release", [None, 460805])  # missing, 4.7.1
def test_old_or_missing_dotnet(release):
    values = dict(GOOD)
    values[("HKEY_LOCAL_MACHINE", NDP, "Release")] = release
    key, _message, link = problem(values)
    assert key == "dotnet"
    assert link == ww.DOTNET_DOWNLOAD_URL


def test_dotnet_472_is_enough():
    values = dict(GOOD)
    values[("HKEY_LOCAL_MACHINE", NDP, "Release")] = ww.DOTNET_472_RELEASE
    assert problem(values) is None


@pytest.mark.parametrize("version", [None, "0.0.0.0", ""])
def test_missing_or_uninstalled_webview2(version):
    values = dict(GOOD)
    values[("HKEY_LOCAL_MACHINE", WV2, "pv")] = version
    key, _message, link = problem(values)
    assert key == "webview2"
    assert link == ww.WEBVIEW2_DOWNLOAD_URL


def test_per_user_webview2_counts():
    values = {
        ("HKEY_LOCAL_MACHINE", NDP, "Release"): 533325,
        ("HKEY_CURRENT_USER", rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{ww.WEBVIEW2_CLIENT_ID}", "pv"): "120.0.1.0",
    }
    assert problem(values) is None


@pytest.mark.skipif(sys.platform == "win32", reason="uses ':' in a plain file name")
def test_remove_download_marks_only_from_dlls(tmp_path):
    sub = tmp_path / "pythonnet" / "runtime"
    sub.mkdir(parents=True)
    (sub / "Python.Runtime.dll").write_text("")
    (sub / "Python.Runtime.dll:Zone.Identifier").write_text("[ZoneTransfer]\nZoneId=3\n")
    (tmp_path / "other.DLL").write_text("")
    (tmp_path / "other.DLL:Zone.Identifier").write_text("")
    (tmp_path / "untagged.dll").write_text("")
    (tmp_path / "readme.txt:Zone.Identifier").write_text("")

    assert ww.remove_download_marks(str(tmp_path)) == 2
    assert not (sub / "Python.Runtime.dll:Zone.Identifier").exists()
    assert not (tmp_path / "other.DLL:Zone.Identifier").exists()
    assert (sub / "Python.Runtime.dll").exists()
    assert (tmp_path / "readme.txt:Zone.Identifier").exists()
    assert ww.remove_download_marks(str(tmp_path)) == 0


def test_notice_shown_once_per_problem(tmp_path):
    marker = str(tmp_path / "window-notice")
    shown = []
    ww.notice_once("dotnet", marker, lambda: shown.append("dotnet"))
    ww.notice_once("dotnet", marker, lambda: shown.append("dotnet"))
    ww.notice_once("webview2", marker, lambda: shown.append("webview2"))
    assert shown == ["dotnet", "webview2"]


def test_log_keeps_previous_launch_and_console_output(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("GRAMPS_CONNECT_DESKTOP_DIR", str(tmp_path))
    (tmp_path / launcher.LOG_FILE).write_text("last time\n")
    monkeypatch.setattr(launcher, "_log", None)
    monkeypatch.setattr(sys, "stdout", sys.stdout)
    monkeypatch.setattr(sys, "stderr", sys.stderr)

    path = launcher.start_log()
    print("to both")
    launcher.log_only("log only")
    launcher._log.close()

    text = (tmp_path / launcher.LOG_FILE).read_text()
    assert path == str(tmp_path / launcher.LOG_FILE)
    assert "to both" in text and "log only" in text
    assert (tmp_path / "gramps-connect-desktop.previous.log").read_text() == "last time\n"
    out = capsys.readouterr().out
    assert "to both" in out and "log only" not in out


def test_log_without_a_console(tmp_path, monkeypatch):
    """A frozen app with no console has sys.stdout None; printing must
    still work and reach the log."""
    monkeypatch.setenv("GRAMPS_CONNECT_DESKTOP_DIR", str(tmp_path))
    monkeypatch.setattr(launcher, "_log", None)
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)

    launcher.start_log()
    print("no console")
    launcher._log.close()
    assert "no console" in (tmp_path / launcher.LOG_FILE).read_text()


def test_parse_args_check_window_flags():
    args = launcher.parse_args(["--check-window", "--keep-download-marks"])
    assert args.check_window and args.keep_download_marks
    assert not launcher.parse_args([]).check_window
