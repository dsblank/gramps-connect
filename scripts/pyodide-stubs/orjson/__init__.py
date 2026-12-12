# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Minimal stand-in for orjson -- see build-stub-wheels.py. Real orjson is
a compiled Rust extension, not buildable for Pyodide/WASM; gramps.gen.lib.
json_utils only ever calls loads()/dumps() (confirmed by grep), both pure
stdlib-equivalent operations, so a plain json-backed shim is a correct
replacement for gen.lib's purposes -- dumps() returns bytes, matching real
orjson's own signature, not str."""
import json as _json


def loads(data):
    return _json.loads(data)


def dumps(obj, default=None):
    return _json.dumps(obj, default=default).encode()
