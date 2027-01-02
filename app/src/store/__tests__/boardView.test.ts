import { describe, expect, it } from "vitest";
import { applyChanges, ChangeBuilder } from "../board/changes";
import { addEventRef, addMediaRef, addRepoRef, cite, linkParentChild, linkPartners, newCitation, newEvent, newPerson, newPlace, newRepository, newSource, setEventPlace } from "../board/links";
import { blank, type GrampsRecord, type Records } from "../board/records";
import { associationsOf, deriveYarn, detailsOf, evidenceOf, isPicture, isUndatedMedia, isUnproven, leadsOf, subtitleOf, titleOf, unprovenEventsOf, whatsMissing } from "../board/view";

/** The Miller case: John & Ruth's family with child Anna, their wedding (cited from
 * a source kept at a court) at Springfield, Anna's birth, and a photo of Ruth. */
function miller() {
  const start: Records = { M1: blank<GrampsRecord>("Media", { handle: "M1", gramps_id: "O1", desc: "Family portrait" }) };
  const b = new ChangeBuilder(start);
  const john = newPerson(b, { first: "John", surname: "Miller", gender: "M" });
  const ruth = newPerson(b, { first: "Ruth", surname: "Carter", gender: "F" });
  const fam = linkPartners(b, john, ruth);
  const anna = newPerson(b, { first: "Anna", surname: "Miller", gender: "F" });
  linkParentChild(b, john, anna);
  const wed = newEvent(b, "MARRIAGE", { date: blank("Date", { dateval: [14, 6, 1933, false] }) });
  addEventRef(b, fam, wed);
  const place = newPlace(b, "Springfield, Ohio");
  setEventPlace(b, wed, place);
  const source = newSource(b, "Ohio marriage records");
  const repo = newRepository(b, "Clark County Probate Court", "ARCHIVE");
  addRepoRef(b, source, repo);
  const cit = newCitation(b, source, "Vol. 92, p. 311");
  cite(b, wed, cit);
  const birth = newEvent(b, "BIRTH", { date: blank("Date", { dateval: [0, 0, 1935, false] }) });
  addEventRef(b, anna, birth);
  addMediaRef(b, ruth, "M1", [10, 10, 40, 40]);
  const records = applyChanges(start, [b.change("x")]);
  return { records, john, ruth, fam, anna, wed, place, source, repo, cit, birth };
}

