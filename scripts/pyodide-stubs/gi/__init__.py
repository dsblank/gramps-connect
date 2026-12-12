# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Minimal stand-in for PyGObject's gi -- see build-stub-wheels.py. Real gi
needs GObject-introspection typelibs, not available in Pyodide; gen.const
(the only caller) just needs require_version() to be a harmless no-op."""


def require_version(namespace, version):
    pass
