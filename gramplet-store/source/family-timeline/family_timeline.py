# Family Timeline: one family's lives on a shared time line.
#
# Copyright (C) 2026 Doug Blank
# SPDX-License-Identifier: GPL-2.0-or-later
#
# After the nuclear family timeline by José Luís Borges
# (revealinginformation.blogspot.com/p/nuclear-familys-timeline.html):
# each person is a bar from birth to death, the parents above their
# children, with the family's homes, the marriage, everyone's age at each
# family event, and each child's own partners and children.
#
# This module is plain Gramps + Cairo + Pango: collect() reads a family
# from any Gramps database, and Timeline draws it on any Cairo context,
# so the same code runs in Gramps desktop and in Gramps Connect.

import math
from datetime import date as _date

from gramps.gen.config import config
from gramps.gen.lib import ChildRefType, Date, EventType, Person
from gramps.gen.utils.db import get_birth_or_fallback, get_death_or_fallback
from gramps.gen.display.name import displayer as name_displayer

try:
    from gramps.gen.display.place import displayer as place_displayer
except Exception:  # pragma: no cover - only without Gramps' place display
    place_displayer = None

# -- data --------------------------------------------------------------


class When:
    """A point in time as a decimal year, with how it is written."""

    def __init__(self, year, label, approx=False):
        self.year = year
        self.label = label
        self.approx = approx

    def __repr__(self):
        return f"When({self.year:.2f}, {self.label!r})"


def when(date_obj):
    """A Gramps Date as a When, or None when it has no year."""
    if date_obj is None or date_obj.is_empty() or not date_obj.get_year():
        return None
    d = date_obj
    if d.get_calendar() != Date.CAL_GREGORIAN:
        d = d.to_calendar("gregorian")
    year, month, day = d.get_year(), d.get_month(), d.get_day()
    approx = (d.get_modifier() != Date.MOD_NONE
              or d.get_quality() != Date.QUAL_NONE)
    if d.is_compound():
        # A span or range: its middle, written as its first year.
        stop = d.get_stop_date()
        if stop and stop[2]:
            end = stop[2] + (max(stop[1], 1) - 1) / 12
            start = year + (max(month, 1) - 1) / 12
            return When((start + end) / 2, f"{year}–{stop[2]}", True)
    value = year + (max(month, 1) - 1) / 12 + (max(day, 1) - 1) / 365
    if not month:
        value += 0.5  # a bare year: its middle
    label = ("~" if approx else "") + str(year)
    return When(value, label, approx)


def _today():
    t = _date.today()
    return When(t.year + (t.month - 1) / 12 + (t.day - 1) / 365, str(t.year))


def _place_full(db, handle, date_obj=None):
    """The place as the tree's place format writes it, as of the date."""
    if not handle:
        return ""
    place = db.get_place_from_handle(handle)
    if not place:
        return ""
    if place_displayer is not None:
        try:
            return place_displayer.display(db, place, date_obj)
        except Exception:
            pass
    return place.get_name().get_value()


def _first_name(person):
    name = person.get_primary_name()
    return (name.get_call_name() or name.get_first_name().split(" ")[0]
            or name_displayer.display(person))


def _event_text(db, event):
    """What a residence says: its description, else its place."""
    text = event.get_description().strip()
    place = _place_full(db, event.get_place_handle(), event.get_date_object())
    if text and place and place not in text:
        return f"{text}, {place}"
    return text or place


def _address_text(addr):
    parts = [addr.get_street(), addr.get_locality(), addr.get_city(),
             addr.get_state(), addr.get_country()]
    return ", ".join(p.strip() for p in parts if p and p.strip())


def _residences(db, person):
    """(When or None, text) for each home recorded for a person: their
    Residence events and their addresses."""
    homes = []
    for ref in person.get_event_ref_list():
        event = db.get_event_from_handle(ref.ref)
        if event and event.get_type() == EventType.RESIDENCE:
            text = _event_text(db, event)
            if text:
                homes.append((when(event.get_date_object()), text, event.handle))
    for addr in person.get_address_list():
        text = _address_text(addr)
        if text:
            homes.append((when(addr.get_date_object()), text, None))
    return homes


def _sort_key(item):
    w = item[0]
    return w.year if w else -math.inf


