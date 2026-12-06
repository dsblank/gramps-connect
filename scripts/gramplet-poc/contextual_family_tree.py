# Contextual Family Trees, drawn by CFT's own code fetched from GitHub.
import os
import sys

from pyodide.http import open_url

CFT_REF = "main"  # or a commit/tag to pin a version

BASE = f"https://raw.githubusercontent.com/jlmborges/ContextualFamilyTrees/{CFT_REF}/source/CFTGramplet/"
os.makedirs("/tmp/cft", exist_ok=True)
for name in ("cft_preprocessing.py", "cft_gramps_adapter.py", "cft_cairo_renderer.py"):
    with open("/tmp/cft/" + name, "w") as f:
        f.write(open_url(BASE + name).read())
if "/tmp/cft" not in sys.path:
    sys.path.insert(0, "/tmp/cft")
for name in ("cft_preprocessing", "cft_gramps_adapter", "cft_cairo_renderer"):
    sys.modules.pop(name, None)  # pick up a newly fetched version

import cairo
from datetime import date
from gi.repository import Pango, PangoCairo
from cft_gramps_adapter import snapshot
from cft_preprocessing import compute, marriage_date_key
from cft_cairo_renderer import paint, visual_options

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
    # As the addon's _build_scenes(): one scene per complete couple,
    # in marriage order; the chosen one is drawn.
    people, families, _warnings, (root_handles, focus_id) = snapshot(sync_db, person, GENERATIONS + 2)
    roots = [families[fh] for fh in root_handles if fh in families]
    choices = {}
    for f in sorted(roots, key=lambda item: marriage_date_key(item["date"])):
        h, m = f["father"], f["mother"]
        if h not in people or m not in people:
            continue
        choices[f"{f['id']} | {people[h]['name']} / {people[m]['name']}"] = f
    if not choices:
        print("Unable to draw a CFT: no partner or parental couple recorded.")
        return
    label = st.session_state.get("Couple")
    if label not in choices:
        label = next(iter(choices))
    f = choices[label]
    couples, others = compute(people, f["father"], f["mother"], GENERATIONS + 2,
                              max_age=visual["max_age"])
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
