// See pyodideWorker.ts's runOne(): puts one Gramplet's zip on sys.path (or
// none) and returns the text of its other .py files. Its own module so a
// test can run it in a real Python.
//
// The previous Gramplet's modules come off sys.modules by top-level
// package, not one by one by __file__: a folder with no __init__.py (a
// namespace package, e.g. Descendants Timeline's layout/) has no __file__,
// so it stayed behind while its parent package was removed, and the next
// run of that Gramplet failed with KeyError: '<parent>' importing from it
// (#254).
//
// `prefix` is "/gramplets/" in the worker; the test passes its own folder.
export const USE_GRAMPLET_ZIP_PY = `
def _use_gramplet_zip(z, prefix="/gramplets/"):
    import sys, zipfile, importlib
    sys.path[:] = [p for p in sys.path if not p.startswith(prefix)]
    stale = set()
    for name, m in list(sys.modules.items()):
        f = getattr(m, "__file__", None) or ""
        if f.startswith(prefix) and not (z and f.startswith(z + "/")):
            stale.add(name.split(".")[0])
    for name in list(sys.modules):
        if name.split(".")[0] in stale:
            del sys.modules[name]
    importlib.invalidate_caches()
    if not z:
        return ""
    sys.path.insert(0, z)
    with zipfile.ZipFile(z) as zf:
        return "\\n".join(zf.read(n).decode("utf-8", "replace") for n in zf.namelist() if n.endswith(".py") and n != "gramplet.py")
`;
