# =============================================================================
# People Without Sources
# =============================================================================
# Everyone with no source at all: no citation on the person themselves or
# anything recorded on them (names, attributes, addresses, associations,
# photo links), on their event references, on their events, or on their
# link to their parents' family.
# A whole-tree scan, so it runs in its own window from the Gramplets menu
# and shows its progress as it goes.
#
# Demonstrates:
#   - a Gramplet that runs as soon as its window opens (no input needed)
#   - st.progress(): one bar, relabelled through each stage, then removed
#     with .empty() once the result is ready
#   - one where= clause that looks through other records: "for e in
#     events" follows each event reference to its event, and "for r in
#     event_ref_list" looks inside each reference itself -- the server
#     does all of it
#   - families(..., what=[...]) for just one field of each match
#   - people(..., limit=...) for just the rows shown, plus count() for how
#     many match in all, rather than fetching every match
#   - get_filter("person"): the open list's filter, but only if that list
#     is People -- None otherwise, so it's always safe in a person query
# =============================================================================

# Show at most this many people as clickable rows. The count printed above
# the table always covers everyone.
SHOW_AT_MOST = 200

# Each place a citation can sit on a person: the person, their names,
# attributes, addresses, LDS ordinances, associations and photo links;
# their event references and those references' attributes; and their
# events and those events' attributes.
def none_cited(collection):
    return f"not any(x for x in {collection} if any(c for c in x.citation_list))"


NO_SOURCES = " and ".join([
    "not any(c for c in citations)",
    "not any(c for c in primary_name.citation_list)",
    none_cited("alternate_names"),
    none_cited("attribute_list"),
    none_cited("address_list"),
    none_cited("lds_ord_list"),
    none_cited("person_ref_list"),
    none_cited("media_list"),
    "not any(r for r in event_ref_list if any(c for c in r.citation_list)"
    " or any(a for a in r.attribute_list if any(c for c in a.citation_list)))",
    "not any(e for e in events if any(c for c in e.citations)"
    " or any(a for a in e.attribute_list if any(c for c in a.citation_list)))",
])

# A child's link to their parents' family can have its own citations too,
# but it's kept on the family, so find those children first.
CITED_CHILD_LINKS = "any(r for r in child_ref_list if any(c for c in r.citation_list))"
cited_children = []
for family in families(CITED_CHILD_LINKS, what=["child_ref_list"], limit=None):
    for ref in family["child_ref_list"]:
        if ref["citation_list"] and ref["ref"] not in cited_children:
            cited_children.append(ref["ref"])
if cited_children:
    NO_SOURCES += f" and handle not in {cited_children!r}"
where = and_filters(get_filter("person"), NO_SOURCES)

bar = st.progress(0, text="Counting people with no sources...")
unsourced = count("person", where=where)
total = db.get_number_of("person", where=get_filter("person"))
if unsourced:
    st.info(f"{unsourced} of {total} people have no sources.")
    bar.progress(0.5, text="Loading names...")
    set_column_titles("Person", "Events")
    for person in people(where=where, order=[{"column": "surname", "direction": "asc"}], limit=SHOW_AT_MOST):
        row(person, len(person.event_ref_list))
else:
    st.success(f"All {total} people have at least one source.")
if unsourced > SHOW_AT_MOST:
    print(f"Showing the first {SHOW_AT_MOST}, by surname.")
bar.empty()