describe("card titles", () => {
  it("never gives one partner the other's surname", () => {
    const start: Records = {};
    const b = new ChangeBuilder(start);
    const a = newPerson(b, { first: "John", surname: "Miller", gender: "M" });
    const c = newPerson(b, { first: "Ruth", surname: "Miller", gender: "F" });
    const d = newPerson(b, { first: "Mary Ann", surname: "", gender: "F" });
    const same = linkPartners(b, a, c);
    const none = linkPartners(b, a, d);
    const records = applyChanges(start, [b.change("x")]);
    expect(titleOf(same, records)).toBe("John & Ruth Miller");
    expect(titleOf(none, records)).toBe("John Miller & Mary Ann");
  });

  it("names each kind of record the way the board shows it", () => {
    const m = miller();
    expect(titleOf(m.john, m.records)).toBe("John Miller");
    expect(titleOf(m.fam, m.records)).toBe("John Miller & Ruth Carter");
    expect(titleOf(m.wed, m.records)).toBe("Marriage of John & Ruth");
    expect(subtitleOf(m.wed, m.records)).toBe("14 Jun 1933 · Springfield, Ohio");
    expect(titleOf(m.birth, m.records)).toBe("Birth of Anna");
    expect(subtitleOf(m.anna, m.records)).toBe("b. 1935");
    expect(titleOf(m.cit, m.records)).toBe("Vol. 92, p. 311");
    expect(subtitleOf(m.cit, m.records)).toBe("Ohio marriage records");
    expect(subtitleOf(m.repo, m.records)).toBe("Archive");
  });

  it("stamps an uncited event and pencils an undated photo", () => {
    const m = miller();
    expect(isUnproven(m.records[m.wed])).toBe(false);
    expect(isUnproven(m.records[m.birth])).toBe(true);
    expect(isUndatedMedia(m.records.M1, m.records)).toBe(true);
  });

  it("takes a photo's date from a dated event it's attached to", () => {
    const m = miller();
    const wed = { ...m.records[m.wed], media_list: [blank("MediaRef", { ref: "M1" })] };
    expect(isUndatedMedia(m.records.M1, { ...m.records, [m.wed]: wed })).toBe(false);
    const undatedWed = { ...wed, date: blank("Date", {}) };
    expect(isUndatedMedia(m.records.M1, { ...m.records, [m.wed]: undatedWed })).toBe(true);
  });

  it("tells a picture from other files", () => {
    expect(isPicture(blank<GrampsRecord>("Media", { mime: "image/jpeg" }))).toBe(true);
    expect(isPicture(blank<GrampsRecord>("Media", { mime: "application/pdf" }))).toBe(false);
  });

  it("counts a person's or family's events with no evidence, among those loaded", () => {
    const m = miller();
    expect(unprovenEventsOf(m.records[m.anna], m.records)).toEqual([m.birth]);
    expect(unprovenEventsOf(m.records[m.fam], m.records)).toEqual([]);
    expect(unprovenEventsOf(m.records[m.john], m.records)).toEqual([]);
    const { [m.birth]: _notLoaded, ...withoutBirth } = m.records;
    expect(unprovenEventsOf(m.records[m.anna], withoutBirth)).toEqual([]);
    expect(unprovenEventsOf(m.records[m.birth], m.records)).toEqual([]);
  });

  it("counts a family's or person's evidence on its own events too", () => {
    const m = miller();
    // The family itself has no citation, but its marriage is cited (#73).
    expect(evidenceOf(m.records[m.fam], m.records)).toEqual({ own: [], onEvents: [m.cit], onLinks: [], complete: true });
    expect(evidenceOf(m.records[m.anna], m.records)).toEqual({ own: [], onEvents: [], onLinks: [], complete: true });
    expect(evidenceOf(m.records[m.wed], m.records)).toEqual({ own: [m.cit], onEvents: [], onLinks: [], complete: true });
    const { [m.wed]: _notLoaded, ...withoutWed } = m.records;
    expect(evidenceOf(m.records[m.fam], withoutWed)).toEqual({ own: [], onEvents: [], onLinks: [], complete: false });
  });

  it("counts citations on a record's links: a child's link to its family, a photo", () => {
    const m = miller();
    const records = structuredClone(m.records);
    // Cite Anna's link as a child of the family, and Ruth's link to the photo.
    const childRef = (records[m.fam].child_ref_list as { ref: string; citation_list?: string[] }[]).find((c) => c.ref === m.anna)!;
    childRef.citation_list = ["C-child"];
    (records[m.ruth].media_list as { citation_list?: string[] }[])[0].citation_list = ["C-photo"];
    expect(evidenceOf(records[m.anna], records).onLinks).toEqual(["C-child"]);
    // The family sees its child link too, after its marriage citation.
    expect(evidenceOf(records[m.fam], records)).toEqual({ own: [], onEvents: [m.cit], onLinks: ["C-child"], complete: true });
    expect(evidenceOf(records[m.ruth], records).onLinks).toEqual(["C-photo"]);
    // A parent family that isn't loaded isn't counted (and doesn't claim more).
    const { [m.fam]: _notLoaded, ...withoutFam } = records;
    expect(evidenceOf(records[m.anna], withoutFam).onLinks).toEqual([]);
  });
});

describe("family group sheet", () => {
  it("lists the father, mother and every child, and counts children it can't name", () => {
    const m = miller();
    const details = detailsOf(m.fam, m.records);
    expect(details.slice(0, 3)).toEqual(["Father: John Miller", "Mother: Ruth Carter", "Children: Anna Miller"]);
    const { [m.anna]: _hidden, ...withoutAnna } = m.records;
    expect(detailsOf(m.fam, withoutAnna)[2]).toBe("Children: 1 you can't see");
  });
});

describe("yarn", () => {
  it("ties only cards that are both on the board, each family link once, coloured by kind", () => {
    const m = miller();
    const all = new Set(Object.keys(m.records));
    const yarn = deriveYarn(m.records, all);
    const labels = yarn.map((y) => `${y.label}:${y.kind}`).sort();
    expect(labels).toEqual(
      ["Birth:when", "Marriage:when", "child:kin", "evidence:evidence", "father:kin", "from:evidence", "happened at:when", "kept at:evidence", "mother:kin", "shows:other"].sort(),
    );
    expect(yarn.filter((y) => y.kind === "kin")).toHaveLength(3); // drawn from the family only
    const some = deriveYarn(m.records, new Set([m.john, m.fam, m.anna]));
    expect(some.map((y) => y.label).sort()).toEqual(["child", "father"]);
  });
});

