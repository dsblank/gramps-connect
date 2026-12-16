# Contextual Family Trees, drawn by CFT's own code (github.com/jlmborges/ContextualFamilyTrees),
# whose files this Gramplet carries: see "files" in its Store entry's manifest.json.

import cairo
from datetime import date
from gi.repository import Pango, PangoCairo
from cft_gramps_adapter import ScopedReader, snapshot
from cft_preprocessing import compute
from cft_cairo_renderer import paint, visual_options, PAPER_DOI_URL

# The addon's settings, as controls below the drawing: their values are
# read first (a control's value is kept under its label), and the
# controls themselves are shown after the drawing.
GENERATIONS = int(st.session_state.get("Generations", 2))
visual = visual_options()
MAX_AGE = visual["max_age"]
visual["max_age"] = int(st.session_state.get("Maximum age", MAX_AGE))


def draw(start):
    # sync_db fetches what CFT reads in batches by itself: each record it
    # loads tells it which records CFT is likely to ask for next.
    person = sync_db.get_person_from_handle(start)
    # As the addon's root menu: the couple's families in the order Gramps
    # records them, both partners' other unions included; only the chosen
    # couple's ancestry is read.
    # A partner's other union picked from this person's menu stays chosen
    # until another person is selected.
    label = st.session_state.get("Couple")
    menu_person, previous = st.session_state.get("_couple_menu", (None, {}))
    chosen = previous.get(label) if menu_person == start else None
    selected, menu = ScopedReader(sync_db).root_selection(person, chosen, chosen is not None)
    if not menu:
        print("Unable to draw a CFT: no partner or parental couple recorded.")
        return
    choices = {f"{record['id']} | {father} / {mother}": fh for fh, record, father, mother in menu}
    st.session_state["_couple_menu"] = (start, choices)
    if choices.get(label) != selected:
        label = next(label for label, fh in choices.items() if fh == selected)
    fh = choices[label]
    people, families, _warnings, (_roots, focus_id) = snapshot(sync_db, person, GENERATIONS + 2, root_handle=fh)
    f = families[fh]
    couples, others = compute(people, f["father"], f["mother"], GENERATIONS + 2,
                              max_age=visual["max_age"], root_family_handle=fh)
    if focus_id and focus_id in couples[0].get("child_ids", ()):
        couples[0]["focus_child_id"] = focus_id
        couples[0]["focus_child_name"] = people[focus_id]["name"]
        couples[0]["focus_child_name_parts"] = people[focus_id].get("name_parts")
    # UI counts ancestors from zero; internal rows count the root as one.
    scene = {"couples": couples, "other_marriages": others,
             "visible_generations": GENERATIONS + 1,
             "reference_year": date.today().year, "tree_name": db.get_dbname()}
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, 1200, 742)
    regions = []
    paint(cairo.Context(surface), 1200, 742, scene, (Pango, PangoCairo), visual, hit_regions=regions)
    # Each person CFT can be clicked on becomes a link to them, named on hover.
    cr = cairo.Context(surface)
    cr.set_source_rgba(0, 0, 0, 0)
    for r in regions:
        p = people.get(r.person_id)
        if not p:
            continue
        title = p["name"].replace("\\", "\\\\").replace("'", "\\'")
        cr.tag_begin(cairo.TAG_LINK, f"uri='#/person/{p['handle']}' title='{title}'")
        cr.rectangle(r.x, r.y, r.width, r.height)
        cr.fill()
        cr.tag_end(cairo.TAG_LINK)
    html(surface.to_svg())
    # The addon's own credit below the drawing, as in Gramps desktop.
    html('<div style="text-align:center;font-size:small;color:var(--mantine-color-dimmed)">CFT design: '
         f'<a href="{PAPER_DOI_URL}" target="_blank" rel="noopener" '
         'title="A contextual family tree visualization design (DOI)">Borges (2019)</a>'
         ' — <i>Information Visualization</i></div>')
    if len(choices) > 1:
        st.selectbox("Couple", list(choices), index=list(choices).index(label))


# The selected person, else the Home person, else nothing to draw.
selected = get_selected()
person = selected if type(selected).__name__ == "Person" else get_home_person()
if person is None:
    print("Select a person, or set a Home person, to draw their Contextual Family Tree.")
else:
    draw(person.handle)
    left, right = st.columns(2)
    with left:
        st.number_input("Generations", 1, 7, 2)  # the addon's MIN/MAX_GENERATIONS
    with right:
        st.number_input("Maximum age", 65, 130, MAX_AGE)
