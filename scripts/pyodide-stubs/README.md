# Pyodide stand-ins

Pure-Python stand-ins for the native libraries Gramps code needs, so that
Gramps Gramplets, such as the Contextual Family Trees Gramplet, can run
unchanged in the browser under Pyodide:

- `cairo/`: pycairo, drawing to SVG.
- `gi/`: PyGObject's `gi`, with `gi.repository.GLib`, `Pango` and
  `PangoCairo` (text layout measured by the browser, drawn through the
  cairo stand-in).
- `orjson/`: orjson, backed by the standard `json` module.
- `gramps/gen/plug/`: Gramps' `Gramplet` base class, for desktop text
  Gramplets.

`scripts/build-stub-wheels.py` packages the first three as wheels;
`scripts/build-gramps-wheel.py` copies `gramps/` into its Gramps wheel.

Unlike the rest of Gramps Connect (AGPL-3.0-or-later), the files in this
folder are licensed under the GNU General Public License, version 3 or
(at your option) any later version (see `LICENSE`), so they can be reused
in GPL projects such as Gramps and its addons.
