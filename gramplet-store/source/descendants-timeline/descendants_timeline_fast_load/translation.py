# Copyright (C) 2026 philippe Pouliquen <ph.plqn@proton.me>
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program; if not, see <https://www.gnu.org/licenses/>.

"""Shared translator for every module of the addon.

Gramps looks for an addon's ``locale`` folder next to the file passed to
``get_addon_translator``. The modules of this addon live in subfolders, so
they all import ``_`` from here, which points Gramps at the addon folder.
"""

import logging
import os

from gramps.gen.const import GRAMPS_LOCALE as glocale

_ADDON_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

try:
    _TRANSLATOR = glocale.get_addon_translator(
        os.path.join(_ADDON_DIR, "DescendantsTimelineFastLoad.gpr.py")
    )
except ValueError:
    _TRANSLATOR = glocale.translation

_ = _TRANSLATOR.gettext

# Run "gramps -d descendants_timeline_fast_load.translation" to see which catalogs
# were found: the Gramps language, and the addon catalog used as fallback.
_ADDON_CATALOG = getattr(_TRANSLATOR, "_fallback", None)
logging.getLogger(__name__).debug(
    "Gramps language: %s; addon catalog: %s (looked in %s)",
    getattr(_TRANSLATOR, "lang", "?"),
    getattr(_ADDON_CATALOG, "lang", None) or "none, English text shown",
    os.path.join(_ADDON_DIR, "locale"),
)
