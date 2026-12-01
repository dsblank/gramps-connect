import { describe, expect, it } from "vitest";
import { applyChanges, ChangeBuilder } from "../board/changes";
import { addLeadCitation, addLeadEvent, attachDefaults, citeExistingEvent, closeFamilyOf, closeFamilyToLoad, addLeadPerson, addLeadRepository, addLeadSource, existingEvent, familyToLoad, OCCASIONS, relationChoices, relativesOf, setLeadRole } from "../board/lead";
import { blank, GENDER, grampsType, isType, type GrampsRecord, type Records } from "../board/records";

const occ = (label: string) => OCCASIONS.find((o) => o.label === label)!;

const person = (handle: string, gender: number, extra: Record<string, unknown> = {}) =>
  blank<GrampsRecord>("Person", { handle, gramps_id: handle, gender, ...extra });
const family = (handle: string, father: string | null, mother: string | null, children: string[], extra: Record<string, unknown> = {}) =>
  blank<GrampsRecord>("Family", { handle, gramps_id: handle, father_handle: father, mother_handle: mother, child_ref_list: children.map((ref) => blank("ChildRef", { ref })), ...extra });
const event = (handle: string, type: string) => blank<GrampsRecord>("Event", { handle, gramps_id: handle, type: grampsType("EventType", type) });
const media = (handle: string) => blank<GrampsRecord>("Media", { handle, gramps_id: handle, mime: "image/jpeg" });

/**
 * Walter + Helen (F0) -> John, Mary.  John + Ruth (F1, married E1) -> Anna (home), David.
 */
function tree(): Records {
  const rs = [
    person("walter", GENDER.MALE, { family_list: ["F0"] }),
    person("helen", GENDER.FEMALE, { family_list: ["F0"] }),
    person("john", GENDER.MALE, { parent_family_list: ["F0"], family_list: ["F1"] }),
    person("mary", GENDER.FEMALE, { parent_family_list: ["F0"] }),
    person("ruth", GENDER.FEMALE, { family_list: ["F1"], event_ref_list: [blank("EventRef", { ref: "B1", role: grampsType("EventRoleType", "PRIMARY") })] }),
    person("anna", GENDER.FEMALE, { parent_family_list: ["F1"] }),
    person("david", GENDER.MALE, { parent_family_list: ["F1"] }),
    family("F0", "walter", "helen", ["john", "mary"]),
    family("F1", "john", "ruth", ["anna", "david"], { event_ref_list: [blank("EventRef", { ref: "E1", role: grampsType("EventRoleType", "FAMILY") })] }),
    event("E1", "MARRIAGE"),
    event("B1", "BIRTH"),
    media("M1"),
  ];
  return Object.fromEntries(rs.map((r) => [r.handle, r]));
}

function act(records: Records, action: (b: ChangeBuilder) => void): Records {
  const b = new ChangeBuilder(records);
  action(b);
  return applyChanges(records, [b.change("x")]);
}

