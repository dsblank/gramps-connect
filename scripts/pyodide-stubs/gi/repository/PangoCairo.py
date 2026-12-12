# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Stand-in for gi.repository.PangoCairo in Pyodide -- see
build-stub-wheels.py. Connects the Pango stand-in's layouts to the cairo
stand-in's contexts: show_layout() draws a layout's lines, top-left at the
current point, with the context's color and transform."""
from gi.repository import Pango


def create_context(cr):
    return Pango.Context()


def create_layout(cr):
    return Pango.Layout(Pango.Context())


def update_context(cr, context):
    pass


def update_layout(cr, layout):
    pass


def context_set_resolution(context, dpi):
    context.resolution = dpi


def context_get_resolution(context):
    return context.resolution


def context_set_font_options(context, options):
    pass


def show_layout(cr, layout):
    placed, _ink, _logical, _ascent = layout._geometry()
    family, px, weight, style = layout._font_css()
    x, y = cr.get_current_point()
    cr.draw_text_run(placed, family, px, weight, style, x, y, underline=layout._underline)


def show_layout_line(cr, line):
    raise NotImplementedError("show_layout_line() isn't supported; use show_layout()")


def layout_path(cr, layout):
    raise NotImplementedError("layout_path() isn't supported")


class FontMap:
    """The browser's installed fonts can't be listed, so list_families() is
    empty; callers fall back to CSS family names, which the browser resolves."""

    _default = None

    @classmethod
    def get_default(cls):
        if cls._default is None:
            cls._default = cls()
        return cls._default

    def list_families(self):
        return []

    def create_context(self):
        return Pango.Context()

    def load_font(self, context, desc):
        return None

    def get_resolution(self):
        return 96.0

    def set_resolution(self, dpi):
        pass


def font_map_get_default():
    return FontMap.get_default()
