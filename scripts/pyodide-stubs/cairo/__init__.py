# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Stand-in for pycairo in Pyodide -- see scripts/build-stub-wheels.py.

Real pycairo needs the native cairo library, not available in Pyodide.
This implements the drawing subset Gramps code uses (paths, arcs, fills,
strokes, dashes, clipping, transforms, "toy" text) and records it as SVG:
draw on any surface, then call surface.to_svg() (or finish() an
SVGSurface given a filename or file object) and show the string with
html(). Like cairo itself, paths are transformed to device space as they
are built, so a transform between building and stroking a path behaves
the same as in cairo.

Text is measured with the browser's own canvas (OffscreenCanvas
measureText) when running in Pyodide, so text_extents() matches what the
SVG later shows; under plain CPython an approximation is used instead.

Not supported: gradients and image sources (set_source() takes only a
SolidPattern), PNG/PDF output, operators, and reset_clip().
"""
import math
import re
from collections import namedtuple

# --- constants (pycairo exposes both enums and flat FORMAT_* names) ---------


class Format:
    INVALID, ARGB32, RGB24, A8, A1, RGB16_565 = -1, 0, 1, 2, 3, 4


class LineCap:
    BUTT, ROUND, SQUARE = 0, 1, 2


class LineJoin:
    MITER, ROUND, BEVEL = 0, 1, 2


class FillRule:
    WINDING, EVEN_ODD = 0, 1


class FontSlant:
    NORMAL, ITALIC, OBLIQUE = 0, 1, 2


class FontWeight:
    NORMAL, BOLD = 0, 1


class HintStyle:
    DEFAULT, NONE, SLIGHT, MEDIUM, FULL = 0, 1, 2, 3, 4


class HintMetrics:
    DEFAULT, OFF, ON = 0, 1, 2


class Antialias:
    DEFAULT, NONE, GRAY, SUBPIXEL, FAST, GOOD, BEST = 0, 1, 2, 3, 4, 5, 6


class Operator:
    CLEAR, SOURCE, OVER = 0, 1, 2


class Content:
    COLOR, ALPHA, COLOR_ALPHA = 0x1000, 0x2000, 0x3000


FORMAT_INVALID, FORMAT_ARGB32, FORMAT_RGB24, FORMAT_A8, FORMAT_A1, FORMAT_RGB16_565 = -1, 0, 1, 2, 3, 4
LINE_CAP_BUTT, LINE_CAP_ROUND, LINE_CAP_SQUARE = 0, 1, 2
LINE_JOIN_MITER, LINE_JOIN_ROUND, LINE_JOIN_BEVEL = 0, 1, 2
FILL_RULE_WINDING, FILL_RULE_EVEN_ODD = 0, 1
FONT_SLANT_NORMAL, FONT_SLANT_ITALIC, FONT_SLANT_OBLIQUE = 0, 1, 2
FONT_WEIGHT_NORMAL, FONT_WEIGHT_BOLD = 0, 1
HINT_STYLE_DEFAULT, HINT_STYLE_NONE, HINT_STYLE_SLIGHT, HINT_STYLE_MEDIUM, HINT_STYLE_FULL = 0, 1, 2, 3, 4
HINT_METRICS_DEFAULT, HINT_METRICS_OFF, HINT_METRICS_ON = 0, 1, 2
ANTIALIAS_DEFAULT, ANTIALIAS_NONE, ANTIALIAS_GRAY, ANTIALIAS_SUBPIXEL = 0, 1, 2, 3
OPERATOR_CLEAR, OPERATOR_SOURCE, OPERATOR_OVER = 0, 1, 2
CONTENT_COLOR, CONTENT_ALPHA, CONTENT_COLOR_ALPHA = 0x1000, 0x2000, 0x3000

version = "1.26.0"
version_info = (1, 26, 0)
CAIRO_VERSION_STRING = "1.18.0"


class Error(Exception):
    pass


TextExtents = namedtuple("TextExtents", "x_bearing y_bearing width height x_advance y_advance")
FontExtents = namedtuple("FontExtents", "ascent descent height max_x_advance max_y_advance")


# --- text measurement -------------------------------------------------------

_GENERIC = {"sans": "sans-serif", "sans-serif": "sans-serif", "serif": "serif",
            "monospace": "monospace", "mono": "monospace", "system-ui": "system-ui"}


def css_font_family(family):
    """A CSS font-family list for a cairo/Pango family name (or a comma list)."""
    names = [n.strip() for n in str(family or "").split(",") if n.strip()]
    out = []
    for name in names:
        generic = _GENERIC.get(name.casefold())
        out.append(generic if generic else '"%s"' % name.replace('"', ""))
    if not any(n in ("sans-serif", "serif", "monospace", "system-ui") for n in out):
        out.append("sans-serif")
    return ", ".join(out)


_canvas = None
_measure_cache = {}


def _canvas_context():
    global _canvas
    if _canvas is None:
        try:
            from js import OffscreenCanvas  # Pyodide only
            _canvas = OffscreenCanvas.new(1, 1).getContext("2d")
        except Exception:
            _canvas = False
    return _canvas or None


def measure_text(text, family, size, weight="normal", style="normal"):
    """(advance, ink_left, ink_right, ink_ascent, ink_descent, font_ascent,
    font_descent)
    of a single line of text, in the same units as size (pixels)."""
    key = (text, family, size, weight, style)
    hit = _measure_cache.get(key)
    if hit is not None:
        return hit
    ctx = _canvas_context()
    if ctx is not None and size > 0:
        # Measure at a fixed size and scale: tiny sizes lose precision.
        ctx.font = "%s %s 100px %s" % (style, weight, css_font_family(family))
        m = ctx.measureText(text)
        k = size / 100.0
        result = (m.width * k, m.actualBoundingBoxLeft * k, m.actualBoundingBoxRight * k,
                  m.actualBoundingBoxAscent * k, m.actualBoundingBoxDescent * k, m.fontBoundingBoxAscent * k,
                  m.fontBoundingBoxDescent * k)
    else:
        width = 0.55 * size * len(text)
        ink = bool(text.strip())
        result = (width, 0.0, width if ink else 0.0, 0.72 * size if ink else 0.0, 0.0,
                  0.8 * size, 0.2 * size)
    if len(_measure_cache) > 20000:
        _measure_cache.clear()
    _measure_cache[key] = result
    return result


# --- matrices ---------------------------------------------------------------


class Matrix:
    def __init__(self, xx=1.0, yx=0.0, xy=0.0, yy=1.0, x0=0.0, y0=0.0):
        self.xx, self.yx, self.xy, self.yy, self.x0, self.y0 = xx, yx, xy, yy, x0, y0

    def __iter__(self):
        return iter((self.xx, self.yx, self.xy, self.yy, self.x0, self.y0))

    def __repr__(self):
        return "cairo.Matrix(%g, %g, %g, %g, %g, %g)" % tuple(self)

    def __eq__(self, other):
        return isinstance(other, Matrix) and tuple(self) == tuple(other)

    def copy(self):
        return Matrix(*self)

    def multiply(self, other):
        """self then other, as pycairo's Matrix.multiply."""
        a, o = self, other
        return Matrix(a.xx * o.xx + a.yx * o.xy, a.xx * o.yx + a.yx * o.yy,
                      a.xy * o.xx + a.yy * o.xy, a.xy * o.yx + a.yy * o.yy,
                      a.x0 * o.xx + a.y0 * o.xy + o.x0, a.x0 * o.yx + a.y0 * o.yy + o.y0)

    __mul__ = multiply

    def translate(self, tx, ty):
        self._set(Matrix(1, 0, 0, 1, tx, ty).multiply(self))

    def scale(self, sx, sy):
        self._set(Matrix(sx, 0, 0, sy, 0, 0).multiply(self))

    def rotate(self, radians):
        c, s = math.cos(radians), math.sin(radians)
        self._set(Matrix(c, s, -s, c, 0, 0).multiply(self))

    def invert(self):
        det = self.xx * self.yy - self.yx * self.xy
        if det == 0:
            raise Error("invalid matrix (not invertible)")
        xx, yx, xy, yy = self.yy / det, -self.yx / det, -self.xy / det, self.xx / det
        self._set(Matrix(xx, yx, xy, yy, -(self.x0 * xx + self.y0 * xy), -(self.x0 * yx + self.y0 * yy)))

    def transform_point(self, x, y):
        return self.xx * x + self.xy * y + self.x0, self.yx * x + self.yy * y + self.y0

    def transform_distance(self, dx, dy):
        return self.xx * dx + self.xy * dy, self.yx * dx + self.yy * dy

    @classmethod
    def init_rotate(cls, radians):
        m = cls()
        m.rotate(radians)
        return m

    def _set(self, m):
        self.xx, self.yx, self.xy, self.yy, self.x0, self.y0 = tuple(m)

    def _scale_factor(self):
        """Uniform scale used for line widths and dashes."""
        return math.sqrt(abs(self.xx * self.yy - self.yx * self.xy)) or 1.0