def _person(db, person, role, today):
    birth = get_birth_or_fallback(db, person)
    death = get_death_or_fallback(db, person)
    start = when(birth.get_date_object()) if birth else None
    end = when(death.get_date_object()) if death else None
    # Every dated event of theirs, for a life whose ends aren't known.
    dated = []
    for ref in person.get_event_ref_list():
        event = db.get_event_from_handle(ref.ref)
        w = when(event.get_date_object()) if event else None
        if w:
            dated.append(w)
    return {
        "handle": person.handle,
        "name": name_displayer.display(person),
        "short": _first_name(person),
        "sex": {Person.MALE: "M", Person.FEMALE: "F"}.get(person.get_gender(), "U"),
        "role": role,
        "start": start,
        "end": end,
        # The tree's place format, like the homes and the marriage: a place's
        # own name alone can be just a house number (#229).
        "birth_place": (_place_full(db, birth.get_place_handle(), birth.get_date_object())
                        if birth else ""),
        "death_place": (_place_full(db, death.get_place_handle(), death.get_date_object())
                        if death else ""),
        "dated": dated,
        "homes": [],
        "unions": [],
    }


def _fill_ends(p, today):
    """Gives a life with an unknown end (or start) the span it can be
    drawn with, and says how each end is drawn."""
    p["open_start"] = p["start"] is None
    p["open_end"] = p["end"] is None
    p["tail"] = 0
    # What else dates their life: their marriages and their children.
    for u in p["unions"]:
        if u["when"]:
            p["dated"].append(u["when"])
        if u["ended"]:
            p["dated"].append(u["ended"])
        p["dated"].extend(k["when"] for k in u["children"])
    if p["start"] is None:
        first = min((w.year for w in p["dated"]), default=None)
        p["start"] = When(first, "?", True) if first is not None else None
    if p["end"] is None and p["start"] is not None:
        # No death recorded and younger than Preferences' living age
        # limit: to today. Otherwise to the last thing recorded about
        # them, if anything.
        last = max((w.year for w in p["dated"]), default=p["start"].year)
        if today.year - p["start"].year < config.get("behavior.max-age-prob-alive"):
            p["end"] = When(today.year, "", False)
            p["living"] = True
        else:
            # Alive at least until the last thing known of them; the bar
            # trails off after that.
            p["end"] = When(max(last, p["start"].year + 1), "?", True)
            p["tail"] = 10


def family_choices(db, person):
    """The families a person can be drawn in: their own (as a partner),
    then the one they were born into. (label, family handle) pairs."""
    choices = []
    for fh in person.get_family_handle_list():
        family = db.get_family_from_handle(fh)
        if family:
            choices.append((family_title(db, family), fh))
    for fh in person.get_parent_family_handle_list():
        family = db.get_family_from_handle(fh)
        if family:
            choices.append((family_title(db, family) + " (parents)", fh))
    return choices


def family_title(db, family):
    names = []
    for h in (family.get_father_handle(), family.get_mother_handle()):
        p = db.get_person_from_handle(h) if h else None
        if p:
            names.append(name_displayer.display(p))
    return " and ".join(names) or family.get_gramps_id()


def _family_marriage(db, family):
    """(When, place, event) of a family's marriage, else of the first
    event that shows the couple together."""
    fallback = None
    for ref in family.get_event_ref_list():
        event = db.get_event_from_handle(ref.ref)
        if not event:
            continue
        if event.get_type() == EventType.MARRIAGE:
            return when(event.get_date_object()), event
        if fallback is None and event.get_type() in (
                EventType.ENGAGEMENT, EventType.MARR_BANNS,
                EventType.MARR_LIC, EventType.MARR_CONTR):
            fallback = event
    if fallback is not None:
        return when(fallback.get_date_object()), fallback
    return None, None


def _age(born, at):
    """Whole years from one When to another, or None if either is unknown."""
    if born is None or at is None:
        return None
    return int(math.floor(at.year - born.year + 1e-6))


def _family_end(db, family):
    """(When, word) of a family's divorce or annulment, else (None, None)."""
    for ref in family.get_event_ref_list():
        event = db.get_event_from_handle(ref.ref)
        if not event:
            continue
        kind = event.get_type()
        if kind in (EventType.DIVORCE, EventType.ANNULMENT):
            w = when(event.get_date_object())
            if w:
                return w, "div." if kind == EventType.DIVORCE else "annulled"
    return None, None


def _child_fit(union, kref, kid_when, began):
    """How well a child belongs in this union of the person's, when they are
    listed in more than one: a birth child of both partners first, then the
    union that had begun by their birth, the latest such."""
    rels = (kref.get_father_relation(), kref.get_mother_relation())
    births = sum(1 for (h, rel) in zip((union.get_father_handle(), union.get_mother_handle()), rels)
                 if h and rel == ChildRefType.BIRTH)
    began_by_birth = began is not None and kid_when is not None and began.year <= kid_when.year
    return (births, began_by_birth, began.year if began_by_birth else -math.inf)


