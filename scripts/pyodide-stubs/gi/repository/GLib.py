# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Minimal stand-in for gi.repository.GLib -- see build-stub-wheels.py.
Provides only the four names gramps.gen.const actually reads (confirmed
by grep) to pick user data/config/cache/pictures directories. Under /tmp
specifically, not just any placeholder string -- gen.const's own migration
logic does a real shutil.copytree() into USER_DATA (built from
get_user_data_dir()'s return value) when ~/.gramps/grampsdb exists on the
machine actually running this, which a non-writable path like "/gramps/
data" fails against with a real PermissionError -- confirmed live, under
plain CPython verification with a real ~/.gramps present. /tmp is a safe
default: writable everywhere this runs, including Pyodide's own MEMFS."""


class GError(Exception):
    pass


class UserDirectory:
    DIRECTORY_PICTURES = "PICTURES"


def get_user_data_dir():
    return "/tmp/gramps-connect/data"


def get_user_config_dir():
    return "/tmp/gramps-connect/config"


def get_user_cache_dir():
    return "/tmp/gramps-connect/cache"


def get_user_special_dir(directory):
    return None
