"""Why the app's own window might not open on Windows, and what to tell
the person when it doesn't.

On Windows the window is WebView2 driven through pythonnet, which runs on
.NET Framework. Three things on the person's computer, not in our build,
can stop it:

- The files came from a downloaded zip. Windows' "Extract All" tags every
  file it unpacks as coming from the internet (a hidden Zone.Identifier
  stream beside each file), and .NET Framework refuses to load an
  assembly tagged that way. pythonnet then fails with "Failed to resolve
  Python.Runtime.Loader.Initialize from ...\\Python.Runtime.dll", after
  .NET itself started fine. remove_download_marks() takes the tags off
  our own DLLs before the window is opened.
- The folder is on a network drive, which .NET treats the same way as a
  downloaded file, and which no tag removal helps with.
- .NET Framework 4.7.2+ or the WebView2 runtime is missing. Without
  WebView2, pywebview doesn't fail: it quietly falls back to Internet
  Explorer's engine, which can't run the app at all.

window_problem() checks the last two before pywebview is started, so the
person gets told what to install instead of a broken window.
"""

from __future__ import annotations

import os
import sys

# .NET Framework 4.7.2's "Release" value: pythonnet 3's Python.Runtime.dll
# targets netstandard2.0, which needs 4.7.2 on .NET Framework.
DOTNET_472_RELEASE = 461808
DOTNET_DOWNLOAD_URL = "https://dotnet.microsoft.com/download/dotnet-framework"
# The Evergreen WebView2 runtime's id under EdgeUpdate\Clients, the same
# key pywebview's own check reads (webview/platforms/winforms.py).
WEBVIEW2_CLIENT_ID = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
WEBVIEW2_DOWNLOAD_URL = "https://developer.microsoft.com/microsoft-edge/webview2/"

_BROWSER_NOTE = (
    "It will open in your web browser instead. Leave the black window that "
    "opened with it running while you use Gramps Connect, and close it "
    "when you're done."
)


def remove_download_marks(root: str) -> int:
    """Remove the "downloaded from the internet" tag from every DLL under
    `root`, returning how many had one.

    The tag is an NTFS alternate data stream, opened as "<file>:Zone.Identifier".
    Drives without them (FAT32/exFAT USB sticks) and folders we can't write
    to just have nothing to remove.
    """
    removed = 0
    for folder, _dirs, files in os.walk(root):
        for name in files:
            if not name.lower().endswith(".dll"):
                continue
            try:
                os.remove(os.path.join(folder, name) + ":Zone.Identifier")
                removed += 1
            except OSError:
                pass
    return removed


def on_network_drive(path: str) -> bool:
    import ctypes

    drive = os.path.splitdrive(os.path.abspath(path))[0]
    if drive.startswith("\\\\"):
        return True  # a \\server\share path
    DRIVE_REMOTE = 4
    return ctypes.windll.kernel32.GetDriveTypeW(drive + "\\") == DRIVE_REMOTE


def _registry_value(root: str, key: str, name: str):
    import winreg

    try:
        with winreg.OpenKey(getattr(winreg, root), key) as handle:
            return winreg.QueryValueEx(handle, name)[0]
    except OSError:
        return None


def dotnet_release(read=_registry_value) -> int | None:
    value = read(
        "HKEY_LOCAL_MACHINE", r"SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full", "Release"
    )
    return value if isinstance(value, int) else None


def webview2_version(read=_registry_value) -> str | None:
    # A per-machine install of a 64-bit Windows registers under
    # WOW6432Node; a per-user one under HKEY_CURRENT_USER. An uninstalled
    # runtime can leave its key behind with version 0.0.0.0.
    for root, key in (
        ("HKEY_LOCAL_MACHINE", rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_ID}"),
        ("HKEY_LOCAL_MACHINE", rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_ID}"),
        ("HKEY_CURRENT_USER", rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_ID}"),
    ):
        version = read(root, key, "pv")
        if isinstance(version, str) and version.strip("0.") != "":
            return version
    return None


def window_problem(app_dir: str, read=_registry_value, network=on_network_drive):
    """What on this computer stops the app's own window from opening, as
    (key, message, download link or None), or None if nothing we know of.
    `key` names the problem, so the person is told about each one once."""
    if network(app_dir):
        return (
            "network-drive",
            "Gramps Connect can't open its own window when it's run from a "
            "network drive. " + _BROWSER_NOTE + "\n\nTo use its own window, "
            "copy the gramps-connect-desktop folder to this computer (for "
            "example into Documents) and run it from there.",
            None,
        )
    release = dotnet_release(read)
    if release is None or release < DOTNET_472_RELEASE:
        return (
            "dotnet",
            "Gramps Connect needs Microsoft .NET Framework 4.7.2 or newer to "
            "open its own window. " + _BROWSER_NOTE + "\n\nOpen Microsoft's "
            "download page for .NET Framework now?",
            DOTNET_DOWNLOAD_URL,
        )
    if webview2_version(read) is None:
        return (
            "webview2",
            "Gramps Connect needs the Microsoft Edge WebView2 Runtime to open "
            "its own window. " + _BROWSER_NOTE + "\n\nOpen Microsoft's "
            "download page for WebView2 now? (Choose the \"Evergreen "
            "Bootstrapper\".)",
            WEBVIEW2_DOWNLOAD_URL,
        )
    return None


def failure_message(log_path: str) -> str:
    return (
        "Gramps Connect couldn't open its own window. " + _BROWSER_NOTE
        + "\n\nIf you report this, please include this file, which says "
        f"what went wrong:\n{log_path}"
    )


def show_notice(message: str, link: str | None) -> None:
    """A plain Windows message box, which works without .NET. With a link,
    it asks Yes/No and opens the link on Yes."""
    import ctypes
    import webbrowser

    MB_OK, MB_YESNO, MB_ICONINFORMATION = 0x0, 0x4, 0x40
    MB_SETFOREGROUND, MB_TOPMOST = 0x10000, 0x40000
    IDYES = 6
    flags = (MB_YESNO if link else MB_OK) | MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST
    answer = ctypes.windll.user32.MessageBoxW(None, message, "Gramps Connect", flags)
    if link and answer == IDYES:
        webbrowser.open(link)


def notice_once(key: str, marker_file: str, show) -> None:
    """Call show() unless the last notice shown was for this same problem,
    so a person who can't fix it isn't asked on every launch."""
    try:
        with open(marker_file, encoding="utf-8") as f:
            if f.read().strip() == key:
                return
    except OSError:
        pass
    show()
    try:
        with open(marker_file, "w", encoding="utf-8") as f:
            f.write(key)
    except OSError:
        pass


def is_windows_build() -> bool:
    return sys.platform == "win32" and getattr(sys, "frozen", False)
