# =============================================================================
# Attribute Usage
# =============================================================================
# Every attribute type in use in the tree, with how many records have it.
# Click one to see, beside the list, every person, family, event, media,
# source and citation that has it, with its value. Attributes on links are
# included too: a person's part in an event (often "Age" at the event, from
# a GEDCOM import) and a record's link to a photo or document. Those rows
# say which event or photo the link goes to.
#
# Demonstrates:
#   - st.columns(): the list on the left, the picked attribute's records
#     on the right, each drawn inside its own 'with' block
#   - a clickable html() table: a row carrying data-gramplet-key and
#     data-gramplet-event="click" reruns this code with that key set to
#     True in st.session_state (the same attributes st.button() uses)
#   - attribute_list['Type'] in a where= clause and as a what= column: the
#     first attribute of that type, built-in (Nickname) or your own
#     (Hair color)
#   - a comprehension over a list inside a list in where=: "any(a for r in
#     event_ref_list for a in r.attribute_list)" -- every attribute of
#     every event link
#   - {t!r} to put a name into a query as a quoted string, so a name with
#     quotes in it can't break the query
#   - st.session_state to keep a slow first step, so a click doesn't
#     repeat it
#   - limit= plus one extra row, to tell whether there were more matches
#     without counting them all
#   - a row() cell that links to its record: any dict with a "_class" and
#     a "handle" (filter() always returns "handle"). Asking for the fields
#     a record is named by (LABEL_FIELDS) makes the link read the way
#     "Referenced by" does: "[I0001] Smith, John", a family by its
#     parents ("father.primary_name" reaches into the father's record)
#   - "handle in [...]" to fetch a known set of records in one query
#   - click a column title to sort the table; ties go by the other column
# =============================================================================

import html as _html

KINDS = ["person", "family", "event", "media", "source", "citation"]
# Links that carry attributes: (record kind, its list of links, what the
# links point to).
LINKS = [
    ("person", "event_ref_list", "event"),
    ("family", "event_ref_list", "event"),
    ("person", "media_list", "media"),
    ("family", "media_list", "media"),
    ("event", "media_list", "media"),
    ("source", "media_list", "media"),
    ("citation", "media_list", "media"),
]
SCAN_LIMIT = 5000   # records with attributes read per kind, to find type names
SHOW_LIMIT = 200    # rows shown per kind for the chosen type

# The fields each kind's link is labeled from, as in "Referenced by".
LABEL_FIELDS = {
    "person": ["primary_name"],
    "family": ["father.primary_name", "mother.primary_name"],
    "event": ["type", "date", "description"],
    "media": ["desc", "path"],
    "source": ["title"],
    "citation": ["page", "source.title"],
}


def link_attrs(r, field):
    """(link, attribute) for every attribute on every link in r's list
    `field`. Read as an attribute (r.event_ref_list), not r[field]: only
    attribute access lets each link and attribute be read the same way in
    turn (link.attribute_list, a.type)."""
    return [(link, a) for link in (getattr(r, field) or []) for a in (link.attribute_list or [])]


# The attribute types in use, with how many records have each. Each scan
# is one whole-table read on the server, so the result is kept for the
# rest of this window's session. used[name] holds the record kinds that
# have it themselves; used_links[name] the (kind, list) pairs whose links
# have it.
if "used" not in st.session_state:
    used, used_links, counts, partial = {}, {}, {}, []
    steps = len(KINDS) + len(LINKS)
    bar = st.progress(0, text="Finding attribute types...")
    for i, kind in enumerate(KINDS):
        bar.progress(i / steps, text=f"Finding attribute types in {kind} records...")
        rs = filter(kind, where="any(a for a in attribute_list)",
                    what=["attribute_list"], limit=SCAN_LIMIT + 1)
        if len(rs) > SCAN_LIMIT:
            partial.append(kind)
            rs = rs[:SCAN_LIMIT]
        for r in rs:
            # A record with two attributes of one type counts once.
            for name in {str(a.type) for a in r.attribute_list}:
                used.setdefault(name, set()).add(kind)
                counts[name] = counts.get(name, 0) + 1
    for i, (kind, field, _target) in enumerate(LINKS):
        bar.progress((len(KINDS) + i) / steps, text=f"Finding attribute types on {kind} links...")
        rs = filter(kind, where=f"any(a for r in {field} for a in r.attribute_list)",
                    what=[field], limit=SCAN_LIMIT + 1)
        if len(rs) > SCAN_LIMIT:
            partial.append(f"{kind} links")
            rs = rs[:SCAN_LIMIT]
        for r in rs:
            # Each link with the type counts once.
            for link, name in {(id(link), str(a.type)) for link, a in link_attrs(r, field)}:
                used_links.setdefault(name, set()).add((kind, field))
                counts[name] = counts.get(name, 0) + 1
    bar.empty()
    st.session_state["used"] = used
    st.session_state["used_links"] = used_links
    st.session_state["counts"] = counts
    st.session_state["partial"] = partial
