# Family Timeline: lives on one time line, drawn by family_timeline.py
# (plain Gramps + Cairo + Pango, so the same drawing code can run in
# Gramps desktop).
#
# - One family selected: its parents and children.
# - Several families selected: each of them, one under another on the
#   same years.
# - One person selected: one of their families (a menu picks which).
# - Several people selected: a bar each, with everyone's age at the
#   others' births and deaths.
#
# Design after José Luís Borges' nuclear family timeline
# (revealinginformation.blogspot.com/p/nuclear-familys-timeline.html).

import cairo
from gi.repository import Pango, PangoCairo
from family_timeline import Timeline, collect, collect_people, family_choices

WIDTH = 1200
# More than this many makes a drawing too tall to read.
MAX_FAMILIES = 10
MAX_PEOPLE = 30


def draw(scenes, title=None):
    if not any(scene["parents"] or scene["children"] for scene in scenes):
        print("No one here has a date recorded, so there is no time line to draw.")
        return
    # Measure first: how tall it is depends on what it shows.
    timeline = Timeline(scenes, WIDTH, Pango, PangoCairo, title=title)
    timeline.layout(cairo.Context(cairo.ImageSurface(cairo.FORMAT_ARGB32, 1, 1)))
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, WIDTH, timeline.height)
    cr = cairo.Context(surface)
    timeline.paint(cr)
    # Each person drawn becomes a link to them, named on hover.
    cr.set_source_rgba(0, 0, 0, 0)
    for r in timeline.regions:
        name = r.title.replace("\\", "\\\\").replace("'", "\\'")
        cr.tag_begin(cairo.TAG_LINK, f"uri='#/person/{r.handle}' title='{name}'")
        cr.rectangle(r.x, r.y, r.width, r.height)
        cr.fill()
        cr.tag_end(cairo.TAG_LINK)
    html(surface.to_svg())
    html('<div style="text-align:center;font-size:small;color:var(--mantine-color-dimmed)">Design after '
         '<a href="https://revealinginformation.blogspot.com/p/nuclear-familys-timeline.html" '
         'target="_blank" rel="noopener">José Luís Borges’ nuclear family timeline</a></div>')


def selected_records(limit):
    """Every selected record (several with Ctrl/Shift+click), else the
    one in the detail pane, else the Home person."""
    try:
        records = get_selection(limit=limit)
    except NameError:  # a Gramps Connect from before get_selection()
        one = get_selected()
        records = [one] if one is not None else []
    if not records:
        home = get_home_person()
        records = [home] if home is not None else []
    return records


def say_how_many_left_out(kind, shown, noun):
    try:
        total = count(kind, where="handle in Env.SELECTION")
    except Exception:
        total = None
    if total and total > shown:
        print(f"Showing the first {shown} of the {total} selected {noun}.")


def one_person(person):
    # A person's own families first, then the one they were born into.
    choices = dict(family_choices(sync_db, person))
    if not choices:
        print("No family is recorded for this person.")
        return
    labels = list(choices)
    label = st.session_state.get("Family")
    if label not in choices:
        label = labels[0]
    draw([collect(sync_db, choices[label])])
    if len(labels) > 1:
        st.selectbox("Family", labels, index=labels.index(label))


records = selected_records(MAX_PEOPLE + 1)
kind = type(records[0]).__name__ if records else None
if kind == "Family":
    families = records[:MAX_FAMILIES]
    scenes = [collect(sync_db, family.handle) for family in families]
    # Oldest family first, by its earliest birth.
    scenes.sort(key=lambda scene: min((p["start"].year for p in scene["parents"] + scene["children"]),
                                      default=float("inf")))
    draw(scenes, title=f"Timeline for {len(scenes)} families" if len(scenes) > 1 else None)
    if len(records) > MAX_FAMILIES:
        say_how_many_left_out("family", MAX_FAMILIES, "families")
elif kind == "Person" and len(records) > 1:
    people = records[:MAX_PEOPLE]
    draw([collect_people(sync_db, [person.handle for person in people])])
    if len(records) > MAX_PEOPLE:
        say_how_many_left_out("person", MAX_PEOPLE, "people")
elif kind == "Person":
    one_person(records[0])
else:
    print("Select one or more people or families, or set a Home person, to draw a time line.")