def _unions(db, person):
    """A person's own families: when each began and ended, the partner
    (with their birth and death), and the children born in it. A child
    listed in several of them (say, in a second family with a step-parent)
    is shown in only one."""
    unions = []
    best = {}  # child handle -> (fit, index of the union holding them)
    for fh in person.get_family_handle_list():
        union = db.get_family_from_handle(fh)
        if not union:
            continue
        partner_handle = (union.get_mother_handle()
                          if union.get_father_handle() == person.handle
                          else union.get_father_handle())
        partner = db.get_person_from_handle(partner_handle) if partner_handle else None
        uw, _event = _family_marriage(db, union)
        kids = []
        for kref in union.get_child_ref_list():
            kid = db.get_person_from_handle(kref.ref)
            if not kid:
                continue
            kb = get_birth_or_fallback(db, kid)
            kw = when(kb.get_date_object()) if kb else None
            if not kw:
                continue
            fit = _child_fit(union, kref, kw, uw)
            if kid.handle in best and best[kid.handle][0] >= fit:
                continue
            best[kid.handle] = (fit, len(unions))
            # Recorded as this person's stepchild: drawn dashed.
            own_rel = (kref.get_father_relation() if union.get_father_handle() == person.handle
                       else kref.get_mother_relation())
            kids.append({"when": kw, "name": _first_name(kid), "handle": kid.handle,
                         "step": own_rel == ChildRefType.STEPCHILD})
        kids.sort(key=lambda k: k["when"].year)
        ended, end_word = _family_end(db, union)
        partner_birth = partner_death = None
        if partner:
            pb = get_birth_or_fallback(db, partner)
            pd = get_death_or_fallback(db, partner)
            partner_birth = when(pb.get_date_object()) if pb else None
            partner_death = when(pd.get_date_object()) if pd else None
        unions.append({
            "when": uw,
            "partner": _first_name(partner) if partner else "",
            "partner_handle": partner.handle if partner else None,
            "partner_birth": partner_birth,
            "partner_death": partner_death,
            "ended": ended,
            "end_word": end_word,
            "children": kids,
        })
    # Each child stays only in the union that fits them best.
    for i, u in enumerate(unions):
        u["children"] = [k for k in u["children"] if best[k["handle"]][1] == i]
        # No marriage date: the union is drawn from its first child.
        u["drawn_at"] = u["when"] or (u["children"][0]["when"] if u["children"] else None)
    return unions


def collect(db, family_handle, today=None):
    """Everything the timeline shows of one family, read from db."""
    today = today or _today()
    family = db.get_family_from_handle(family_handle)
    parents = []
    for h in (family.get_father_handle(), family.get_mother_handle()):
        p = db.get_person_from_handle(h) if h else None
        if p:
            parents.append((p, _person(db, p, "parent", today)))

    married, marriage_event = _family_marriage(db, family)
    marriage = None
    if married:
        place = _place_full(db, marriage_event.get_place_handle(),
                            marriage_event.get_date_object())
        d = marriage_event.get_date_object()
        label = d.get_year() and _date_text(d) or married.label
        marriage = {"when": married, "text": label + (f" – {place}" if place else ""),
                    "event": marriage_event.handle}

    # The family's homes: its own Residence events, and Residence events
    # both partners share.
    moves, seen = [], set()
    for ref in family.get_event_ref_list():
        event = db.get_event_from_handle(ref.ref)
        if event and event.get_type() == EventType.RESIDENCE:
            w = when(event.get_date_object())
            if w:
                moves.append({"when": w, "text": _event_text(db, event), "event": event.handle})
                seen.add(event.handle)
    if len(parents) == 2:
        mine = {ref.ref for ref in parents[0][0].get_event_ref_list()}
        for ref in parents[1][0].get_event_ref_list():
            if ref.ref in mine and ref.ref not in seen:
                event = db.get_event_from_handle(ref.ref)
                w = when(event.get_date_object()) if event else None
                if w and event.get_type() == EventType.RESIDENCE:
                    moves.append({"when": w, "text": _event_text(db, event), "event": event.handle})
                    seen.add(event.handle)
    moves.sort(key=lambda m: m["when"].year)

    # Each parent's own homes before the marriage (or undated) go inside
    # their bar.
    for person, p in parents:
        for w, text, handle in sorted(_residences(db, person), key=_sort_key):
            if handle in seen:
                continue
            if w is None or married is None or w.year < married.year:
                p["homes"].append((w, text))

    children = []
    for ref in family.get_child_ref_list():
        child = db.get_person_from_handle(ref.ref)
        if not child:
            continue
        c = _person(db, child, "child", today)
        c["unions"] = _unions(db, child)
        children.append(c)

    people = [p for _person_obj, p in parents] + children
    for p in people:
        _fill_ends(p, today)
    # Someone with no date at all has no place on a time line: they are
    # named under the title instead.
    undated = [p["name"] for p in people if p["start"] is None]
    children = [c for c in children if c["start"] is not None]
    children.sort(key=lambda c: c["start"].year)
    parents = [p for _x, p in parents if p["start"] is not None]
    return {
        "undated": undated,
        "title": "Timeline for " + family_title(db, family),
        "subject": family_title(db, family),
        "today": today,
        "parents": parents,
        "children": children,
        "marriage": marriage,
        "moves": moves,
    }