used = st.session_state["used"]
used_links = st.session_state["used_links"]
counts = st.session_state["counts"]
partial = st.session_state["partial"]
names = sorted(set(used) | set(used_links))

# A click on a row of the left table arrives as session_state["pick:<n>"]
# = True, set just before this run. Turn it into the selection and clear
# it, so it doesn't count again on the next run.
for k in [k for k in st.session_state if k.startswith("pick:")]:
    st.session_state["selected"] = names[int(k[5:])]
    del st.session_state[k]
t = st.session_state.get("selected")
if t not in names:
    t = None

if not names:
    st.info("No records have attributes.")
else:
    left, right = st.columns([1, 2])

    with left:
        # Every attribute type, with a count; click a row to show its
        # records on the right. The picked row is highlighted.
        rows_html = "".join(
            f'<tr data-gramplet-key="pick:{i}" data-gramplet-event="click" style="cursor: pointer'
            + ('; background: var(--mantine-color-default-hover); font-weight: 600' if name == t else "")
            + '">'
            f'<td style="padding: 2px 2em 2px 4px; color: var(--mantine-color-anchor)">{_html.escape(name)}</td>'
            f'<td style="padding: 2px 4px; text-align: right">{counts[name]}</td></tr>'
            for i, name in enumerate(names)
        )
        html('<table style="border-collapse: collapse">'
             '<tr><th style="text-align: left; padding: 2px 2em 2px 4px">Attribute</th>'
             '<th style="text-align: right; padding: 2px 4px">Count</th></tr>'
             f"{rows_html}</table>")

    with right:
        if t is None:
            st.info("Pick an attribute on the left to see the records that have it.")
        else:
            # The records with the chosen type, only in the kinds (and
            # links) the scan above found it in.
            key = f"attribute_list[{t!r}]"
            col = f"{key}.value"
            kinds = [k for k in KINDS if k in used.get(t, ())]
            links = [l for l in LINKS if (l[0], l[1]) in used_links.get(t, ())]
            bar = st.progress(0, text=f"Finding {t}...")
            more = []
            # The third column only when some rows are on links.
            if links:
                set_column_titles("Record", t, "On its link to")
            else:
                set_column_titles("Record", t)
            steps = len(kinds) + len(links)
            for i, kind in enumerate(kinds):
                bar.progress(i / steps, text=f"Finding {t} in {kind} records...")
                rs = filter(kind, where=f"{key} != None",
                            what=["gramps_id", *LABEL_FIELDS[kind], col], limit=SHOW_LIMIT + 1)
                if len(rs) > SHOW_LIMIT:
                    more.append(kind)
                for r in rs[:SHOW_LIMIT]:
                    if links:
                        row(dict(r, _class=kind.capitalize()), r[col], "")
                    else:
                        row(dict(r, _class=kind.capitalize()), r[col])
            for i, (kind, field, target) in enumerate(links):
                bar.progress((len(kinds) + i) / steps, text=f"Finding {t} on {kind} links...")
                rs = filter(kind, where=f"any(a.type == {t!r} for r in {field} for a in r.attribute_list)",
                            what=["gramps_id", *LABEL_FIELDS[kind], field], limit=SHOW_LIMIT + 1)
                if len(rs) > SHOW_LIMIT:
                    more.append(f"{kind} links")
                rs = rs[:SHOW_LIMIT]
                found = [(r, link, a) for r in rs for link, a in link_attrs(r, field) if str(a.type) == t]
                # The events or photos those links go to, labeled, in one
                # query.
                handles = sorted({link.ref for _r, link, _a in found})
                targets = {
                    x["handle"]: dict(x, _class=target.capitalize())
                    for x in filter(target, where=f"handle in {handles!r}",
                                    what=["gramps_id", *LABEL_FIELDS[target]])
                } if handles else {}
                for r, link, a in found:
                    holder = {k: v for k, v in r.items() if k != field}
                    row(dict(holder, _class=kind.capitalize()), a.value, targets.get(link.ref, ""))
            bar.empty()
            if more:
                hint = (f" Filter that list view with {key} != None to see them all."
                        if any(m in KINDS for m in more) else "")
                st.info(f"Showing the first {SHOW_LIMIT} of each: " + ", ".join(more) + "." + hint)

if partial:
    st.warning(f"Only the first {SCAN_LIMIT} records with attributes were checked for: "
               + ", ".join(partial) + ". Some attribute types and counts may be missing.")
