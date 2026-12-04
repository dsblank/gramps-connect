import { describe, expect, it } from "vitest";
import { blank, type GrampsRecord } from "../board/records";
import { STARTER_TEMPLATES } from "../citationTemplateSyntax";
import { partTarget, partKey, recordsFromParts, SITE_TEMPLATES } from "../citationPaste";
import {
  addMark,
  guessAll,
  guessMarks,
  marksForParts,
  partsOfMarks,
  partsOfRecords,
  partSide,
  relabelMark,
  shiftMarks,
  type Mark,
  type Guess,
  coverageLabel,
  groupGuesses,
} from "../citationMarks";

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

const templates = [...SITE_TEMPLATES, ...STARTER_TEMPLATES];
const marked = (text: string, marks: Mark[]) => Object.fromEntries(marks.map((m) => [m.part, text.slice(m.start, m.end)]));

describe("part keys", () => {
  it("round-trip through targets", () => {
    for (const key of ["source:title", "source:attr:Medium", "repo:name", "repo:call", "citation:page", "citation:date", "citation:confidence", "citation:attr:URL"]) {
      expect(partKey(partTarget(key)!)).toBe(key);
    }
    expect(partTarget("source:page")).toBeNull();
    expect(partTarget("citation:title")).toBeNull();
  });
  it("sides", () => {
    expect(partSide("repo:name")).toBe("source");
    expect(partSide("source:attr:Original")).toBe("source");
    expect(partSide("citation:attr:Original")).toBe("citation");
  });
});

describe("guessMarks", () => {
  it("marks a Find a Grave citation with high confidence", () => {
    const g = guessMarks(FIND_A_GRAVE, templates)!;
    expect(g.name).toBe("Find a Grave");
    expect(g.confidence).toBe("high");
    expect(marked(FIND_A_GRAVE, g.marks)).toEqual({
      "source:title": "Find a Grave",
      "source:attr:Medium": "database and images",
      "citation:attr:URL": "https://www.findagrave.com/memorial/229749789/samuel-etter",
      "citation:attr:Accessed": "26 Nov 2026",
      "citation:attr:Item": "Samuel Etter (2 Jan 1758–15 Jan 1840)",
      // The memorial number inside the web address is skipped.
      "citation:page": "229749789",
      "citation:attr:Original": "Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA",
      "citation:attr:Contributor": "Mosslady (contributor 48895586)",
    });
    const page = g.marks.find((m) => m.part === "citation:page")!;
    expect(page.start).toBeGreaterThan(FIND_A_GRAVE.indexOf("Memorial ID"));
  });
  it("leaves text it doesn't recognise unmarked", () => {
    expect(guessMarks("Letter from Aunt May to my mother, 1952, in the family box.", templates)).toBeNull();
  });
});

describe("editing marks", () => {
  const text = "Smith family Bible, page 3";
  it("adds a mark, trimming spaces and replacing what it overlaps", () => {
    let marks = addMark(text, [], 0, 19, "source:title");
    expect(marked(text, marks)).toEqual({ "source:title": "Smith family Bible" });
    marks = addMark(text, marks, 19, 26, "citation:page");
    expect(marked(text, marks)).toEqual({ "source:title": "Smith family Bible", "citation:page": "page 3" });
    marks = addMark(text, marks, 6, 12, "citation:attr:Item");
    expect(marked(text, marks)).toEqual({ "citation:attr:Item": "family", "citation:page": "page 3" });
  });
  it("a part has one value: marking it again moves it", () => {
    let marks = addMark(text, [], 0, 5, "source:title");
    marks = addMark(text, marks, 6, 12, "source:title");
    expect(marked(text, marks)).toEqual({ "source:title": "family" });
  });
  it("relabels and removes", () => {
    let marks = addMark(text, [], 0, 18, "source:title");
    marks = addMark(text, marks, 20, 26, "citation:page");
    marks = relabelMark(marks, 0, "citation:page");
    expect(marked(text, marks)).toEqual({ "citation:page": "Smith family Bible" });
    expect(relabelMark(marks, 0, null)).toEqual([]);
  });
});

describe("marking saved records again", () => {
  it("finds every saved part in the original text", () => {
    const g = guessMarks(FIND_A_GRAVE, templates)!;
    const parts = partsOfMarks(FIND_A_GRAVE, g.marks);
    const { source, citation, repository } = recordsFromParts(parts);
    const again = marksForParts(FIND_A_GRAVE, partsOfRecords(source, citation, repository));
    expect(again).toEqual(g.marks);
  });
  it("ignores the citation text and template settings", () => {
    const attr = (name: string, value: string) =>
      blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });
    const citation = blank<GrampsRecord>("Citation", {
      page: "12",
      attribute_list: [attr("Citation text", "Book, page 12"), attr("Citation template", "Book")],
    });
    expect([...partsOfRecords(null, citation, null)]).toEqual([["citation:page", "12"]]);
  });
});

