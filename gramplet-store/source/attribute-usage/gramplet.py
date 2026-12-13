# =============================================================================
# Attribute Usage
# =============================================================================
# Every attribute type in use in the tree, as a table: one row per type,
# one column per kind of record that has it, and how many in each cell.
# Click a count to list those records below the table, with their values;
# click a Total to list all of them. Attributes on links are counted too,
# in their own columns: a person's or family's part in an event (often
# "Age" at the event, from a GEDCOM import) and a record's link to a photo
# or document. Those rows say which event or photo the link goes to.
#
# Demonstrates:
#   - a clickable html() table: a cell carrying data-gramplet-key and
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
# links point to). Each kind of target is one column of the table.
LINKS = [
    ("person", "event_ref_list", "event"),
    ("family", "event_ref_list", "event"),
    ("person", "media_list", "media"),
    ("family", "media_list", "media"),
    ("event", "media_list", "media"),
    ("source", "media_list", "media"),
    ("citation", "media_list", "media"),
]
# The table's columns, in order: each kind of record, then each kind of
# link (named "links:<target>"), with their titles.
COLUMNS = KINDS + ["links:event", "links:media"]
TITLES = {
    "person": "People", "family": "Families", "event": "Events", "media": "Media",
    "source": "Sources", "citation": "Citations",
    "links:event": "Links to events", "links:media": "Links to media",
}
ALL = "all"  # the Total column: every record with the type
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


# The attribute types in use, with how many records have each, column by
# column. Each scan is one whole-table read on the server, so the result
# is kept for the rest of this window's session. used[name] holds the
# record kinds that have it themselves; used_links[name] the (kind, list)
# pairs whose links have it; counts[(name, column)] how many.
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
                counts[(name, kind)] = counts.get((name, kind), 0) + 1
    for i, (kind, field, target) in enumerate(LINKS):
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
                column = f"links:{target}"
                counts[(name, column)] = counts.get((name, column), 0) + 1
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
# Only the columns some type has a count in.
shown = [c for c in COLUMNS if any((name, c) in counts for name in names)]
total = {name: sum(counts.get((name, c), 0) for c in shown) for name in names}

# A click on a count arrives as session_state["pick:<row>:<column>"] =
# True, set just before this run. Turn it into the selection and clear
# it, so it doesn't count again on the next run.
for k in [k for k in st.session_state if k.startswith("pick:")]:
    _pick, row_index, column = k.split(":", 2)
    st.session_state["selected"] = (names[int(row_index)], column)
    del st.session_state[k]
t, picked_column = st.session_state.get("selected") or (None, None)
if t not in names:
    t = None

if not names:
    st.info("No records have attributes.")
else:
    # Every attribute type, a count in each column; click a count to list
    # its records below. The picked count is highlighted.
    CELL = "padding: 2px 0.8em; text-align: right"

    def cell(i, name, column, n):
        if not n:
            return f'<td style="{CELL}"></td>'
        picked = name == t and column == picked_column
        style = (f"{CELL}; cursor: pointer; color: var(--mantine-color-anchor)"
                 + ("; background: var(--mantine-color-default-hover); font-weight: 600" if picked else ""))
        return (f'<td data-gramplet-key="pick:{i}:{column}" data-gramplet-event="click" '
                f'style="{style}">{n}</td>')

    head = "".join(f'<th style="{CELL}">{TITLES[c]}</th>' for c in shown)
    rows_html = "".join(
        f'<tr><td style="padding: 2px 1.5em 2px 4px">{_html.escape(name)}</td>'
        + "".join(cell(i, name, c, counts.get((name, c), 0)) for c in shown)
        + cell(i, name, ALL, total[name])
        + "</tr>"
        for i, name in enumerate(names)
    )
    html('<table style="border-collapse: collapse">'
         f'<tr><th style="text-align: left; padding: 2px 1.5em 2px 4px">Attribute</th>{head}'
         f'<th style="{CELL}">Total</th></tr>'
         f"{rows_html}</table>")

    if t is None:
        st.info("Click a count to see those records.")
    else:
        # The records with the chosen type, in the picked column only (or
        # every column, for a Total), and only where the scan found it.
        key = f"attribute_list[{t!r}]"
        col = f"{key}.value"
        kinds = [k for k in KINDS if k in used.get(t, ()) and picked_column in (k, ALL)]
        links = [l for l in LINKS if (l[0], l[1]) in used_links.get(t, ())
                 and picked_column in (f"links:{l[2]}", ALL)]
        where_label = "" if picked_column == ALL else f" ({TITLES[picked_column]})"
        html(f"<b>{_html.escape(t + where_label)}</b>")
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
