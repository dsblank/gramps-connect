# Copyright (C) 2026      Claude AI (wish coding by Brian McCullough)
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
#
# build 20261210.2133

"""Life bar fill colors chosen in the view's Configure dialog.

Kept as module state, like theme_colors: the view sets it from its
config, the renderer reads it at each draw.

Fills are semitransparent: a color is (r, g, b, alpha), and a lighter
shade (an uncertain part of a bar) is a more transparent one, so it
blends with the theme background, light or dark. Philippe's original
colors mixed 18% white into each fill; 82% opacity over white gives
exactly the same color, so the default look on a light theme is kept.
Black and white mode uses solid white (r, g, b) fills, for printing.
"""

MODE_COLOR = 0
MODE_GRAYSCALE = 1
MODE_BLACK_AND_WHITE = 2

GENERATION_COLOR_COUNT = 8

# Generation 1 and 2 are Philippe's original blue and teal (before their
# 18% white). Generation 9 uses color 1 again, and so on.
DEFAULT_GENERATION_COLORS = (
    "#3366bf",  # blue
    "#269980",  # teal
    "#bf4d40",  # brick red
    "#d98c26",  # orange
    "#804db3",  # purple
    "#669933",  # olive green
    "#bf4d8c",  # rose
    "#8c6640",  # brown
)
DEFAULT_SPOUSE = "#c7c7c7"  # Philippe's spouse gray at 82% opacity
DEFAULT_OPACITY = 82  # percent
# Life bar outline: the theme text color unless a color is chosen, and
# Philippe's 2 pixels at zoom 1.
DEFAULT_OUTLINE_USE_THEME = True
DEFAULT_OUTLINE_COLOR = "#000000"
DEFAULT_OUTLINE_WIDTH = 2  # pixels at zoom 1; 0 = no outline, 4 at most

_WHITE = (1.0, 1.0, 1.0)

_mode = MODE_COLOR
_generation = [None] * GENERATION_COLOR_COUNT
_spouse = None
_opacity = DEFAULT_OPACITY / 100
_outline = None  # None = theme text color
_outline_width = float(DEFAULT_OUTLINE_WIDTH)


def hex_to_rgb(value):
    """'#rrggbb' as an (r, g, b) tuple of floats, or None if not valid."""
    if not isinstance(value, str) or len(value) != 7 or not value.startswith("#"):
        return None
    try:
        return tuple(int(value[i:i + 2], 16) / 255 for i in (1, 3, 5))
    except ValueError:
        return None


def configure(mode, generation_colors, spouse, opacity_percent,
              outline_use_theme=DEFAULT_OUTLINE_USE_THEME,
              outline_color=DEFAULT_OUTLINE_COLOR,
              outline_width=DEFAULT_OUTLINE_WIDTH):
    """Set the mode, the generation colors and spouse color (hex strings),
    the opacity (percent) and the life bar outline."""
    global _mode, _spouse, _opacity, _outline, _outline_width
    _mode = mode if mode in (MODE_COLOR, MODE_GRAYSCALE, MODE_BLACK_AND_WHITE) else MODE_COLOR
    for index, default in enumerate(DEFAULT_GENERATION_COLORS):
        value = generation_colors[index] if index < len(generation_colors) else default
        _generation[index] = hex_to_rgb(value) or hex_to_rgb(default)
    _spouse = hex_to_rgb(spouse) or hex_to_rgb(DEFAULT_SPOUSE)
    try:
        _opacity = min(100, max(10, int(opacity_percent))) / 100
    except (TypeError, ValueError):
        _opacity = DEFAULT_OPACITY / 100
    _outline = None if outline_use_theme else hex_to_rgb(outline_color)
    try:
        # At most 4: a wider outline eats into the name label.
        _outline_width = float(min(4, max(0, int(outline_width))))
    except (TypeError, ValueError):
        _outline_width = float(DEFAULT_OUTLINE_WIDTH)


configure(MODE_COLOR, DEFAULT_GENERATION_COLORS, DEFAULT_SPOUSE, DEFAULT_OPACITY)


def _finish(rgb):
    if _mode == MODE_BLACK_AND_WHITE:
        return _WHITE
    if _mode == MODE_GRAYSCALE:
        red, green, blue = rgb
        gray = 0.299 * red + 0.587 * green + 0.114 * blue
        rgb = (gray, gray, gray)
    return (*rgb, _opacity)


def generation_color(generation):
    """Fill for a descendant of *generation* (1 = the root person)."""
    return _finish(_generation[(generation - 1) % GENERATION_COLOR_COUNT])


def spouse_color():
    return _finish(_spouse)


def outline_color():
    """The chosen outline color as (r, g, b), or None for the theme text
    color. Black and white mode always uses the theme text color."""
    if _outline is None or _mode == MODE_BLACK_AND_WHITE:
        return None
    if _mode == MODE_GRAYSCALE:
        red, green, blue = _outline
        gray = 0.299 * red + 0.587 * green + 0.114 * blue
        return (gray, gray, gray)
    return _outline


def outline_width():
    """Outline width in pixels at zoom 1."""
    return _outline_width


def lighter(color, amount):
    """A lighter shade: more transparent for an (r, g, b, a) color, mixed
    with white (as Philippe's code did) for an (r, g, b) color."""
    if len(color) == 4:
        red, green, blue, alpha = color
        return (red, green, blue, alpha * (1.0 - amount))
    return tuple((1.0 - amount) * c + amount for c in color)


def set_source(context, color):
    """Cairo source for an (r, g, b) or (r, g, b, a) color."""
    if len(color) == 4:
        context.set_source_rgba(*color)
    else:
        context.set_source_rgb(*color)