describe("what's next", () => {
  it("lists a person's, family's and event's gaps", () => {
    const m = miller();
    // John: no birth, no parents. Anna has a birth and parents.
    expect(whatsMissing(m.records[m.john], m.records)).toEqual(["birth", "parents"]);
    expect(whatsMissing(m.records[m.anna], m.records)).toEqual([]);
    // The family has both partners and a marriage.
    expect(whatsMissing(m.records[m.fam], m.records)).toEqual([]);
    // The wedding has a date and a place; Anna's birth has no place.
    expect(whatsMissing(m.records[m.wed], m.records)).toEqual([]);
    expect(whatsMissing(m.records[m.birth], m.records)).toEqual(["place"]);
  });

  it("asks for a death only for someone born long ago", () => {
    const m = miller();
    expect(whatsMissing(m.records[m.anna], m.records, 2026)).toEqual([]);
    expect(whatsMissing(m.records[m.anna], m.records, 2045)).toEqual(["death"]);
  });

  it("doesn't call a birth missing while one of the person's events isn't loaded", () => {
    const m = miller();
    const { [m.birth]: _notLoaded, ...withoutBirth } = m.records;
    expect(whatsMissing(m.records[m.anna], withoutBirth)).toEqual([]);
  });

  it("asks for the other partner and the marriage of a family", () => {
    const start: Records = {};
    const b = new ChangeBuilder(start);
    const john = newPerson(b, { first: "John", surname: "Miller", gender: "M" });
    const child = newPerson(b, { first: "Anna", surname: "Miller", gender: "F" });
    linkParentChild(b, john, child);
    const records = applyChanges(start, [b.change("x")]);
    const fam = Object.values(records).find((r) => r._class === "Family")!;
    expect(whatsMissing(fam, records)).toEqual(["other partner", "marriage"]);
  });
});

describe("associationsOf", () => {
  it("lists a person's associations with their relationship, skipping duplicates and self", () => {
    const p = blank<GrampsRecord>("Person", {
      handle: "P1",
      person_ref_list: [
        blank("PersonRef", { ref: "P2", rel: " Godfather " }),
        blank("PersonRef", { ref: "P2", rel: "Godfather" }),
        blank("PersonRef", { ref: "P3", rel: "" }),
        blank("PersonRef", { ref: "P1", rel: "Self" }),
      ],
    });
    expect(associationsOf(p)).toEqual([{ handle: "P2", rel: "Godfather" }, { handle: "P3", rel: "" }]);
    expect(associationsOf(blank<GrampsRecord>("Family", { handle: "F1" }))).toEqual([]);
  });
});

describe("leadsOf", () => {
  it("labels a family's child by relationship only when it isn't birth to both parents", () => {
    const rel = (value: number, string = "") => ({ _class: "ChildRefType", value, string });
    const f = blank<GrampsRecord>("Family", {
      handle: "F1",
      father_handle: "D",
      mother_handle: "M",
      child_ref_list: [
        blank("ChildRef", { ref: "C1" }),
        blank("ChildRef", { ref: "C2", frel: rel(1), mrel: rel(3) }),
        blank("ChildRef", { ref: "C3", frel: rel(2), mrel: rel(2) }),
        blank("ChildRef", { ref: "C4", frel: rel(7, "Guardian"), mrel: rel(1) }),
      ],
    });
    const kids = leadsOf(f).filter((l) => l.how === "child");
    expect(kids.map((l) => l.rels)).toEqual([undefined, ["Birth", "Stepchild"], ["Adopted", "Adopted"], ["Guardian", "Birth"]]);
    const single = blank<GrampsRecord>("Family", { handle: "F2", mother_handle: "M", child_ref_list: [blank("ChildRef", { ref: "C1", frel: rel(0), mrel: rel(1) })] });
    expect(leadsOf(single).find((l) => l.how === "child")?.rels).toBeUndefined();
  });
});