# --- sources and options ----------------------------------------------------


class Pattern:
    pass


class SolidPattern(Pattern):
    def __init__(self, r, g, b, a=1.0):
        self.rgba = (r, g, b, a)

    def get_rgba(self):
        return self.rgba


class FontOptions:
    def __init__(self):
        self._v = {}

    def __getattr__(self, name):
        if name.startswith("set_"):
            return lambda value: self._v.__setitem__(name[4:], value)
        if name.startswith("get_"):
            return lambda: self._v.get(name[4:], 0)
        raise AttributeError(name)

    def copy(self):
        o = FontOptions()
        o._v = dict(self._v)
        return o


class ToyFontFace:
    def __init__(self, family="", slant=FONT_SLANT_NORMAL, weight=FONT_WEIGHT_NORMAL):
        self.family, self.slant, self.weight = family, slant, weight

    def get_family(self):
        return self.family

    def get_slant(self):
        return self.slant

    def get_weight(self):
        return self.weight


# --- surfaces ---------------------------------------------------------------


TAG_LINK = "Link"
TAG_DEST = "cairo.dest"


def _fmt(v):
    s = "%.3f" % v
    s = s.rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def _escape(text):
    return (str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;"))


class Surface:
    """Collects SVG elements; to_svg() returns the drawing so far."""

    def __init__(self, width=None, height=None):
        self._width, self._height = width, height
        self._elements = []
        self._open_groups = 0
        self._next_id = 0
        self._finished = False

    def _new_id(self):
        self._next_id += 1
        return "c%d_%d" % (id(self) % 100000, self._next_id)

    def get_width(self):
        return int(self._width or 0)

    def get_height(self):
        return int(self._height or 0)

    def flush(self):
        pass

    def mark_dirty(self):
        pass

    def show_page(self):
        pass

    def set_device_scale(self, sx, sy):
        pass

    def get_device_scale(self):
        return (1.0, 1.0)

    def set_fallback_resolution(self, x, y):
        pass

    def get_content(self):
        return CONTENT_COLOR_ALPHA

    def finish(self):
        self._finished = True

    def to_svg(self):
        """The drawing as a standalone <svg> element string."""
        w, h = self._width, self._height
        size = ""
        if w and h:
            # Full size where it fits; shrinks evenly (viewBox) to fit a
            # narrower page or window, rather than adding a scrollbar.
            # data-gramplet-drawing: the app adds zoom and pan to it
            # (app/src/pyodidePoc/drawingZoom.ts).
            size = (' width="%s" height="%s" viewBox="0 0 %s %s" style="max-width:100%%;height:auto"'
                    ' data-gramplet-drawing=""'
                    % (_fmt(w), _fmt(h), _fmt(w), _fmt(h)))
        return ('<svg xmlns="http://www.w3.org/2000/svg"%s>' % size
                + "".join(self._elements) + "</g>" * self._open_groups + "</svg>")

    def write_to_png(self, target):
        raise NotImplementedError("PNG output isn't available in the browser; use to_svg()")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.finish()


class ImageSurface(Surface):
    def __init__(self, format=FORMAT_ARGB32, width=0, height=0):
        super().__init__(width, height)
        self._format = format

    def get_format(self):
        return self._format

    def get_stride(self):
        return self.get_width() * 4

    @staticmethod
    def format_stride_for_width(format, width):
        return width * 4

    @classmethod
    def create_from_png(cls, fobj):
        raise NotImplementedError("PNG input isn't available in the browser")


class RecordingSurface(Surface):
    def __init__(self, content=CONTENT_COLOR_ALPHA, extents=None):
        if extents is not None:
            x, y, w, h = extents
            super().__init__(w, h)
        else:
            super().__init__(None, None)


class SVGSurface(Surface):
    """Writes the SVG to fobj (a filename or file object, or None) on finish()."""

    def __init__(self, fobj, width_in_points, height_in_points):
        super().__init__(width_in_points, height_in_points)
        self._fobj = fobj

    def restrict_to_version(self, version):
        pass

    def finish(self):
        if self._finished:
            return
        super().finish()
        if self._fobj is None:
            return
        svg = self.to_svg()
        if isinstance(self._fobj, str):
            with open(self._fobj, "w", encoding="utf-8") as f:
                f.write(svg)
        else:
            try:
                self._fobj.write(svg)
            except TypeError:
                self._fobj.write(svg.encode("utf-8"))


class PDFSurface(Surface):
    def __init__(self, *args, **kwargs):
        raise NotImplementedError("PDF output isn't available in the browser; use SVGSurface")


class PSSurface(PDFSurface):
    pass


# --- context ----------------------------------------------------------------


class _State:
    def __init__(self):
        self.source = (0.0, 0.0, 0.0, 1.0)
        self.line_width = 2.0
        self.dash = ()
        self.dash_offset = 0.0
        self.line_cap = LINE_CAP_BUTT
        self.line_join = LINE_JOIN_MITER
        self.miter_limit = 10.0
        self.fill_rule = FILL_RULE_WINDING
        self.matrix = Matrix()
        self.font_family = "sans-serif"
        self.font_slant = FONT_SLANT_NORMAL
        self.font_weight = FONT_WEIGHT_NORMAL
        self.font_size = 10.0
        self.font_options = FontOptions()
        self.operator = OPERATOR_OVER
        self.antialias = ANTIALIAS_DEFAULT
        self.tolerance = 0.1
        self.groups = 0  # clip groups opened while this state was current

    def copy(self):
        s = _State.__new__(_State)
        s.__dict__.update(self.__dict__)
        s.matrix = self.matrix.copy()
        s.font_options = self.font_options.copy()
        s.groups = 0
        return s


_CAPS = {LINE_CAP_BUTT: "butt", LINE_CAP_ROUND: "round", LINE_CAP_SQUARE: "square"}
_JOINS = {LINE_JOIN_MITER: "miter", LINE_JOIN_ROUND: "round", LINE_JOIN_BEVEL: "bevel"}


class Context:
    def __init__(self, target):
        if not isinstance(target, Surface):
            raise TypeError("Context() needs a cairo surface")
        self._surface = target
        self._s = _State()
        self._stack = []
        self._path = []  # (op, device coords...)
        self._current = None  # device coords
        self._subpath_start = None

    # state
    def get_target(self):
        return self._surface

    def save(self):
        self._stack.append(self._s)
        self._s = self._s.copy()

    def restore(self):
        if not self._stack:
            raise Error("invalid restore() without matching save()")
        self._close_groups()
        self._s = self._stack.pop()

    def _close_groups(self):
        for _ in range(self._s.groups):
            self._surface._elements.append("</g>")
            self._surface._open_groups -= 1
        self._s.groups = 0

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        pass

    # sources
    def set_source_rgb(self, r, g, b):
        self._s.source = (r, g, b, 1.0)

    def set_source_rgba(self, r, g, b, a=1.0):
        self._s.source = (r, g, b, a)

    def set_source(self, source):
        if not isinstance(source, SolidPattern):
            raise NotImplementedError("only solid colors are supported")
        self._s.source = source.get_rgba()

    def get_source(self):
        return SolidPattern(*self._s.source)

    def set_source_surface(self, surface, x=0.0, y=0.0):
        raise NotImplementedError("image sources aren't supported")

    # simple state setters/getters
    def set_line_width(self, w):
        self._s.line_width = w

    def get_line_width(self):
        return self._s.line_width

    def set_dash(self, dashes, offset=0):
        self._s.dash = tuple(dashes)
        self._s.dash_offset = offset

    def get_dash(self):
        return self._s.dash, self._s.dash_offset

    def get_dash_count(self):
        return len(self._s.dash)

    def set_line_cap(self, cap):
        self._s.line_cap = int(cap)

    def get_line_cap(self):
        return self._s.line_cap

    def set_line_join(self, join):
        self._s.line_join = int(join)

    def get_line_join(self):
        return self._s.line_join

    def set_miter_limit(self, limit):
        self._s.miter_limit = limit

    def get_miter_limit(self):
        return self._s.miter_limit

    def set_fill_rule(self, rule):
        self._s.fill_rule = int(rule)

    def get_fill_rule(self):
        return self._s.fill_rule

    def set_operator(self, op):
        self._s.operator = op

    def get_operator(self):
        return self._s.operator

    def set_antialias(self, a):
        self._s.antialias = a

    def get_antialias(self):
        return self._s.antialias

    def set_tolerance(self, t):
        self._s.tolerance = t

    def get_tolerance(self):
        return self._s.tolerance

    # transforms
    def translate(self, tx, ty):
        self._s.matrix.translate(tx, ty)

    def scale(self, sx, sy):
        self._s.matrix.scale(sx, sy)

    def rotate(self, angle):
        self._s.matrix.rotate(angle)

    def transform(self, matrix):
        self._s.matrix._set(matrix.multiply(self._s.matrix))

    def set_matrix(self, matrix):
        self._s.matrix = matrix.copy()

    def get_matrix(self):
        return self._s.matrix.copy()

    def identity_matrix(self):
        self._s.matrix = Matrix()

    def user_to_device(self, x, y):
        return self._s.matrix.transform_point(x, y)

    def user_to_device_distance(self, dx, dy):
        return self._s.matrix.transform_distance(dx, dy)

    def _inverse(self):
        m = self._s.matrix.copy()
        m.invert()
        return m

    def device_to_user(self, x, y):
        return self._inverse().transform_point(x, y)

    def device_to_user_distance(self, dx, dy):
        return self._inverse().transform_distance(dx, dy)

    # paths
    def new_path(self):
        self._path = []
        self._current = None
        self._subpath_start = None

    def new_sub_path(self):
        self._current = None

    def has_current_point(self):
        return self._current is not None

    def get_current_point(self):
        if self._current is None:
            return (0.0, 0.0)
        return self.device_to_user(*self._current)

    def move_to(self, x, y):
        p = self.user_to_device(x, y)
        self._path.append(("M", p))
        self._current = self._subpath_start = p

    def line_to(self, x, y):
        if self._current is None:
            return self.move_to(x, y)
        p = self.user_to_device(x, y)
        self._path.append(("L", p))
        self._current = p

    def curve_to(self, x1, y1, x2, y2, x3, y3):
        if self._current is None:
            self.move_to(x1, y1)
        p1, p2, p3 = (self.user_to_device(x1, y1), self.user_to_device(x2, y2),
                      self.user_to_device(x3, y3))
        self._path.append(("C", p1, p2, p3))
        self._current = p3

    def _rel(self, dx, dy):
        if self._current is None:
            raise Error("no current point")
        ux, uy = self.get_current_point()
        return ux + dx, uy + dy

    def rel_move_to(self, dx, dy):
        self.move_to(*self._rel(dx, dy))

    def rel_line_to(self, dx, dy):
        self.line_to(*self._rel(dx, dy))

    def rel_curve_to(self, dx1, dy1, dx2, dy2, dx3, dy3):
        ux, uy = self.get_current_point()
        self.curve_to(ux + dx1, uy + dy1, ux + dx2, uy + dy2, ux + dx3, uy + dy3)

    def close_path(self):
        if self._current is None:
            return
        self._path.append(("Z",))
        self._current = self._subpath_start

    def rectangle(self, x, y, w, h):
        self.move_to(x, y)
        self.line_to(x + w, y)
        self.line_to(x + w, y + h)
        self.line_to(x, y + h)
        self.close_path()

    def _arc(self, xc, yc, r, a1, a2):
        start = (xc + r * math.cos(a1), yc + r * math.sin(a1))
        if self._current is None:
            self.move_to(*start)
        else:
            self.line_to(*start)
        if r <= 0 or a1 == a2:
            return
        segments = max(1, int(math.ceil(abs(a2 - a1) / (math.pi / 2) - 1e-9)))
        step = (a2 - a1) / segments
        k = 4.0 / 3.0 * math.tan(step / 4)
        for i in range(segments):
            t1, t2 = a1 + i * step, a1 + (i + 1) * step
            c1, s1, c2, s2 = math.cos(t1), math.sin(t1), math.cos(t2), math.sin(t2)
            self.curve_to(xc + r * (c1 - k * s1), yc + r * (s1 + k * c1),
                          xc + r * (c2 + k * s2), yc + r * (s2 - k * c2),
                          xc + r * c2, yc + r * s2)

    def arc(self, xc, yc, radius, angle1, angle2):
        while angle2 < angle1:
            angle2 += 2 * math.pi
        self._arc(xc, yc, radius, angle1, angle2)

    def arc_negative(self, xc, yc, radius, angle1, angle2):
        while angle2 > angle1:
            angle2 -= 2 * math.pi
        self._arc(xc, yc, radius, angle1, angle2)

    def copy_path(self):
        return list(self._path)

    def _path_data(self):
        out = []
        for op, *pts in self._path:
            out.append(op + " ".join("%s,%s" % (_fmt(x), _fmt(y)) for x, y in pts))
        return "".join(out)

    # drawing
    def _color(self):
        r, g, b, a = self._s.source
        clamp = lambda v: max(0, min(255, int(round(v * 255))))
        return "rgb(%d,%d,%d)" % (clamp(r), clamp(g), clamp(b)), a

    def _emit(self, element):
        self._surface._elements.append(element)

    def tag_begin(self, tag_name, attributes=""):
        """Real cairo marks links this way for PDF output; here a link
        becomes an SVG <a>, so what's drawn until tag_end() can be clicked.
        Attributes as cairo writes them: uri='...'. An extra
        title='...' (ignored by real cairo) shows on hover."""
        if tag_name != TAG_LINK:
            return
        found = dict(re.findall(r"(\w+)='((?:[^'\\]|\\.)*)'", attributes or ""))
        uri = found.get("uri", "").replace("\\'", "'")
        self._emit('<a href="%s">' % _escape(uri))
        if found.get("title"):
            self._emit("<title>%s</title>" % _escape(found["title"].replace("\\'", "'")))

    def tag_end(self, tag_name):
        if tag_name == TAG_LINK:
            self._emit("</a>")

    def _fill(self):
        if not self._path:
            return
        color, alpha = self._color()
        rule = ' fill-rule="evenodd"' if self._s.fill_rule == FILL_RULE_EVEN_ODD else ""
        opacity = ' fill-opacity="%s"' % _fmt(alpha) if alpha < 1 else ""
        self._emit('<path d="%s" fill="%s"%s%s/>' % (self._path_data(), color, opacity, rule))

    def _stroke(self):
        if not self._path:
            return
        s = self._s
        color, alpha = self._color()
        k = s.matrix._scale_factor()
        attrs = ['d="%s"' % self._path_data(), 'fill="none"', 'stroke="%s"' % color,
                 'stroke-width="%s"' % _fmt(s.line_width * k)]
        if alpha < 1:
            attrs.append('stroke-opacity="%s"' % _fmt(alpha))
        if s.line_cap != LINE_CAP_BUTT:
            attrs.append('stroke-linecap="%s"' % _CAPS.get(s.line_cap, "butt"))
        if s.line_join != LINE_JOIN_MITER:
            attrs.append('stroke-linejoin="%s"' % _JOINS.get(s.line_join, "miter"))
        elif s.miter_limit != 4:
            attrs.append('stroke-miterlimit="%s"' % _fmt(s.miter_limit))
        if s.dash and any(d > 0 for d in s.dash):
            attrs.append('stroke-dasharray="%s"' % ",".join(_fmt(d * k) for d in s.dash))
            if s.dash_offset:
                attrs.append('stroke-dashoffset="%s"' % _fmt(s.dash_offset * k))
        self._emit("<path %s/>" % " ".join(attrs))

    def fill(self):
        self._fill()
        self.new_path()

    def fill_preserve(self):
        self._fill()

    def stroke(self):
        self._stroke()
        self.new_path()

    def stroke_preserve(self):
        self._stroke()

    def paint(self):
        self.paint_with_alpha(1.0)

    def paint_with_alpha(self, alpha):
        color, a = self._color()
        w, h = self._surface._width, self._surface._height
        if w and h:
            box = 'x="0" y="0" width="%s" height="%s"' % (_fmt(w), _fmt(h))
        else:
            box = 'x="-100000" y="-100000" width="200000" height="200000"'
        a *= alpha
        opacity = ' fill-opacity="%s"' % _fmt(a) if a < 1 else ""
        self._emit('<rect %s fill="%s"%s/>' % (box, color, opacity))

    def clip_preserve(self):
        cid = self._surface._new_id()
        rule = ' clip-rule="evenodd"' if self._s.fill_rule == FILL_RULE_EVEN_ODD else ""
        self._emit('<clipPath id="%s"><path d="%s"%s/></clipPath><g clip-path="url(#%s)">'
                   % (cid, self._path_data(), rule, cid))
        self._surface._open_groups += 1
        self._s.groups += 1

    def clip(self):
        self.clip_preserve()
        self.new_path()

    def reset_clip(self):
        raise NotImplementedError("reset_clip() isn't supported; use save()/restore() around clip()")

    def show_page(self):
        pass

    def copy_page(self):
        pass

    # toy text API
    def select_font_face(self, family, slant=FONT_SLANT_NORMAL, weight=FONT_WEIGHT_NORMAL):
        self._s.font_family, self._s.font_slant, self._s.font_weight = family, int(slant), int(weight)

    def set_font_face(self, face):
        if face is None:
            self.select_font_face("sans-serif")
        else:
            self.select_font_face(face.get_family(), face.get_slant(), face.get_weight())

    def get_font_face(self):
        return ToyFontFace(self._s.font_family, self._s.font_slant, self._s.font_weight)

    def set_font_size(self, size):
        self._s.font_size = size

    def set_font_matrix(self, matrix):
        self._s.font_size = math.sqrt(abs(matrix.xx * matrix.yy - matrix.yx * matrix.xy))

    def get_font_matrix(self):
        return Matrix(self._s.font_size, 0, 0, self._s.font_size, 0, 0)

    def set_font_options(self, options):
        self._s.font_options = options.copy()

    def get_font_options(self):
        return self._s.font_options.copy()

    def _font_css(self):
        s = self._s
        weight = "bold" if s.font_weight == FONT_WEIGHT_BOLD else "normal"
        style = {FONT_SLANT_ITALIC: "italic", FONT_SLANT_OBLIQUE: "oblique"}.get(s.font_slant, "normal")
        return s.font_family, weight, style

    def text_extents(self, text):
        family, weight, style = self._font_css()
        advance, left, right, ascent, descent, _fa, _fd = measure_text(
            str(text), family, self._s.font_size, weight, style)
        return TextExtents(-left, -ascent, left + right, ascent + descent, advance, 0.0)

    def font_extents(self):
        family, weight, style = self._font_css()
        *_ink, fa, fd = measure_text("M", family, self._s.font_size, weight, style)
        return FontExtents(fa, fd, fa + fd, self._s.font_size, 0.0)

    def show_text(self, text):
        text = str(text)
        family, weight, style = self._font_css()
        x, y = self.get_current_point()
        self.draw_text_run([(0.0, 0.0, text)], family, self._s.font_size, weight, style, x, y)
        width = measure_text(text, family, self._s.font_size, weight, style)[0]
        self.move_to(x + width, y)

    def text_path(self, text):
        raise NotImplementedError("text_path() isn't supported")

    def draw_text_run(self, lines, family, size, weight, style, x, y, underline=False):
        """Not pycairo API: draws (dx, baseline_dy, text) lines at user (x, y)
        with the current source and transform. Shared with the Pango stand-in."""
        m = self._s.matrix.copy()
        m.translate(x, y)
        color, alpha = self._color()
        attrs = ['transform="matrix(%s)"' % " ".join(_fmt(v) for v in m),
                 "font-family='%s'" % css_font_family(family).replace("'", ""),
                 'font-size="%s"' % _fmt(size), 'fill="%s"' % color, 'xml:space="preserve"']
        if weight != "normal":
            attrs.append('font-weight="%s"' % weight)
        if style != "normal":
            attrs.append('font-style="%s"' % style)
        if alpha < 1:
            attrs.append('fill-opacity="%s"' % _fmt(alpha))
        if underline:
            attrs.append('text-decoration="underline"')
        spans = "".join('<tspan x="%s" y="%s">%s</tspan>' % (_fmt(dx), _fmt(dy), _escape(t))
                        for dx, dy, t in lines if t)
        if spans:
            self._emit("<text %s>%s</text>" % (" ".join(attrs), spans))
