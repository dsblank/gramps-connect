# =============================================================================
# Islands
# =============================================================================
# Finds the "islands" in a tree (#149): groups of people connected to each
# other through families (and, if you like, associations) but not to anyone
# outside the group. Most trees are one big island plus a few strays -- a
# branch that was imported but never attached, or a couple entered on
# their own. Pick an island to see who's in it, or tag them all so you can
# filter the People list to them. An island's list shows when each
# record was last changed, so people entered together sort together.
#
# People on their own (no family, no associations) and families with no one
# in them are islands too; they're shown as one entry each.
#
# This Gramplet can change data (it tags people), so it has Allow data
# changes turned on. Nothing is tagged until you pick a tag (or name a new
# one): that shows who would get it, and Save these changes saves it -- the new tag too --
# in one change that Undo takes back.
#
# Demonstrates:
#   - filter(..., what=[...], limit=None) for a whole-tree scan, reading
#     each person's own family lists (family_list, parent_family_list), so
#     families' children never have to be downloaded
#   - keeping a slow result in st.session_state, so picking an island or a
#     tag doesn't scan the tree again
#   - grouping with a small union-find
#   - new("Tag", ...) to make a record, saved together with the changes
#     that use it
#   - a column of datetime values, which sorts by date
# =============================================================================

from collections import Counter
from datetime import datetime

GIVEN = "primary_name.first_name"
SURNAME = "primary_name.surname_list[0].surname"
# Islands listed in the table and the picker, largest first.
LIST_AT_MOST = 200
# Islands up to this size get "earliest: ..." in their name.
DATE_LABEL_AT_MOST = 1000
# Records shown when an island is opened.
SHOW_AT_MOST = 100
# The most people one tag can be added to here.
TAG_AT_MOST = 5000
# People read per request while scanning, so the bar can move.
CHUNK = 5000
PICK_ISLAND = "-- Choose an island --"
PICK_TAG = "-- Choose a tag --"
NEW_TAG = "New tag..."


def handle_list(handles):
    return "[" + ", ".join(repr(h) for h in handles) + "]"


def birth_year(date):
    # A Date's dateval is [day, month, year, slash]; sortval 0 (or no birth
    # event at all) means no usable date.
    if not date or not date["sortval"]:
        return None
    return date["dateval"][2] or None


def counted(n, one, many):
    return f"{n} {one if n == 1 else many}"


def last_changed(record):
    # Each record's own "change" time (what History shows as its latest
    # change), as a datetime so the column sorts by date.
    return datetime.fromtimestamp(record.change) if record.change else ""


def person_name(row):
    return " ".join(part for part in (row[GIVEN], row[SURNAME]) if part) or "(no name)"


def read_in_chunks(object_type, what, where, bar, start, end, text):
    """filter(..., limit=None), a chunk at a time, moving the bar from
    start to end as it goes -- one filter() call for everything would leave
    the bar standing still until it's done."""
    total = count(object_type, where=where) or 1
    rows_, last = [], None
    while True:
        part = where
        if last is not None:
            part = and_filters(where, f"handle > {last!r}") if where else f"handle > {last!r}"
        chunk = filter(object_type, where=part, what=what, order="handle", limit=CHUNK)
        rows_ += chunk
        bar.progress(start + (end - start) * min(1, len(rows_) / total), text=f"{text} {len(rows_):,} of {total:,}")
        if len(chunk) < CHUNK:
            return rows_
        last = chunk[-1]["handle"]


