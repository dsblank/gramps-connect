# =============================================================================
# Mark Unsourced People Private
# =============================================================================
# Finds the same people as People Without Sources -- no citation on the
# person themselves or anything recorded on them, on their event
# references, on their events, or on their link to their parents' family --
# and marks the ones that are still public as private.
#
# This Gramplet changes data, so it has Allow data changes turned on.
# Opening its window shows a preview: the yellow box below the output lists
# everyone it would change, and nothing is saved. Click Save these changes to
# save it -- all in one transaction, which Undo takes back.
#
# Demonstrates:
#   - changing a record by assigning to it: person.private = True
#   - begin_changes()/end_changes(): naming the group of changes, which is
#     what the tree's history shows for it
#   - one where= clause that finds exactly the records to change, and
#     people() handing them back whole -- ready to change -- in one request
#     (filter() results only hold some fields, so they can't be changed)
# =============================================================================

bar = st.progress(0, text="Finding public people with no sources...")

# The same test as People Without Sources, plus "still public" below. The
# server does all of it.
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
unsourced = people(
    and_filters(get_filter("person"), "private == False", NO_SOURCES),
    order=[{"column": "surname", "direction": "asc"}],
    limit=None,
)

# Mark them private -- one group of changes, saved together.
if unsourced:
    begin_changes("Mark unsourced people private")
    for person in unsourced:
        person.private = True
    end_changes()
    st.info(f"{len(unsourced)} public people have no sources at all -- see the list below.")
else:
    st.success("No public person is without a source.")
bar.empty()
