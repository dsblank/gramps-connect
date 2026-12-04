import { describe, expect, it } from "vitest";
import { blank, type GrampsRecord } from "../board/records";
import { STARTER_TEMPLATES } from "../citationTemplateSyntax";
import { partTarget, partKey, recordsFromParts, SITE_TEMPLATES } from "../citationPaste";
import {
  addMark,
  guessMarks,
  marksForParts,
  partsOfMarks,
  partsOfRecords,
  partSide,
  relabelMark,
  type Mark,
} from "../citationMarks";

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

const templates = [...SITE_TEMPLATES, ...STARTER_TEMPLATES];
const marked = (text: string, marks: Mark[]) => Object.fromEntries(marks.map((m) => [m.part, text.slice(m.start, m.end)]));

describe("part keys", () => {
  it("round-trip through targets", () => {
    for (const key of ["source:title", "source:attr:Medium", "repo:name", "repo:call", "citation:page", "citation:date", "citation:attr:URL"]) {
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