describe("shiftMarks", () => {
  const text = "Smith family Bible, page 3";
  const marks: Mark[] = [
    { start: 0, end: 18, part: "source:title" },
    { start: 20, end: 26, part: "citation:page" },
  ];
  // The cursor ends after the typed text, which is where the edit was.
  const after = (next: string, caret?: number) => marked(next, shiftMarks(text, next, marks, caret));
  it("moves marks after an edit and keeps marks before it", () => {
    expect(after("Smith family Bible, see page 3")).toEqual({ "source:title": "Smith family Bible", "citation:page": "page 3" });
  });
  it("grows or shrinks the mark an edit is inside of", () => {
    expect(after("Smith Family Holy Bible, page 3")).toEqual({ "source:title": "Smith Family Holy Bible", "citation:page": "page 3" });
    expect(after("Smith Bible, page 3")).toEqual({ "source:title": "Smith Bible", "citation:page": "page 3" });
  });
  it("leaves a mark alone when typing right after it, and moves it when typing right before it", () => {
    expect(after("Smith family Bible (KJV), page 3")).toEqual({ "source:title": "Smith family Bible", "citation:page": "page 3" });
    expect(after("Smith family Bible, p. page 3", 23)).toEqual({ "source:title": "Smith family Bible", "citation:page": "page 3" });
  });
  it("without the cursor, takes the longest unchanged start", () => {
    expect(after("Smith family Bible, p. page 3")).toEqual({ "source:title": "Smith family Bible", "citation:page": "p. page 3" });
  });
  it("drops a mark the edit cuts across, or deletes", () => {
    expect(after("Smith family page 3")).toEqual({ "citation:page": "page 3" });
    expect(after(", page 3")).toEqual({ "citation:page": "page 3" });
  });
});

describe("guessAll", () => {
  it("lists each format that fits once, best first", () => {
    const copy = { ...SITE_TEMPLATES[0], name: "My Find a Grave" };
    const all = guessAll(FIND_A_GRAVE, [...templates, copy]);
    // The generic starters recognise too little of it to be offered.
    expect(all.map((g) => g.name)).toEqual(["Find a Grave", "My Find a Grave"]);
    expect(all[1].marks).toEqual(all[0].marks);
    expect(guessMarks(FIND_A_GRAVE, templates)?.name).toBe("Find a Grave");
  });
});

describe("groupGuesses", () => {
  const g = (name: string, coverage: number, values = name, ties = 1) => ({ name, reading: { coverage, ties, values: new Map([["x", values]]) } }) as unknown as Guess;
  it("recognises the best only when it is well ahead of the next", () => {
    // FamilySearch's own Copy Citation: 10% against 1.6%.
    expect(groupGuesses([g("FamilySearch", 0.102), g("Archive record", 0.016)], 0.05, 3, "legacy").recognised.map((x) => x.name)).toEqual(["FamilySearch"]);
    // Online record fitting a Wikipedia citation loosely: 10% against 8%.
    expect(groupGuesses([g("Online record", 0.101), g("Newspaper", 0.079)], 0.05, 3, "legacy").recognised).toEqual([]);
    // Split several equally good ways: a guess.
    expect(groupGuesses([g("Online record", 0.07, "x", 17), g("Book", 0.01)], 0.05, 3, "legacy").recognised).toEqual([]);
    // Too little of the text, however far ahead.
    expect(groupGuesses([g("Archive record", 0.04)], 0.05, 3, "legacy").recognised).toEqual([]);
  });
  it("doesn't count a template that reads the text the same way as a rival", () => {
    const groups = groupGuesses([g("FamilySearch", 0.1, "same"), g("My FamilySearch", 0.1, "same"), g("Book", 0.01)], 0.05, 3, "legacy");
    expect(groups.recognised.map((x) => x.name)).toEqual(["FamilySearch"]);
  });
  it("puts the tree's own template first among the rest", () => {
    const { alsoFits } = groupGuesses([g("Enhanced", 0.06), g("Legacy", 0.05)], 0.05, 3, "legacy");
    expect(alsoFits.map((x) => x.name)).toEqual(["Legacy", "Enhanced"]);
    expect(coverageLabel(alsoFits[1])).toBe("6%");
  });
});
