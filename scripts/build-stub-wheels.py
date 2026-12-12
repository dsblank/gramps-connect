#!/usr/bin/env python3
"""Builds small, real, pip-installable wheels -- "gi", "orjson" and "cairo" --
that stand in for gramps.gen.lib's two unmet native dependencies in
Pyodide. Real PyGObject (gi) is a C/GObject-introspection binding and real
orjson is a compiled Rust extension; neither is buildable for Pyodide/
WASM, and gen.lib only ever needs a handful of functions from each
(confirmed by reading their actual call sites -- see each stub module's
own docstring below), so a small pure-Python stand-in under the same
import name is a correct replacement for gen.lib's purposes, not just an
expedient one.

Previously these were injected into sys.modules at runtime (pyodideWorker.
ts's INSTALL_GRAMPS_STUBS_PY) -- real installable wheels instead, so
Pyodide's own loadPackage()/loadPackagesFromImports() can fetch and
register them exactly like any other package (see app/scripts/
copy-wasm.mjs), rather than a bespoke JS-side install step run before
every Gramplet.

Usage: python3 scripts/build-stub-wheels.py [--out DIR]
Requires: pip. No gramps checkout needed (unlike build-gramps-wheel.py --
this content never changes with gramps' own version).
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

# The stand-ins live as real files under scripts/pyodide-stubs/, so they
# can be read, linted and tested directly. That folder is licensed
# GPL-3.0-or-later (see its LICENSE), unlike the rest of Gramps Connect.
STUBS_DIR = Path(__file__).resolve().parent / "pyodide-stubs"


def _stub_file(rel: str) -> str:
    return (STUBS_DIR / rel).read_text(encoding="utf-8")


# name -> {relative path: content}. Each becomes its own wheel, named and
# versioned as if it were the real PyPI package it stands in for -- so a
# Gramplet that happens to `import orjson`/`import gi` for its own
# unrelated reasons would also get this stand-in rather than a real
# native one (there is no real one in Pyodide either way); an acceptable
# trade-off for a PoC, not worth a separate fake-vs-real naming scheme.
PACKAGES = {
    "gi": {
        "gi/__init__.py": _stub_file("gi/__init__.py"),
        "gi/repository/__init__.py": "",
        "gi/repository/GLib.py": _stub_file("gi/repository/GLib.py"),
        "gi/repository/Pango.py": _stub_file("gi/repository/Pango.py"),
        "gi/repository/PangoCairo.py": _stub_file("gi/repository/PangoCairo.py"),
    },
    "orjson": {
        "orjson/__init__.py": _stub_file("orjson/__init__.py"),
    },
    # Draws to SVG; see that file's docstring.
    "cairo": {
        "cairo/__init__.py": _stub_file("cairo/__init__.py"),
    },
}

VERSION = "0.1.0"


def pyproject_toml(name: str) -> str:
    return f"""\
[build-system]
requires = ["setuptools>=61"]
build-backend = "setuptools.build_meta"

[project]
name = "{name}"
version = "{VERSION}"
description = "Pyodide stand-in for {name} -- see scripts/build-stub-wheels.py"
requires-python = ">=3.9"

[tool.setuptools.packages.find]
include = ["{name}*"]
"""


def build_one(name: str, files: dict[str, str], out: Path) -> Path:
    with tempfile.TemporaryDirectory() as build_dir:
        build_root = Path(build_dir)
        for rel, content in files.items():
            dest = build_root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(content, encoding="utf-8")
        (build_root / "pyproject.toml").write_text(pyproject_toml(name), encoding="utf-8")
        subprocess.run(
            [sys.executable, "-m", "pip", "wheel", str(build_root), "--no-deps", "-w", str(out)],
            check=True,
        )
    wheels = sorted(out.glob(f"{name}-{VERSION}-*.whl"))
    if not wheels:
        print(f"No wheel produced for {name!r} -- check pip output above", file=sys.stderr)
        sys.exit(1)
    return wheels[-1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument(
        "--out", type=Path, default=Path(__file__).resolve().parent.parent / "dist" / "stub-wheels"
    )
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for name, files in PACKAGES.items():
        wheel_path = build_one(name, files, args.out)
        print(f"Built {wheel_path}")


if __name__ == "__main__":
    main()
