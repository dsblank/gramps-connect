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

"""Theme text color for everything drawn in black before.

The timeline draws on the theme background (nothing paints it), so text
and outlines take the theme foreground color: dark on a light theme,
light on a dark one. The draw callbacks call update_from_widget() before
each draw; the renderers call foreground().
"""

_FOREGROUND = (0.0, 0.0, 0.0)  # until a widget has been drawn


def update_from_widget(widget):
    """Read the normal (not dimmed) theme text color of *widget*."""
    global _FOREGROUND
    try:
        from gi.repository import Gtk

        style = widget.get_style_context()
        # Read the NORMAL state: the widget is insensitive while the
        # timeline loads, and its dimmed color must not stick.
        style.save()
        try:
            style.set_state(Gtk.StateFlags.NORMAL)
            rgba = style.get_color(Gtk.StateFlags.NORMAL)
        finally:
            style.restore()
    except (AttributeError, ImportError, TypeError, ValueError):
        return
    _FOREGROUND = (rgba.red, rgba.green, rgba.blue)


def foreground():
    """The theme text color as an (r, g, b) tuple for cairo."""
    return _FOREGROUND