describe("the Home person's family", () => {
  it("asks for what's missing, round by round", () => {
    const all = tree();
    expect(familyToLoad("anna", {})).toEqual(["anna"]);
    expect(familyToLoad("anna", { anna: all.anna })).toEqual(["F1"]);
    const round3 = familyToLoad("anna", { anna: all.anna, F1: all.F1 });
    expect(round3.sort()).toEqual(["david", "john", "ruth"]);
    expect(familyToLoad("anna", all)).toEqual([]);
  });

  it("names relatives closest first", () => {
    const { list, parents } = relativesOf("anna", tree());
    expect(list.map((r) => `${r.handle}:${r.rel}`)).toEqual([
      "anna:You", "john:Your father", "ruth:Your mother", "david:Your brother",
      "walter:Your grandfather", "helen:Your grandmother", "mary:Your aunt",
    ]);
    expect(parents).toEqual(["john", "ruth"]);
  });

  it("offers every way to tie someone new to the people in the document, you, and your parents", () => {
    const choices = relationChoices("anna", "x", ["x", "ruth"], { ...tree(), x: person("x", GENDER.UNKNOWN) });
    const each = (q: string) => ["child", "parent", "sibling", "partner"].map((how) => `${how}:${q}`);
    // ruth (in the document) first, then anna (you), then john (your other parent; ruth's already there)
    expect(choices.map((c) => `${c.how}:${c.to}`)).toEqual([...each("ruth"), ...each("anna"), ...each("john")]);
  });

  it("works without a Home person, from the people in the document", () => {
    const choices = relationChoices(null, "x", ["john", "x"], { ...tree(), x: person("x", GENDER.UNKNOWN) });
    expect([...new Set(choices.map((c) => c.to))]).toEqual(["john"]);
  });

  it("makes someone new a child in an existing couple's family", () => {
    let records: Records = { ...tree(), x: person("x", GENDER.UNKNOWN) };
    const child = relationChoices(null, "x", ["john"], records).find((c) => c.how === "child")!;
    records = act(records, child.build);
    expect(records.x.parent_family_list).toEqual(["F1"]);
  });

  it("lists someone's close family, and what each is to them", () => {
    const all = tree();
    expect(closeFamilyToLoad("john", { john: all.john })).toEqual(expect.arrayContaining(["F0", "F1"]));
    expect(closeFamilyOf("john", all).map((x) => `${x.handle}:${x.word}`)).toEqual([
      "walter:father", "helen:mother", "mary:sister", "ruth:partner", "anna:daughter", "david:son",
    ]);
  });
});

describe("is this the same one?", () => {
  it("finds the couple's wedding and someone's own birth", () => {
    const records = tree();
    expect(existingEvent(occ("Wedding"), "john", "ruth", records)).toEqual({ event: "E1", family: "F1" });
    expect(existingEvent(occ("Wedding"), "john", "mary", records)).toBeNull();
    expect(existingEvent(occ("Birth"), "ruth", null, records)).toEqual({ event: "B1" });
    expect(existingEvent(occ("Birth"), "anna", null, records)).toBeNull();
    expect(existingEvent(occ("Reunion"), "ruth", null, records)).toBeNull();
  });
});

describe("the guide's changes", () => {
  it("makes the source and citation, with the file on both", () => {
    let source = "";
    let citation = "";
    const after = act(tree(), (b) => ({ source, citation } = addLeadSource(b, "Wedding photo", "M1")));
    expect(after[source].title).toBe("Wedding photo");
    expect(after[citation].source_handle).toBe(source);
    expect((after[source].media_list as { ref: string }[])[0].ref).toBe("M1");
    expect((after[citation].media_list as { ref: string }[])[0].ref).toBe("M1");
  });

  it("files the source in a new collection", () => {
    let repo = "";
    let records = tree();
    let source = "";
    records = act(records, (b) => ({ source } = addLeadSource(b, "Letter", null)));
    records = act(records, (b) => (repo = addLeadRepository(b, source, { name: "Aunt Martha's box" })));
    expect(records[repo].name).toBe("Aunt Martha's box");
    expect(isType(records[repo].type, "RepositoryType", "COLLECTION")).toBe(true);
    expect((records[source].reporef_list as { ref: string }[])[0].ref).toBe(repo);
  });

  it("puts people in the photo citing the document, once", () => {
    let records = tree();
    let made = "";
    records = act(records, (b) => {
      addLeadPerson(b, { media: "M1", citation: "C1" }, { handle: "anna" });
      addLeadPerson(b, { media: "M1", citation: "C1" }, { handle: "anna" });
      made = addLeadPerson(b, { media: "M1", citation: "C1" }, { first: "Martha", surname: "", gender: "F" });
    });
    expect(records.anna.citation_list).toEqual(["C1"]);
    expect((records.anna.media_list as unknown[]).length).toBe(1);
    expect(records[made].gender).toBe(GENDER.FEMALE);
    expect(records[made].citation_list).toEqual(["C1"]);
  });

  it("adds a new wedding to the couple's family, and roles for the others", () => {
    let records = tree();
    let ev = "";
    records = act(records, (b) => {
      ev = addLeadEvent(b, { media: "M1", citation: "C1" }, occ("Wedding"), { who1: "john", who2: "ruth", date: null, place: { name: "Xenia, Ohio" } }).event;
    });
    const famEvents = (records.F1.event_ref_list as { ref: string }[]).map((r) => r.ref);
    expect(famEvents).toContain(ev);
    expect(records[ev].citation_list).toEqual(["C1"]);
    expect(records[records[ev].place as string].title).toBe("Xenia, Ohio");
    records = act(records, (b) => setLeadRole(b, "mary", ev, { role: "WITNESS" }, false));
    records = act(records, (b) => setLeadRole(b, "mary", ev, { role: "CUSTOM", custom: "Bridesmaid" }, true));
    const refs = (records.mary.event_ref_list as { ref: string; role: { string: string } }[]).filter((r) => r.ref === ev);
    expect(refs).toHaveLength(1);
    expect(refs[0].role.string).toBe("Bridesmaid");
  });

  it("gives a person their own new event", () => {
    let records = tree();
    let ev = "";
    records = act(records, (b) => {
      ev = addLeadEvent(b, { media: null, citation: null }, occ("Other"), { who1: "anna", who2: null, date: null, place: null, otherName: "First communion" }).event;
    });
    expect((records[ev].type as { string: string }).string).toBe("First communion");
    expect((records.anna.event_ref_list as { ref: string }[]).map((r) => r.ref)).toContain(ev);
  });

  it("saves an unnamed \"Other\" occasion as an Unknown event", () => {
    let records = tree();
    let ev = "";
    records = act(records, (b) => {
      ev = addLeadEvent(b, { media: null, citation: null }, occ("Other"), { who1: "anna", who2: null, date: null, place: null, otherName: "  " }).event;
    });
    expect(isType(records[ev].type, "EventType", "UNKNOWN")).toBe(true);
  });
});

