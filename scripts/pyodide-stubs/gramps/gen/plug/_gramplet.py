# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-3.0-or-later
"""Stand-in for Gramps' gramps/gen/plug/_gramplet.py in Gramps Connect's
browser build of Gramps (see scripts/build-gramps-wheel.py).

A desktop addon's text Gramplet subclasses Gramplet and writes into a GTK
text view (set_text, append_text, link, render_text). Here the same class
runs unchanged: Gramps Connect constructs it once per run, runs its
lifecycle the way Gramps desktop does (init, on_load, build_options,
db_changed, active_changed, post_init, then main() to the end), and shows
the text it wrote as the Gramplet's output.

What a run can't do, because each run starts fresh: react to later
signals (connect() is accepted and does nothing; the app re-runs the
Gramplet instead when the selection changes), keep running in the
background (main() runs to the end before anything is shown), or show
GTK widgets (get_container_widget(), options).

The worker (app/src/pyodidePoc/pyodideWorker.ts) supplies a host with
`db` (its synchronous `sync_db`) and `get_active(nav_type)`, and calls
_take_defined() and run() after the Gramplet's code has run.
"""

import html as _html
import re as _re
import types

# Gramplet subclasses defined since the last _take_defined().
_DEFINED = []

# Link types whose data is a record's handle, and the app's view for each.
_RECORD_LINKS = {
    "Person": "person",
    "Family": "family",
    "Event": "event",
    "Place": "place",
    "Source": "source",
    "Citation": "citation",
    "Repository": "repository",
    "Media": "media",
    "Note": "note",
}

_WIKI_URL = "https://gramps-project.org/wiki/index.php/"


class _Signals:
    """Accepts connect()/disconnect() and does nothing: a run never sees
    a later signal."""

    def connect(self, signal, method):
        return 0

    def disconnect(self, signal_id):
        pass


class _DbState(_Signals):
    def __init__(self, db):
        self.db = db

    def is_open(self):
        return True


class _UiState(_Signals):
    def __init__(self, host):
        self._host = host

    def get_active(self, nav_type, nav_group=0):
        return self._host.get_active(nav_type)

    def set_active(self, handle, nav_type, nav_group=0):
        pass

    def register(self, dbstate, nav_type, nav_group):
        pass

    def get_history(self, nav_type, nav_group=0):
        return _Signals()

    def push_message(self, dbstate, text):
        pass


class _Gui:
    """What Gramps desktop's GuiGramplet gives a Gramplet: its text view,
    recorded here as HTML."""

    def __init__(self, host):
        self.dbstate = _DbState(host.db)
        self.uistate = _UiState(host)
        self.data = []
        self.force_update = True
        self.title = ""
        self.navtypes = ["Person"]
        self.pui = None
        self.use_markup = False
        self.wrap = True
        self.tooltip = None
        self._html = []
        self._text = []

    # -- the text view --------------------------------------------------

    def _add(self, text, markup):
        self._text.append(text)
        self._html.append(markup)

    def append_text(self, text, scroll_to="end"):
        self._add(text, _html.escape(text))

    def insert_text(self, text):
        self.append_text(text)

    def set_text(self, text, scroll_to="start"):
        self.clear_text()
        self.append_text(text, scroll_to)

    def clear_text(self):
        self._text.clear()
        self._html.clear()

    def get_text(self):
        return "".join(self._text)

    def set_use_markup(self, value):
        self.use_markup = value

    def set_tooltip(self, tip):
        self.tooltip = tip

    def set_has_data(self, value):
        pass

    def link(self, text, link_type, data, size=None, tooltip=None):
        style = f' style="font-size:{float(size)}pt"' if size else ""
        title = f' title="{_html.escape(str(tooltip))}"' if tooltip else ""
        href = None
        external = False
        if link_type in _RECORD_LINKS and isinstance(data, str) and data:
            href = f"#/{_RECORD_LINKS[link_type]}/{data}"
        elif link_type == "URL" and data:
            href, external = str(data), True
        elif link_type == "WIKI" and data:
            href, external = _WIKI_URL + str(data), True
        if href is None:
            # Surname, Given, Filter, PersonList, Attribute: nothing here
            # to open, so plain text.
            self._add(text, f"<span{style}{title}>{_html.escape(text)}</span>")
            return
        target = ' target="_blank" rel="noopener noreferrer"' if external else ""
        self._add(text, f'<a href="{_html.escape(href)}"{target}{style}{title}>{_html.escape(text)}</a>')

    def render_text(self, text):
        """Gramps' small markup language: <b>, <i>, <u>, <tt> and
        <a href="...">, with a backslash escaping the next character."""
        plain, out = [], []
        for match in _MARKUP.finditer(text):
            escaped, tag, chars = match.groups()
            if escaped is not None:
                plain.append(escaped[1:])
                out.append(_html.escape(escaped[1:]))
            elif tag is not None:
                out.append(_markup_tag(tag))
            else:
                plain.append(chars)
                out.append(_html.escape(chars))
        self._add("".join(plain), "".join(out))

    def to_html(self):
        if not self._html:
            return ""
        title = f' title="{_html.escape(str(self.tooltip))}"' if self.tooltip else ""
        wrap = "pre-wrap" if self.wrap else "pre"
        return (
            f'<div class="gramps-gramplet-text"{title} style="white-space:{wrap}">'
            + "".join(self._html)
            + "</div>"
        )