def scan(with_associations, bar):
    everyone = read_in_chunks(
        "person", ["gramps_id", GIVEN, SURNAME, "family_list", "parent_family_list"], None,
        bar, 0, 0.6, "Reading everyone's families:",
    )
    bar.progress(0.6, text="Looking for empty families...")
    empty = [f["handle"] for f in filter("family", where="len(backlinks) == 0", what=["gramps_id"], limit=None)]
    links = []
    if with_associations:
        links = read_in_chunks(
            "person", ["person_ref_list"], "len(person_ref_list) > 0",
            bar, 0.62, 0.8, "Reading associations:",
        )

    bar.progress(0.8, text="Grouping...")
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def join(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for person in everyone:
        me = "P" + person["handle"]
        find(me)
        for family in (person["family_list"] or []) + (person["parent_family_list"] or []):
            join(me, "F" + family)
    for family in empty:
        find("F" + family)
    for person in links:
        for ref in person["person_ref_list"] or []:
            join("P" + person["handle"], "P" + ref["ref"])

    groups = {}
    for key in parent:
        group = groups.setdefault(find(key), {"people": [], "families": []})
        group["people" if key[0] == "P" else "families"].append(key[1:])

    rows = {p["handle"]: p for p in everyone}
    alone = [g["people"][0] for g in groups.values() if len(g["people"]) == 1 and not g["families"]]
    empty_families = [g["families"][0] for g in groups.values() if not g["people"]]
    islands = [g for g in groups.values() if len(g["people"]) > 1 or (g["people"] and g["families"])]
    islands.sort(key=lambda g: (-len(g["people"]), -len(g["families"])))

    # Names: the most common surnames, and the earliest-born person for
    # islands small enough to look up birth dates for.
    bar.progress(0.85, text="Naming the islands...")
    listed = islands[:LIST_AT_MOST]
    dated = [h for g in listed if len(g["people"]) <= DATE_LABEL_AT_MOST for h in g["people"]]
    years = {}
    for i in range(0, len(dated), 500):
        for row_ in filter("person", where="handle in " + handle_list(dated[i : i + 500]), what=["birth.date"], limit=None):
            year = birth_year(row_["birth.date"])
            if year:
                years[row_["handle"]] = year
    for group in listed:
        surnames = Counter(rows[h][SURNAME] for h in group["people"] if h in rows and rows[h][SURNAME])
        name = ", ".join(s for s, _ in surnames.most_common(3)) or "(no surnames)"
        born = [(years[h], h) for h in group["people"] if h in years]
        if born:
            year, first = min(born)
            name += f" -- earliest: {person_name(rows[first])} (b. {year})"
        group["name"] = name

    bar.progress(1, text="Done")
    return {
        "associations": with_associations,
        "islands": islands,
        "alone": alone,
        "empty": empty_families,
        "people": len(everyone),
    }


with_associations = st.checkbox("Count associations as connections", True)
if st.button("Find islands"):
    bar = st.progress(0, text="Starting...")
    st.session_state["islands"] = scan(with_associations, bar)
    bar.empty()

found = st.session_state.get("islands")
if found is None:
    st.info("Click Find islands to scan the tree. On a very large tree this can take a minute.")
elif found["associations"] != with_associations:
    st.info("Click Find islands again to use the new setting.")
else:
    islands = found["islands"]
    home = get_home_person()
    home_handle = home.handle if home else None

    # Each entry in the picker: an island, the people on their own, or the
    # empty families. The picker shows the counts too; the table has its
    # own columns for them.
    choices = {}
    names = {}
    for number, group in enumerate(islands[:LIST_AT_MOST], start=1):
        is_home = home_handle in group["people"]
        name = f"{number}. " + ("Home person's island: " if is_home else "") + group["name"]
        sizes = counted(len(group["people"]), "person", "people") + ", " + counted(len(group["families"]), "family", "families")
        choices[f"{name} ({sizes})"] = (group["people"], group["families"])
        names[f"{name} ({sizes})"] = name
    if found["alone"]:
        label = f"On their own ({counted(len(found['alone']), 'person', 'people')} with no family or associations)"
        choices[label] = (found["alone"], [])
        names[label] = "On their own (no family or associations)"
    if found["empty"]:
        label = f"Empty families ({counted(len(found['empty']), 'family', 'families')} with no one in them)"
        choices[label] = ([], found["empty"])
        names[label] = "Empty families (no one in them)"

    total = len(islands) + len(found["alone"]) + len(found["empty"])
    if total <= 1:
        st.success(f"Everyone is connected: all {found['people']} people are in one island.")
    else:
        largest = len(islands[0]["people"]) if islands else 0
        st.info(
            f"{total} islands. The largest has {largest} of the {found['people']} people; "
            f"{counted(len(found['alone']), 'person is', 'people are')} on their own and "
            f"{counted(len(found['empty']), 'family is', 'families are')} empty."
        )
    if len(islands) > LIST_AT_MOST:
        print(f"Showing the {LIST_AT_MOST} largest of {len(islands)} islands with more than one person.")

    pick = st.selectbox("Open an island", [PICK_ISLAND] + list(choices))
    if pick == PICK_ISLAND:
        set_column_titles("Island", "People", "Families")
        for label, (members, families_) in choices.items():
            row(names[label], len(members), len(families_))
    else:
        members, family_handles = choices[pick]
        shown_people = members[:SHOW_AT_MOST]
        shown_families = family_handles[: max(0, SHOW_AT_MOST - len(shown_people))]
        set_column_titles("Record", "Last changed")
        if shown_people:
            for person in people("handle in " + handle_list(shown_people), limit=None):
                row(person, last_changed(person))
        if shown_families:
            for family in families("handle in " + handle_list(shown_families), limit=None):
                row(family, last_changed(family))
        if len(members) + len(family_handles) > len(shown_people) + len(shown_families):
            print(f"Showing {len(shown_people) + len(shown_families)} of {len(members) + len(family_handles)} records. Tag the people to see them all in the People list.")

        # Tagging: an existing tag, or a new one made here, added to
        # everyone in the island who doesn't have it yet.
        all_tags = tags(limit=None)
        if not members:
            pass
        elif len(members) > TAG_AT_MOST:
            st.info(f"This island has more than {TAG_AT_MOST} people, too many to tag here.")
        else:
            by_name = {tag.name: tag for tag in all_tags}
            tag_name = st.selectbox(
                "Tag everyone in this island", [PICK_TAG, NEW_TAG] + sorted(by_name, key=str.lower)
            )
            tag = None
            made = False
            if tag_name == NEW_TAG:
                tag_name = st.text_input("Name of the new tag").strip()
                # A name that's already a tag just picks that tag.
                same = [t for name, t in by_name.items() if name.lower() == tag_name.lower()]
                if same:
                    tag, tag_name = same[0], same[0].name
                elif tag_name:
                    tag = new("Tag", name=tag_name, priority=len(all_tags))
                    made = True
            elif tag_name != PICK_TAG:
                tag = by_name[tag_name]
            if tag is not None:
                untagged = []
                for i in range(0, len(members), 500):
                    where = "handle in " + handle_list(members[i : i + 500])
                    if not made:
                        where = and_filters(where, f"not any(t.handle == {tag.handle!r} for t in tags)")
                    untagged += people(where, limit=None)
                if not untagged:
                    st.success(f"Everyone in this island already has the tag {tag_name}.")
                else:
                    for person in untagged:
                        person.tag_list.append(tag.handle)
                    new_text = "the new tag" if made else "the tag"
                    st.info(
                        f"{len(untagged)} of {len(members)} people get {new_text} {tag_name} -- see the list below. "
                        "Click Save these changes to save it."
                    )