describe("part of a source already in the tree", () => {
  it("adds only a citation of it, with the file on the citation", () => {
    const start: Records = { ...tree(), S1: blank<GrampsRecord>("Source", { handle: "S1", gramps_id: "S1", title: "1870 census" }) };
    let citation = "";
    const records = act(start, (b) => {
      citation = addLeadCitation(b, "S1", "page 12", "M1");
    });
    expect(records[citation]).toMatchObject({ _class: "Citation", source_handle: "S1", page: "page 12" });
    expect((records[citation].media_list as { ref: string }[]).map((m) => m.ref)).toEqual(["M1"]);
    expect(records.S1.media_list ?? []).toEqual([]);
    expect(Object.values(records).filter((r) => r._class === "Source")).toHaveLength(1);
  });
});

describe("where the file goes", () => {
  const refs = (r: GrampsRecord) => ((r.media_list ?? []) as { ref: string }[]).map((m) => m.ref);

  it("puts a census page or certificate on its citation only", () => {
    expect(attachDefaults("Census page")).toEqual(["citation"]);
    expect(attachDefaults("Death certificate")).toEqual(["citation"]);
    expect(attachDefaults("Photo")).toEqual(["source", "citation", "event", "people"]);
    expect(attachDefaults(null)).toEqual(["source", "citation", "event", "people"]);
    const attach = attachDefaults("Census page");
    let source = "";
    let citation = "";
    let ev = "";
    let records = act(tree(), (b) => ({ source, citation } = addLeadSource(b, "1900 census", "M1", attach)));
    records = act(records, (b) => {
      addLeadPerson(b, { media: "M1", citation, attach }, { handle: "anna" });
      citeExistingEvent(b, "E1", { media: "M1", citation, attach });
      ev = addLeadEvent(b, { media: "M1", citation, attach }, occ("Census"), { who1: "anna", who2: null, date: null, place: null }).event;
    });
    expect(refs(records[citation])).toEqual(["M1"]);
    expect(refs(records[source])).toEqual([]);
    expect(refs(records.anna)).toEqual([]);
    expect(refs(records.E1)).toEqual([]);
    expect(refs(records[ev])).toEqual([]);
    expect(records.anna.citation_list).toEqual([citation]);
  });

  it("can leave the citation out too", () => {
    let citation = "";
    const records = act({ ...tree(), S1: blank<GrampsRecord>("Source", { handle: "S1", gramps_id: "S1" }) }, (b) => {
      citation = addLeadCitation(b, "S1", "", "M1", ["people"]);
    });
    expect(refs(records[citation])).toEqual([]);
  });
});
