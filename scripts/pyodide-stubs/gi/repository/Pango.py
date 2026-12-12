# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Stand-in for gi.repository.Pango in Pyodide -- see build-stub-wheels.py.

Lays out plain text (lines, wrapping at a width, ellipsizing, alignment)
measured by the browser through the cairo stand-in, for PangoCairo's
show_layout() to draw into its SVG. Markup is accepted but drawn as plain
text (tags are dropped); no bidi, attributes, tabs or justification.
"""
import html
import re

import cairo as _cairo

SCALE = 1024


def units_from_double(d):
    return int(round(d * SCALE))


def units_to_double(i):
    return i / SCALE


def PIXELS(d):
    return (int(d) + 512) >> 10


class Rectangle:
    def __init__(self, x=0, y=0, width=0, height=0):
        self.x, self.y, self.width, self.height = x, y, width, height

    def __repr__(self):
        return "Pango.Rectangle(%d, %d, %d, %d)" % (self.x, self.y, self.width, self.height)


class Weight:
    THIN, ULTRALIGHT, LIGHT, SEMILIGHT, BOOK, NORMAL, MEDIUM = 100, 200, 300, 350, 380, 400, 500
    SEMIBOLD, BOLD, ULTRABOLD, HEAVY, ULTRAHEAVY = 600, 700, 800, 900, 1000


class Style:
    NORMAL, OBLIQUE, ITALIC = 0, 1, 2


class Alignment:
    LEFT, CENTER, RIGHT = 0, 1, 2


class EllipsizeMode:
    NONE, START, MIDDLE, END = 0, 1, 2, 3


class WrapMode:
    WORD, CHAR, WORD_CHAR = 0, 1, 2


_WEIGHT_WORDS = {"thin": 100, "ultra-light": 200, "light": 300, "semi-light": 350, "book": 380,
                 "medium": 500, "semi-bold": 600, "bold": 700, "ultra-bold": 800, "heavy": 900}
_STYLE_WORDS = {"italic": Style.ITALIC, "oblique": Style.OBLIQUE}


class FontDescription:
    """Family, size, weight and style; size is in points unless absolute."""

    def __init__(self, desc=None):
        self._family = None
        self._size = 0
        self._absolute = False
        self._weight = Weight.NORMAL
        self._style = Style.NORMAL
        if desc:
            self._parse(desc)

    @classmethod
    def from_string(cls, desc):
        return cls(desc)

    def _parse(self, desc):
        words = str(desc).replace(",", " ").split()
        if words and re.fullmatch(r"\d+(\.\d+)?(px)?", words[-1]):
            size = words.pop()
            if size.endswith("px"):
                self.set_absolute_size(float(size[:-2]) * SCALE)
            else:
                self.set_size(int(float(size) * SCALE))
        while words and (words[-1].lower() in _WEIGHT_WORDS or words[-1].lower() in _STYLE_WORDS
                         or words[-1].lower() == "normal"):
            word = words.pop().lower()
            if word in _WEIGHT_WORDS:
                self._weight = _WEIGHT_WORDS[word]
            elif word in _STYLE_WORDS:
                self._style = _STYLE_WORDS[word]
        if words:
            self._family = " ".join(words)

    def copy(self):
        d = FontDescription()
        d.__dict__.update(self.__dict__)
        return d

    def set_family(self, family):
        self._family = family

    def get_family(self):
        return self._family

    def set_size(self, size):
        self._size, self._absolute = size, False

    def set_absolute_size(self, size):
        self._size, self._absolute = size, True

    def get_size(self):
        return int(self._size)

    def get_size_is_absolute(self):
        return self._absolute

    def set_weight(self, weight):
        self._weight = int(weight)

    def get_weight(self):
        return self._weight

    def set_style(self, style):
        self._style = int(style)

    def get_style(self):
        return self._style

    def merge(self, other, replace_existing):
        for attr in ("_family", "_size"):
            if getattr(other, attr) and (replace_existing or not getattr(self, attr)):
                setattr(self, attr, getattr(other, attr))
                if attr == "_size":
                    self._absolute = other._absolute

    def to_string(self):
        parts = [self._family or "Sans"]
        if self._weight != Weight.NORMAL:
            parts.append("Bold" if self._weight >= Weight.BOLD else str(self._weight))
        if self._style == Style.ITALIC:
            parts.append("Italic")
        if self._size:
            parts.append(("%gpx" if self._absolute else "%g") % (self._size / SCALE))
        return " ".join(parts)

    __str__ = to_string

    # For layout: CSS family, pixel size, weight, style.
    def _css(self, resolution=96.0):
        if not self._size:
            px = 10 * resolution / 72.0
        elif self._absolute:
            px = self._size / SCALE
        else:
            px = self._size / SCALE * resolution / 72.0
        weight = "normal" if self._weight == Weight.NORMAL else str(self._weight)
        style = {Style.ITALIC: "italic", Style.OBLIQUE: "oblique"}.get(self._style, "normal")
        return self._family or "Sans", px, weight, style


def font_description_from_string(desc):
    return FontDescription(desc)


class Context:
    def __init__(self):
        self._font = FontDescription("Sans 10")
        self.resolution = 96.0

    def set_font_description(self, desc):
        self._font = desc.copy()

    def get_font_description(self):
        return self._font.copy()


_TAG = re.compile(r"<[^>]*>")


class Layout:
    def __init__(self, context=None):
        self._context = context if context is not None else Context()
        self._text = ""
        self._font = None
        self._width = -1
        self._ellipsize = EllipsizeMode.NONE
        self._alignment = Alignment.LEFT
        self._wrap = WrapMode.WORD
        self._single_paragraph = False
        self._spacing = 0
        self._underline = False

    def get_context(self):
        return self._context

    # content
    def set_text(self, text, length=-1):
        text = str(text)
        self._text = text if length is None or length < 0 else text[:length]

    def get_text(self):
        return self._text

    def set_markup(self, markup, length=-1):
        markup = str(markup)
        if length is not None and length >= 0:
            markup = markup[:length]
        self._underline = bool(re.search(r"<u>|underline=", markup))
        self.set_text(html.unescape(_TAG.sub("", markup)))

    # settings
    def set_font_description(self, desc):
        self._font = desc.copy() if desc is not None else None

    def get_font_description(self):
        return self._font.copy() if self._font is not None else None

    def set_width(self, width):
        self._width = width

    def get_width(self):
        return self._width

    def set_height(self, height):
        pass

    def set_ellipsize(self, mode):
        self._ellipsize = int(mode)

    def get_ellipsize(self):
        return self._ellipsize

    def set_alignment(self, alignment):
        self._alignment = int(alignment)

    def get_alignment(self):
        return self._alignment

    def set_wrap(self, wrap):
        self._wrap = int(wrap)

    def get_wrap(self):
        return self._wrap

    def set_single_paragraph_mode(self, setting):
        self._single_paragraph = bool(setting)

    def set_spacing(self, spacing):
        self._spacing = spacing

    def set_justify(self, justify):
        pass

    def set_indent(self, indent):
        pass

    def set_attributes(self, attrs):
        pass

    def context_changed(self):
        pass

    # layout
    def _font_css(self):
        font = self._font or self._context.get_font_description()
        return font._css(self._context.resolution)

    def _measure(self, text):
        family, px, weight, style = self._font_css()
        return _cairo.measure_text(text, family, px, weight, style)

    def _advance(self, text):
        return self._measure(text)[0]

    def _ellipsized(self, text, limit):
        if self._advance(text) <= limit:
            return text
        mode = self._ellipsize
        lo, hi = 0, len(text)
        # Largest number of kept characters that still fits with the ellipsis.
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self._advance(self._cut(text, mid, mode)) <= limit:
                lo = mid
            else:
                hi = mid - 1
        return self._cut(text, lo, mode)

    @staticmethod
    def _cut(text, keep, mode):
        if mode == EllipsizeMode.START:
            return "…" + text[len(text) - keep:]
        if mode == EllipsizeMode.MIDDLE:
            head = (keep + 1) // 2
            return text[:head] + "…" + text[len(text) - (keep - head):]
        return text[:keep] + "…"

    def _wrapped(self, text, limit):
        lines = []
        line = ""
        for word in re.split(r"(?<=\s)(?=\S)", text):
            candidate = line + word
            if not line or self._advance(candidate.rstrip()) <= limit:
                line = candidate
                continue
            lines.append(line.rstrip())
            line = word
        if line or not lines:
            lines.append(line.rstrip())
        out = []
        for line in lines:  # break words longer than the width
            while self._wrap != WrapMode.WORD and len(line) > 1 and self._advance(line) > limit:
                cut = len(line) - 1
                while cut > 1 and self._advance(line[:cut]) > limit:
                    cut -= 1
                out.append(line[:cut])
                line = line[cut:]
            out.append(line)
        return out

    def _lines(self):
        """[(text, advance_px)] after paragraph breaks, wrapping and ellipsizing."""
        text = self._text
        paragraphs = [text.replace("\n", " ")] if self._single_paragraph else text.split("\n")
        limit = self._width / SCALE if self._width is not None and self._width >= 0 else None
        lines = []
        for para in paragraphs:
            if limit is None:
                lines.append(para)
            elif self._ellipsize != EllipsizeMode.NONE:
                lines.append(self._ellipsized(para, limit))
            else:
                lines.extend(self._wrapped(para, limit))
        return [(line, self._advance(line)) for line in lines]

    def _geometry(self):
        """Lines with x offsets and baselines, plus ink and logical rects (px)."""
        family, px, weight, style = self._font_css()
        _adv, _l, _r, _a, _d, font_ascent, font_descent = _cairo.measure_text("Mg", family, px, weight, style)
        line_height = font_ascent + font_descent
        spacing = self._spacing / SCALE
        lines = self._lines()
        widest = max((adv for _t, adv in lines), default=0.0)
        box = self._width / SCALE if self._width is not None and self._width >= 0 else widest
        placed = []
        ink = None
        for i, (text, adv) in enumerate(lines):
            if self._alignment == Alignment.CENTER:
                dx = (box - adv) / 2
            elif self._alignment == Alignment.RIGHT:
                dx = box - adv
            else:
                dx = 0.0
            baseline = i * (line_height + spacing) + font_ascent
            placed.append((dx, baseline, text))
            if text.strip():
                _adv, left, right, asc, desc, _fa, _fd = _cairo.measure_text(text, family, px, weight, style)
                r = (dx - left, baseline - asc, dx + right, baseline + desc)
                ink = r if ink is None else (min(ink[0], r[0]), min(ink[1], r[1]),
                                             max(ink[2], r[2]), max(ink[3], r[3]))
        height = len(lines) * line_height + max(0, len(lines) - 1) * spacing
        left = min((dx for dx, _b, _t in placed), default=0.0)
        logical = (left, 0.0, max((dx + adv for (dx, _b, _t), (_x, adv) in zip(placed, lines)), default=0.0) - left, height)
        ink = (ink[0], ink[1], ink[2] - ink[0], ink[3] - ink[1]) if ink else (0.0, 0.0, 0.0, 0.0)
        return placed, ink, logical, font_ascent

    def get_extents(self):
        _p, ink, logical, _a = self._geometry()
        to_units = lambda r: Rectangle(*(int(round(v * SCALE)) for v in r))
        return to_units(ink), to_units(logical)

    def get_pixel_extents(self):
        _p, ink, logical, _a = self._geometry()
        to_px = lambda r: Rectangle(int(r[0] // 1), int(r[1] // 1),
                                    int(-(-(r[0] + r[2]) // 1) - r[0] // 1),
                                    int(-(-(r[1] + r[3]) // 1) - r[1] // 1))
        return to_px(ink), to_px(logical)

    def get_size(self):
        logical = self.get_extents()[1]
        return logical.width, logical.height

    def get_pixel_size(self):
        logical = self.get_pixel_extents()[1]
        return logical.width, logical.height

    def get_line_count(self):
        return len(self._lines())

    def get_baseline(self):
        return int(round(self._geometry()[3] * SCALE))

    def is_ellipsized(self):
        return any(t != p for (t, _a), p in zip(self._lines(), self._text.split("\n")))

    def is_wrapped(self):
        return len(self._lines()) > len(self._text.split("\n"))

    def copy(self):
        layout = Layout(self._context)
        layout.__dict__.update(self.__dict__)
        return layout