_MARKUP = _re.compile(r"(\\.)|(</?[A-Za-z]+[^>]*>)|([^<\\]+|[<\\])", _re.S)
_TAG = _re.compile(r"<(/?)([A-Za-z]+)(.*)>", _re.S)
_HREF = _re.compile(r"""href\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))""", _re.I)
_SIMPLE_TAGS = {"B": "b", "I": "i", "U": "u", "TT": "tt"}


def _markup_tag(tag):
    closing, name, attrs = _TAG.match(tag).groups()
    name = name.upper()
    if name in _SIMPLE_TAGS:
        return f"<{closing}{_SIMPLE_TAGS[name]}>"
    if name == "A":
        if closing:
            return "</a>"
        found = _HREF.search(attrs)
        href = next((g for g in found.groups() if g is not None), "") if found else ""
        return f'<a href="{_html.escape(href)}" target="_blank" rel="noopener noreferrer">'
    # Not part of Gramps' markup: shown as written, like Gramps does.
    return _html.escape(tag)


class Gramplet:
    """Base class for a Gramps desktop text Gramplet; see this module's
    docstring."""

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        _DEFINED.append(cls)

    def __init__(self, gui, nav_group=0):
        self._signal = {}
        self.track = []
        self.active = True
        self.dirty = True
        self.has_data = True
        self._pause = False
        self._generator = None
        self._need_to_update = False
        self.option_dict = {}
        self.option_order = []
        self.gui = gui
        gui.pui = self
        self.nav_group = nav_group
        self.dbstate = gui.dbstate
        self.uistate = gui.uistate
        self.init()
        self.on_load()
        self.build_options()
        self._db_changed(self.dbstate.db)
        active_person = self.get_active("Person")
        if active_person:
            self._active_changed(active_person)
        self.post_init()

    # -- hooks for the Gramplet to override -------------------------------

    def init(self):
        pass

    def post_init(self):
        pass

    def build_options(self):
        pass

    def main(self):
        yield False

    def on_load(self):
        pass

    def on_save(self):
        pass

    def active_changed(self, handle):
        pass

    def db_changed(self):
        pass

    def save_options(self):
        pass

    def hidden_widgets(self):
        return []

    def set_orientation(self, orientation):
        pass

    # -- the active record ------------------------------------------------

    def get_active(self, nav_type):
        return self.uistate.get_active(nav_type, self.nav_group)

    def get_active_object(self, nav_type):
        handle = self.get_active(nav_type)
        if handle:
            return getattr(self.dbstate.db, f"get_{nav_type.lower()}_from_handle")(handle)
        return None

    def set_active(self, nav_type, handle):
        self.uistate.set_active(handle, nav_type, self.nav_group)

    def _active_changed(self, handle):
        self.active_changed(handle)

    def _db_changed(self, db):
        self.dbstate.db = db
        self.db_changed()
        self.update()

    # -- the text view ----------------------------------------------------

    def link(self, text, link_type, data, size=None, tooltip=None):
        self.gui.link(text, link_type, data, size, tooltip)

    def set_tooltip(self, tip):
        self.gui.set_tooltip(tip)

    def get_text(self):
        return self.gui.get_text()

    def insert_text(self, text):
        self.gui.insert_text(text)

    def render_text(self, text):
        self.gui.render_text(text)

    def clear_text(self):
        self.gui.clear_text()

    def set_text(self, text, scroll_to="start"):
        self.gui.set_text(text, scroll_to)

    def append_text(self, text, scroll_to="end"):
        self.gui.append_text(text, scroll_to)

    def set_use_markup(self, value):
        self.gui.set_use_markup(value)

    def set_wrap(self, value):
        if value not in (True, 1, False, 0, None, "char", "word char"):
            raise ValueError(f"Unknown wrap mode: '{value}': use 0,1,'char' or 'word char')")
        self.gui.wrap = value not in (False, 0, None)

    def no_wrap(self):
        self.set_wrap(False)

    def load_data_to_text(self, pos=0):
        if len(self.gui.data) >= pos + 1:
            self.set_text(self.gui.data[pos].replace("\\n", chr(10)), "end")

    def save_text_to_data(self):
        self.gui.data.append(self.get_text().replace(chr(10), "\\n"))

    # -- running main() ---------------------------------------------------

    def update(self, *_):
        """Asks for main() to run; it runs once construction is done."""
        self._need_to_update = True

    def update_all(self, *_):
        self._generator = self.main()
        if isinstance(self._generator, types.GeneratorType):
            for _ in self._generator:
                pass

    def pause(self, *_):
        self._pause = True

    def resume(self, *_):
        self._pause = False

    def interrupt(self, *_):
        self._pause = True

    def _run_main(self):
        # Like desktop's _updater(): main() runs until it yields a false
        # value or ends. An update() asked for while it ran starts it again
        # (a few times at most, so a Gramplet can't loop forever).
        for _ in range(3):
            if not self._need_to_update:
                return
            self._need_to_update = False
            self._pause = False
            self._generator = self.main()
            if not isinstance(self._generator, types.GeneratorType):
                continue
            for retval in self._generator:
                if not retval or self._pause:
                    break
            self._generator.close()

    # -- options and signals ----------------------------------------------

    def get_option_widget(self, label):
        return self.option_dict[label][0]

    def get_option(self, label):
        return self.option_dict[label][1]

    def add_option(self, option):
        # No options panel yet: the option keeps its default value.
        self.option_dict[option.get_label()] = [None, option]
        self.option_order.append(option.get_label())

    def save_update_options(self, obj):
        self.save_options()
        self.update()

    def connect_signal(self, nav_type, method):
        pass

    def connect(self, signal_obj, signal, method):
        signal_id = signal_obj.connect(signal, method)
        self._signal.setdefault(signal, []).append((signal_id, signal_obj))

    def disconnect(self, signal):
        if signal not in self._signal:
            raise AttributeError(f"unknown signal: '{signal}'")
        for signal_id, signal_obj in self._signal[signal]:
            signal_obj.disconnect(signal_id)
        self._signal[signal] = []

    def disconnect_all(self):
        for signal in self._signal:
            self.disconnect(signal)

    def set_has_data(self, value):
        self.has_data = value

    def update_has_data(self):
        self.set_has_data(True)


def _take_defined(module_name):
    """The Gramplet classes defined in `module_name` since the last call,
    leaving out any that another of them subclasses (a shared base)."""
    defined = [cls for cls in _DEFINED if cls.__module__ == module_name]
    _DEFINED.clear()
    return [cls for cls in defined if not any(o is not cls and issubclass(o, cls) for o in defined)]


def run(cls, host):
    """Runs one Gramplet class as Gramps desktop would show it, and
    returns the HTML of the text it wrote ("" if none)."""
    gui = _Gui(host)
    gui.title = getattr(cls, "__name__", "")
    gramplet = cls(gui)
    gramplet._run_main()
    return gui.to_html()
