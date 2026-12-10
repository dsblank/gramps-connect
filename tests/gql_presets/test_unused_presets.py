"""The "Unused ..." filters (gqlFilterPresets.ts's unusedPresets): records
nothing refers to, the way Gramps' Remove Unused Objects tool finds them
(plugins/tool/removeunused.py: no find_backlink_handles()), less the
records Gramps Connect keeps for itself.

Checked two ways: against gramps-core's example tree, which has unused
records of most types but none of the app's own, and against a small
throwaway tree made here with one of each kind of record the filters must
skip, next to an ordinary record they must find.
"""

import tempfile

import pytest
from gramps.gen.db import DbTxn
from gramps.gen.db.utils import make_database
from gramps.gen.lib import Media, Note, NoteType, Person, PersonRef, Source, Tag

from helpers import compare_plain, goql_matching_handles, objects

# Types example.gramps has unused records of (73 people, 1 event, 3 notes).
# The rest have none, so their case only checks that nothing extra
# matches; the small tree below has unused media and sources.
HAS_UNUSED = {"Person", "Event", "Note"}


def unused(db, obj):
    return not any(True for _ in db.find_backlink_handles(obj.handle))


def expected_check(db, ns, preset):
    def check(obj):
        if not unused(db, obj):
            return False
        if ns == "Person":
            return not obj.get_person_ref_list()
        if ns in ("Media", "Source"):
            skip = set(preset["_skip_tags"])
            return not any(db.get_tag_from_handle(h).get_name() in skip for h in obj.get_tag_list())
        if ns == "Note":
            return str(obj.get_type()) not in preset["_skip_types"]
        return True

    return check


@pytest.fixture(scope="module")
def unused_presets(presets):
    """The Unused presets by namespace, with the names they skip read
    back out of the exported constants."""
    return {p["namespace"]: dict(p) for p in presets if p["id"].endswith("-unused")}


def names_in(expr):
    """The quoted names in an expr's `in [...]` list."""
    inside = expr[expr.index("[") + 1 : expr.index("]")]
    return [s.strip().strip("'") for s in inside.split(",")]


@pytest.mark.parametrize("ns", ["Person", "Family", "Event", "Place", "Repository", "Source", "Citation", "Media", "Note"])
def test_unused_matches_gramps_tool(db, unused_presets, ns):
    preset = unused_presets[ns]
    if ns in ("Media", "Source"):
        preset["_skip_tags"] = names_in(preset["expr"])
    if ns == "Note":
        preset["_skip_types"] = names_in(preset["expr"])
    compare_plain(db, ns, preset["expr"], expected_check(db, ns, preset), expect_some=ns in HAS_UNUSED)


def test_unused_names_are_similar(unused_presets):
    assert sorted(p["label"] for p in unused_presets.values()) == sorted(
        f"Unused {w}" for w in
        ["people", "families", "events", "places", "repositories", "sources", "citations", "media", "notes"]
    )


@pytest.fixture(scope="module")
def app_tree():
    """A tiny tree holding the app's own records next to ordinary unused
    ones. Made fresh in a temp folder; the shared example tree is never
    written to."""
    db = make_database("sqlite")
    db.load(tempfile.mkdtemp())
    made = {}
    with DbTxn("app records", db) as tx:
        tags = {}
        for name in ["Gramplet", "Saved Filter", "Custom Rule", "List Column", "Map overlay", "report", "export", "Blog", "Family photos"]:
            tag = Tag()
            tag.set_name(name)
            db.add_tag(tag, tx)
            tags[name] = tag.handle
        for name in tags:
            if name == "Blog":  # only blog posts (Sources) carry it
                continue
            m = Media()
            m.set_description(name)
            m.add_tag(tags[name])
            db.add_media(m, tx)
            made[("Media", name)] = m.handle
        for name in ["Blog", "Family photos"]:
            s = Source()
            s.set_title(name)
            s.add_tag(tags[name])
            db.add_source(s, tx)
            made[("Source", name)] = s.handle
        for kind in ["To Do", "Link", "topic", "topic-message", "story", "Case File", "Case Write-up", "General", "Research"]:
            n = Note()
            n.set_type(NoteType(kind))
            db.add_note(n, tx)
            made[("Note", kind)] = n.handle
        # Associations either way keep a person out; nothing at all puts one in.
        a, b, alone = Person(), Person(), Person()
        for p in (a, b, alone):
            db.add_person(p, tx)
        ref = PersonRef()
        ref.set_reference_handle(b.handle)
        ref.set_relation("Friend")
        a.add_person_ref(ref)
        db.commit_person(a, tx)
        made.update({("Person", "lists an association"): a.handle, ("Person", "is associated"): b.handle, ("Person", "alone"): alone.handle})
    yield db, made
    db.close()


@pytest.mark.parametrize(
    "ns,found",
    [
        ("Media", ["Family photos"]),
        ("Source", ["Family photos"]),
        ("Note", ["General", "Research"]),
        ("Person", ["alone"]),
    ],
)
def test_unused_skips_app_records(app_tree, unused_presets, ns, found):
    db, made = app_tree
    actual = goql_matching_handles(db, ns, unused_presets[ns]["expr"], objects(db, ns))
    assert actual == {made[(ns, name)] for name in found}