def collect_people(db, handles, today=None):
    """The timeline of chosen people, related or not: a bar each, with
    their own partners and children inside, and everyone's age at each
    other's births and deaths."""
    today = today or _today()
    people = []
    for handle in handles:
        person = db.get_person_from_handle(handle)
        if person:
            p = _person(db, person, "person", today)
            p["unions"] = _unions(db, person)
            people.append(p)
    for p in people:
        _fill_ends(p, today)
    dated = sorted((p for p in people if p["start"] is not None), key=lambda p: p["start"].year)
    return {
        "undated": [p["name"] for p in people if p["start"] is None],
        "title": f"Timeline for {len(people)} people",
        "subject": f"{len(people)} people",
        "today": today,
        "parents": [],
        "children": dated,
        "marriage": None,
        "moves": [],
    }


def _date_text(d):
    try:
        from gramps.gen.datehandler import get_date
        return get_date(d)
    except Exception:
        return str(d.get_year())


# -- drawing -----------------------------------------------------------

FILL = {"M": (0.737, 0.867, 0.902), "F": (0.976, 0.616, 0.718), "U": (0.86, 0.86, 0.86)}
INK = (0.0, 0.0, 0.0)
BLUE = (0.106, 0.369, 0.627)
RED = (0.69, 0.33, 0.33)
GRID = (0.85, 0.85, 0.85)
DIM = (0.35, 0.35, 0.35)

FONT = "Sans"


class Region:
    """A clickable part of the drawing and the record it stands for."""

    def __init__(self, handle, x, y, width, height, title=""):
        self.handle = handle
        self.x, self.y, self.width, self.height = x, y, width, height
        self.title = title


