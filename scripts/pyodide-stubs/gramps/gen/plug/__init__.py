# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Stand-in for Gramps' gramps.gen.plug in Gramps Connect's browser build
of Gramps (see scripts/build-gramps-wheel.py): only the Gramplet base
class, for running desktop text Gramplets. Gramps' plugin registry,
reports, menus and options aren't here."""

from ._gramplet import Gramplet

__all__ = ["Gramplet"]