class Timeline:
    """Lays out collect() or collect_people() scenes for a given width,
    one under another on one year scale, so the same year is at the same
    place in each; height is known after layout(), then paint() draws it.
    title, if given, heads them all (several scenes); otherwise the one
    scene's own title does."""

    PARENT_H = 70
    CHILD_H = 54
    MARGIN = 16

    def __init__(self, scenes, width, pango, pangocairo, title=None):
        if isinstance(scenes, dict):
            scenes = [scenes]
        self.scenes = scenes
        self.title = title
        self.sections = []
        self.width = width
        self.Pango, self.PangoCairo = pango, pangocairo
        self.height = 0
        self.regions = []
        self._cr = None

    # text helpers

    def _layout(self, cr, text, size=10, bold=False, italic=False):
        layout = self.PangoCairo.create_layout(cr)
        desc = self.Pango.FontDescription.from_string(
            f"{FONT}{' Bold' if bold else ''}{' Italic' if italic else ''} {size}")
        layout.set_font_description(desc)
        layout.set_text(text, -1)
        return layout

    def text_size(self, text, size=10, bold=False, italic=False):
        if not text:
            return 0, 0
        return self._layout(self._cr, text, size, bold, italic).get_pixel_size()

    def text(self, cr, x, y, text, size=10, bold=False, italic=False,
             color=INK, align="left", max_width=None):
        """Draws text with its top at y; align says where x is."""
        if not text:
            return 0, 0
        layout = self._layout(cr, text, size, bold, italic)
        if max_width is not None:
            layout.set_width(int(max(max_width, 1) * self.Pango.SCALE))
            layout.set_ellipsize(self.Pango.EllipsizeMode.END)
        w, h = layout.get_pixel_size()
        if align == "right":
            x -= w
        elif align == "center":
            x -= w / 2
        cr.set_source_rgb(*color)
        cr.move_to(x, y)
        self.PangoCairo.show_layout(cr, layout)
        return w, h

    # layout

    def x(self, year):
        return self.a + self.b * year

    def layout(self, cr):
        """Works out the year scale and where every row goes."""
        self._cr = cr
        everyone = [p for sc in self.scenes for p in sc["parents"] + sc["children"]]
        if everyone:
            self._scale(everyone, [m for sc in self.scenes for m in sc["moves"]])
        several = len(self.scenes) > 1

        y = self.MARGIN
        self.title_y = y
        y += self.text_size(self._title(), 14)[1] + 2
        self.subtitle_y = y
        y += self.text_size("as of", 9, italic=True)[1] + 4
        self.top_of_bars = None
        for scene in self.scenes:
            sec = {"scene": scene, "title_y": None}
            if several:
                y += 18
                sec["title_y"] = y
                y += self.text_size(scene["subject"], 12, bold=True)[1] + 2
            sec["undated_y"] = y
            if scene["undated"]:
                y += self.text_size(self._undated_text(scene), 9)[1] + 4
            y += 10
            # The family's homes, one line each, stepping down like stairs.
            sec["move_rows"] = []
            for m in scene["moves"]:
                sec["move_rows"].append(y)
                y += self.text_size(m["text"])[1] + 6
            if scene["moves"]:
                y += 14
            sec["top"] = y
            if self.top_of_bars is None:
                self.top_of_bars = y
            rows = sec["rows"] = []
            for i, p in enumerate(scene["parents"]):
                h = self.PARENT_H + max(0, len(p["homes"]) - 2) * 16
                rows.append((p, y, h))
                y += h
                if i == 0 and len(scene["parents"]) == 2:
                    y += 80  # ages, the marriage label, and room around it
                else:
                    y += 46
            for c in scene["children"]:
                kid_rows = self._kid_rows(c)
                partner_rows = max((r[5] + 1 for r in self._place_partners(c)), default=1)
                # The grandchildren's names from the top, partners' names
                # (marriages, divorces, deaths) at the bottom.
                h = max(self.CHILD_H, 4 + 15 * kid_rows + 18 * partner_rows)
                rows.append((c, y, h))
                y += h + 46
            sec["bottom"] = y - 16
            self.sections.append(sec)
        self.axis_y = y
        y += self.text_size("1900", 9)[1] + self.MARGIN
        self.height = int(math.ceil(y))
        return self

    def _title(self):
        return self.title or (self.scenes[0]["title"] if self.scenes else "")

    def _scale(self, people, moves):
        """The widest year scale that fits every bar with its birth label
        on its left and its death label on its right."""
        left, right = [], []
        for p in people:
            lw = max(self.text_size(p["start"].label)[0], self.text_size(p["birth_place"])[0])
            rw = max(self.text_size(p["end"].label)[0], self.text_size(p["death_place"])[0])
            left.append((p["start"].year, lw + 8 if lw else 0))
            right.append((p["end"].year + p["tail"], rw + 8 if rw else 0))
        for m in moves:
            left.append((m["when"].year, 0))
            right.append((m["when"].year, 0))
        lo = min(y for y, _w in left)
        hi = max(y for y, _w in right)
        # The widest scale (pixels per year) for which some offset fits.
        span = max(hi - lo, 1)
        b_lo, b_hi = 0.0, (self.width - 2 * self.MARGIN) / span
        for _ in range(40):
            b = (b_lo + b_hi) / 2
            need = max(self.MARGIN + w - b * y for y, w in left)
            room = min(self.width - self.MARGIN - w - b * y for y, w in right)
            if need <= room:
                b_lo = b
            else:
                b_hi = b
        self.b = b_lo
        self.a = max(self.MARGIN + w - self.b * y for y, w in left)

    def _kid_rows(self, child):
        """How many rows the names inside a child's bar need."""
        rows = 0
        for row in self._place_kids(child):
            rows = max(rows, row[3] + 1)
        return rows

    def _union_marks(self, child):
        """(year, kind, text, partner handle) for each marriage, divorce
        and partner's death inside a child's bar, the partner's age at it
        in parentheses. Divorces and deaths only within the child's life."""
        marks = []
        for u in child["unions"]:
            name = u["partner"]

            def label(prefix, at):
                age = _age(u["partner_birth"], at)
                text = " ".join(t for t in (prefix, name) if t)
                return f"{text} ({age})" if age is not None and name else text

            if u["drawn_at"]:
                text = label("", u["when"]) if u["when"] else name
                if text:
                    marks.append((u["drawn_at"].year, "union", text, u["partner_handle"]))
            if u["ended"] and self._alive(child, u["ended"].year):
                marks.append((u["ended"].year, "divorce", label(u["end_word"], u["ended"]),
                              u["partner_handle"]))
            d = u["partner_death"]
            if name and d and self._alive(child, d.year):
                marks.append((d.year, "death", label("†", d), u["partner_handle"]))
        marks.sort(key=lambda m: m[0])
        return marks

    def _place_partners(self, child):
        """(line x, kind, label x, text, handle, row) for each of
        _union_marks(), rows counted up from the bar's bottom: left of its
        line unless that would leave the bar, in the first row where it
        doesn't run into another."""
        x0 = self.x(child["start"].year)
        placed, taken = [], []  # taken[row]: (left, right) of labels there
        for year, kind, text, handle in self._union_marks(child):
            lx = self.x(year)
            w = self.text_size(text, 9)[0]
            tx = lx - 4 - w if lx - 4 - w >= x0 + 2 else lx + 4
            row = 0
            while row < len(taken) and any(tx < r + 4 and l < tx + w + 4 for l, r in taken[row]):
                row += 1
            if row == len(taken):
                taken.append([])
            taken[row].append((tx, tx + w))
            placed.append((lx, kind, tx, text, handle, row))
        return placed

    def _undated_text(self, scene):
        return "No dates recorded for " + ", ".join(scene["undated"])

    def _place_kids(self, child):
        """(x, name, handle, row, step) for each grandchild, each name in
        the first row where it doesn't run into the one before it; step
        says they are recorded as this person's stepchild."""
        placed = []
        ends = []  # right end of the last name in each row
        for union in child["unions"]:
            for k in union["children"]:
                x = self.x(k["when"].year)
                w = self.text_size(k["name"], 8)[0] + 6
                row = 0
                while row < len(ends) and ends[row] > x:
                    row += 1
                if row == len(ends):
                    ends.append(0)
                ends[row] = x + w
                placed.append((x, k["name"], k["handle"], row, k.get("step", False)))
        return placed

    # painting

    def paint(self, cr):
        self._cr = cr
        cr.set_source_rgb(1, 1, 1)
        cr.paint()
        self.text(cr, self.width / 2, self.title_y, self._title(), 14, align="center",
                  max_width=self.width - 2 * self.MARGIN)
        self.text(cr, self.width / 2, self.subtitle_y, f"as of {_date.today():%d %B %Y}".lstrip("0"),
                  9, italic=True, color=DIM, align="center")
        drawn = [sec for sec in self.sections if sec["rows"]]
        if drawn:
            self._grid(cr)
        for sec in self.sections:
            # The drawing code below reads the section it is drawing from
            # these.
            self.scene, self.rows, self.move_rows = sec["scene"], sec["rows"], sec["move_rows"]
            if sec["title_y"] is not None:
                self.text(cr, self.MARGIN, sec["title_y"], self.scene["subject"], 12, bold=True,
                          max_width=self.width - 2 * self.MARGIN)
            if self.scene["undated"]:
                self.text(cr, self.width / 2, sec["undated_y"], self._undated_text(self.scene), 9,
                          color=DIM, align="center", max_width=self.width - 2 * self.MARGIN)
            if not self.rows:
                continue
            self._family_lines(cr)
            for p, y, h in self.rows:
                self._bar(cr, p, y, h)
            self._marriage(cr)
            self._ages(cr)
        return self

    def _grid(self, cr):
        lo = (self.MARGIN - self.a) / self.b
        hi = (self.width - self.MARGIN - self.a) / self.b
        step = next(st for st in (1, 2, 5, 10, 20, 25, 50, 100, 200, 500)
                    if (hi - lo) / st <= 14)
        year = math.ceil(lo / step) * step
        cr.save()
        cr.set_line_width(1)
        cr.set_dash([2, 3])
        while year <= hi:
            x = self.x(year)
            cr.set_source_rgb(*GRID)
            for sec in self.sections:
                if sec["rows"]:
                    cr.move_to(x, sec["top"] - 10)
                    cr.line_to(x, sec["bottom"])
            cr.move_to(x, self.sections[-1]["bottom"])
            cr.line_to(x, self.axis_y - 4)
            cr.stroke()
            self.text(cr, x, self.axis_y, str(year), 9, color=DIM, align="center")
            year += step
        cr.restore()

    def _events(self):
        """The family's events everyone's age is shown at: (year, colour,
        dashed, reaches the top labels)."""
        s = self.scene
        marks = []
        for c in s["children"]:
            if not c["open_start"]:
                marks.append((c["start"].year, RED, True, False))
        for p in s["parents"] + s["children"]:
            if not p["open_end"]:
                marks.append((p["end"].year, RED, True, False))
        for m in s["moves"]:
            marks.append((m["when"].year, BLUE, True, True))
        return marks

    def _alive(self, p, year):
        return p["start"].year - 1e-6 <= year <= p["end"].year + 1e-6

    def _family_lines(self, cr):
        """The dashed lines through everyone's bar at each family event,
        drawn first so the bars cover them."""
        cr.save()
        cr.set_line_width(1.2)
        for i, (year, color, dashed, to_top) in enumerate(self._events()):
            rows = [(y, h) for p, y, h in self.rows if self._alive(p, year)]
            if not rows:
                continue
            top = rows[0][0]
            if to_top:
                top = self.move_rows[[m["when"].year for m in self.scene["moves"]].index(year)] + 18
            bottom = rows[-1][0] + rows[-1][1]
            cr.set_source_rgb(*color)
            cr.set_dash([5, 4] if dashed else [])
            cr.move_to(self.x(year), top)
            cr.line_to(self.x(year), bottom)
            cr.stroke()
        cr.restore()
        # The family's homes, each above its line.
        for m, y in zip(self.scene["moves"], self.move_rows):
            x = self.x(m["when"].year)
            year_text = m["when"].label + " – "
            w = self.text_size(year_text)[0] + self.text_size(m["text"])[0]
            if x + w > self.width - self.MARGIN:
                x = max(self.MARGIN, self.width - self.MARGIN - w)
            yw, _h = self.text(cr, x, y, year_text, color=BLUE)
            self.text(cr, x + yw, y, m["text"])

    def _bar(self, cr, p, y, h):
        x0, x1 = self.x(p["start"].year), self.x(p["end"].year)
        cr.save()
        cr.set_source_rgb(*FILL[p["sex"]])
        cr.rectangle(x0, y, x1 - x0, h)
        cr.fill()
        cr.set_source_rgb(*INK)
        cr.set_line_width(2.5 if p["role"] == "parent" else 2)
        # An end that isn't known is left open.
        cr.move_to(x0, y)
        cr.line_to(x1, y)
        cr.move_to(x0, y + h)
        cr.line_to(x1, y + h)
        cr.stroke()
        for x, is_open in ((x0, p["open_start"]), (x1, p["open_end"])):
            if is_open:
                continue
            cr.move_to(x, y)
            cr.line_to(x, y + h)
            cr.stroke()
        if p["tail"]:
            # When they died isn't known: the outline goes on, dashed.
            x2 = self.x(p["end"].year + p["tail"])
            cr.set_line_width(1.2)
            cr.set_dash([4, 4])
            cr.move_to(x1, y)
            cr.line_to(x2, y)
            cr.move_to(x1, y + h)
            cr.line_to(x2, y + h)
            cr.stroke()
            x1 = x2
        cr.restore()

        # Birth on the left, death on the right.
        mid = y + h / 2
        _w, lh = self.text_size("0")
        self.text(cr, x0 - 6, mid - lh, p["start"].label, align="right")
        self.text(cr, x0 - 6, mid, p["birth_place"], align="right")
        self.text(cr, x1 + 6, mid - lh, p["end"].label)
        self.text(cr, x1 + 6, mid, p["death_place"])

        pad = 10
        inner = x1 - x0 - 2 * pad
        name = p["short"] if p["role"] == "child" else p["name"]
        if inner < min(self.text_size(name, 11, bold=True)[0], 60):
            # Too short a life to hold a name: it goes after the dates.
            gap = max(self.text_size(p["end"].label)[0], self.text_size(p["death_place"])[0])
            w, nh = self.text(cr, x1 + 6 + gap + 10, mid - lh / 2, name, 11, bold=True)
            self.regions.append(Region(p["handle"], x0, y, x1 - x0 + 16 + gap + w, h, p["name"]))
            return
        if p["role"] == "parent":
            _w, nh = self.text(cr, x0 + pad, y + 8, p["name"], 11, bold=True, max_width=inner)
            ty = y + 8 + nh + 2
            for w, text in p["homes"]:
                line = (f"in {w.label}: " if w else "") + text
                _w, th = self.text(cr, x0 + pad + 4, ty, line, 9, max_width=inner - 4)
                ty += th + 1
        else:
            self._child_inside(cr, p, x0, x1, y, h, pad)
        self.regions.append(Region(p["handle"], x0, y, x1 - x0, h, p["name"]))

    def _child_inside(self, cr, c, x0, x1, y, h, pad):
        # Where the first union starts, the name has to stop.
        first = min((u["drawn_at"].year for u in c["unions"] if u["drawn_at"]), default=None)
        name_room = (self.x(first) if first else x1) - x0 - 2 * pad
        name = c["short"] if c["role"] == "child" else c["name"]
        nw, nh = self.text_size(name, 11, bold=True)
        if nw > name_room - 10 and first:
            name_room = x1 - x0 - 2 * pad  # it can run over the line
        self.text(cr, x0 + pad, y + h / 2 - nh / 2, name, 11, bold=True,
                  max_width=name_room)
        for u in c["unions"]:
            if not u["drawn_at"]:
                continue
            ux = self.x(u["drawn_at"].year)
            cr.save()
            cr.set_source_rgb(*INK)
            cr.set_line_width(2)
            if u["when"] is None:
                cr.set_dash([3, 3])
            cr.move_to(ux, y)
            cr.line_to(ux, y + h)
            cr.stroke()
            cr.restore()
        for lx, kind, tx, text, handle, row in self._place_partners(c):
            if kind != "union":
                # A divorce dotted, a partner's death thin and grey.
                cr.save()
                cr.set_source_rgb(*(INK if kind == "divorce" else DIM))
                cr.set_line_width(1.2 if kind == "divorce" else 1)
                if kind == "divorce":
                    cr.set_dash([2, 2])
                cr.move_to(lx, y)
                cr.line_to(lx, y + h)
                cr.stroke()
                cr.restore()
            pw, ph = self.text_size(text, 9)
            py = y + h - ph - 4 - row * 18
            self.text(cr, tx, py, text, 9, color=INK if kind == "union" else DIM)
            if handle:
                self.regions.append(Region(handle, tx, py, pw, ph, text))
        for x, name, handle, row, step in self._place_kids(c):
            ty = y + 4 + row * 15
            cr.save()
            cr.set_source_rgb(*BLUE)
            cr.set_line_width(1)
            if step:
                cr.set_dash([3, 2])  # a stepchild, not their own
            cr.move_to(x, ty + 2)
            cr.line_to(x, y + h)
            cr.stroke()
            cr.restore()
            w, th = self.text(cr, x + 2, ty, name, 8)
            self.regions.append(Region(handle, x, ty, w + 2, th, name))

    def _marriage(self, cr):
        m = self.scene["marriage"]
        if not m or len(self.scene["parents"]) != 2:
            return
        (_p0, y0, h0), (_p1, y1, h1) = self.rows[0], self.rows[1]
        x = self.x(m["when"].year)
        top = y0
        if self.scene["moves"] and abs(self.scene["moves"][0]["when"].year - m["when"].year) < 1:
            top = self.move_rows[0] + 18  # the home they married into
        cr.save()
        cr.set_source_rgb(*BLUE)
        cr.set_line_width(3)
        cr.move_to(x, top)
        cr.line_to(x, y1 + h1)
        cr.stroke()
        cr.restore()
        # The label, boxed, in the gap between the two partners.
        w, h = self.text_size(m["text"])
        bx = min(max(x - w / 2 - 6, self.MARGIN), self.width - self.MARGIN - w - 12)
        by = y1 - h - 10  # below the first partner's ages
        cr.save()
        cr.set_source_rgb(1, 1, 1)
        cr.rectangle(bx, by - 3, w + 12, h + 6)
        cr.fill_preserve()
        cr.set_source_rgb(*DIM)
        cr.set_line_width(0.8)
        cr.stroke()
        cr.restore()
        self.text(cr, bx + 6, by, m["text"])

    def _ages(self, cr):
        """Each person's age at every family event of their life, under
        their bar, with a second line when two would touch."""
        s = self.scene
        years = sorted({year for year, *_rest in self._events()}
                       | ({s["marriage"]["when"].year} if s["marriage"] else set()))
        for p, y, h in self.rows:
            if p["open_start"]:
                continue
            born = p["start"].year
            own = [u["drawn_at"].year for u in p["unions"] if u["drawn_at"]]
            own += [u["ended"].year for u in p["unions"] if u["ended"]]
            own += [u["partner_death"].year for u in p["unions"] if u["partner_death"]]
            own += [k["when"].year for u in p["unions"] for k in u["children"]]
            marks = sorted(set(years) | set(own))
            ends = [-math.inf, -math.inf]
            shown = []  # (x, age) already written
            for year in marks:
                if not self._alive(p, year) or (p.get("living") and year >= p["end"].year - 1e-6):
                    continue
                age = str(int(math.floor(year - born + 1e-6)))
                x = self.x(year)
                w, th = self.text_size(age, 8)
                if any(a == age and abs(x - sx) < w + 4 for sx, a in shown):
                    continue  # two events a few days apart
                shown.append((x, age))
                line = 0 if x - w / 2 > ends[0] + 2 else 1
                if line == 1 and x - w / 2 <= ends[1] + 2:
                    continue  # no room on either line
                ends[line] = x + w / 2
                cr.save()
                cr.set_source_rgb(*INK)
                cr.set_line_width(1)
                cr.move_to(x, y + h)
                cr.line_to(x, y + h + 3 + line * th)
                cr.stroke()
                cr.restore()
                self.text(cr, x, y + h + 3 + line * th, age, 8, align="center")
