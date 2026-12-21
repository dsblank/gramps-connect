// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { parseDate } from "@gramps-connect/gramps-date";
import {
  AS_PASTED,
  SAME_AS_SOURCE,
  citationFormatRequest,
  citationTemplateValue,
  formatCitationText,
  formatSourceText,
  formattedCitationLines,
  pastedCitationText,
  sourceMediaType,
  withPastedCitationText,
} from "../citationFormat";
import { formatDisplayDate } from "../placeIndex";

// Expected strings follow gramps/plugins/cite/legacy.py and addons-source's
// CiteEnhanced/citeenhanced.py with English (untranslated) separators.
describe("formatSourceText", () => {
  const source = { author: "Smith, John", title: "Parish Registers", pubinfo: "London, 1890", abbrev: "PR" };

  it("writes Legacy as author, quoted title, publication info, (abbreviation)", () => {
    expect(formatSourceText("legacy", source)).toBe('Smith, John, "Parish Registers", London, 1890, (PR)');
  });

  it("skips empty fields without leaving stray separators", () => {
    expect(formatSourceText("legacy", { title: "Census" })).toBe('"Census"');
    expect(formatSourceText("legacy", {})).toBe("");
    expect(formatSourceText("legacy", null)).toBe("");
  });

  it("ignores the repository for Legacy", () => {
    expect(formatSourceText("legacy", { title: "Census" }, { name: "Archive", callNumber: "A1" })).toBe('"Census"');
  });

  it("starts Enhanced with the repository and call number", () => {
    expect(formatSourceText("enhanced", { title: "Census" }, { name: "Archive", callNumber: "A1" })).toBe('Archive [A1], "Census"');
    expect(formatSourceText("enhanced", { title: "Census" }, { name: "Archive" })).toBe('Archive, "Census"');
    expect(formatSourceText("enhanced", { title: "Census" }, null)).toBe('"Census"');
    expect(formatSourceText("enhanced", { title: "Census" }, { name: "" })).toBe('"Census"');
  });
});

describe("formatCitationText", () => {
  it("writes page - date, or whichever one exists", () => {
    const date = parseDate("1890-05-01", { locale: "en" });
    const shown = formatDisplayDate(date);
    expect(shown).not.toBe("");
    expect(formatCitationText({ page: "p. 12", date, confidence: 2 })).toBe(`p. 12 - ${shown}`);
    expect(formatCitationText({ date, confidence: 2 })).toBe(shown);
    expect(formatCitationText({ page: "p. 12", confidence: 2 })).toBe("p. 12");
  });

  it("adds the confidence only when it isn't Normal", () => {
    expect(formatCitationText({ page: "p. 12", confidence: 4 })).toBe("p. 12 [Very High]");
    expect(formatCitationText({ page: "p. 12", confidence: 0 })).toBe("p. 12 [Very Low]");
    expect(formatCitationText({ page: "p. 12" })).toBe("p. 12");
  });
});

describe("pasted citation text", () => {
  const other = { _class: "SrcAttribute", type: "Note", value: "x", private: false };

  it("reads the Citation text attribute, trimmed", () => {
    expect(pastedCitationText([other, { type: "Citation text", value: "  Pasted.  " }])).toBe("Pasted.");
    expect(pastedCitationText([other])).toBe("");
    expect(pastedCitationText(undefined)).toBe("");
  });

  it("adds, replaces and removes it, leaving other attributes alone", () => {
    const added = withPastedCitationText([other], "New");
    expect(added).toEqual([other, { _class: "SrcAttribute", type: "Citation text", value: "New", private: false }]);
    const replaced = withPastedCitationText(added, " Newer ");
    expect(replaced).toEqual([other, { _class: "SrcAttribute", type: "Citation text", value: "Newer", private: false }]);
    expect(withPastedCitationText(replaced, "  ")).toEqual([other]);
    expect(withPastedCitationText([other], "")).toEqual([other]);
  });
});

describe("formattedCitationLines", () => {
  it("drops empty lines", () => {
    expect(formattedCitationLines("legacy", { page: "p. 3", confidence: 2 }, { title: "T" })).toEqual(['"T"', "p. 3"]);
    expect(formattedCitationLines("legacy", { confidence: 2 }, { title: "T" })).toEqual(['"T"']);
    expect(formattedCitationLines("legacy", null, null)).toEqual([]);
  });
});

describe("citationFormatRequest", () => {
  const attrs = (o: Record<string, string>) => Object.entries(o).map(([type, value]) => ({ type, value }));
  const source = attrs({ "Citation template": "Find a Grave" });

  it("shows pasted text when the citation has no format of its own", () => {
    expect(citationFormatRequest(attrs({ "Citation text": "As the site wrote it" }), source)).toEqual({
      pasted: "As the site wrote it", requested: "Find a Grave", citationAsks: AS_PASTED, sourceAsks: "Find a Grave",
    });
  });
  it("shows pasted text when asked to", () => {
    expect(citationFormatRequest(attrs({ "Citation text": "Text", "Citation template": "as pasted" }), source).pasted).toBe("Text");
  });
  it("follows its source when asked to, keeping the text", () => {
    const r = citationFormatRequest(attrs({ "Citation text": "Text", "Citation template": SAME_AS_SOURCE }), source);
    expect(r).toEqual({ pasted: "", requested: "Find a Grave", citationAsks: "", sourceAsks: "Find a Grave" });
  });
  it("uses its own format over the pasted text", () => {
    const r = citationFormatRequest(attrs({ "Citation text": "Text", "Citation template": "Enhanced" }), source);
    expect(r).toMatchObject({ pasted: "", requested: "Enhanced", citationAsks: "Enhanced" });
  });
  it("with no pasted text, \"As pasted\" falls back to the source's format", () => {
    expect(citationFormatRequest(attrs({ "Citation template": AS_PASTED }), source)).toMatchObject({ pasted: "", requested: "Find a Grave" });
  });
  it("a citation with neither follows its source", () => {
    expect(citationFormatRequest([], source)).toMatchObject({ pasted: "", requested: "Find a Grave", citationAsks: "" });
  });
});

describe("citationTemplateValue", () => {
  it("stores what makes the choice come back the same", () => {
    expect(citationTemplateValue(AS_PASTED, true)).toBe("");
    expect(citationTemplateValue("", true)).toBe(SAME_AS_SOURCE);
    expect(citationTemplateValue("", false)).toBe("");
    expect(citationTemplateValue("Enhanced", true)).toBe("Enhanced");
    for (const [asks, has] of [[AS_PASTED, true], ["", true], ["", false], ["Enhanced", true]] as const) {
      const own = citationTemplateValue(asks, has);
      const list = [...(has ? [{ type: "Citation text", value: "Text" }] : []), ...(own ? [{ type: "Citation template", value: own }] : [])];
      expect(citationFormatRequest(list, []).citationAsks).toBe(asks);
    }
  });
});

describe("sourceMediaType", () => {
  it("reads the first repository reference's media type, from the REST API or as stored", () => {
    expect(sourceMediaType({ reporef_list: [{ media_type: "Newspaper" }, { media_type: "Book" }] })).toBe("Newspaper");
    expect(sourceMediaType({ reporef_list: [{ media_type: { _class: "SourceMediaType", value: 10, string: "" } }] })).toBe("Newspaper");
    expect(sourceMediaType({ reporef_list: [{ media_type: { _class: "SourceMediaType", value: 0, string: "Probate file" } }] })).toBe("Probate file");
  });

  it("is empty with no repository, or an Unknown type", () => {
    expect(sourceMediaType({ reporef_list: [] })).toBe("");
    expect(sourceMediaType({})).toBe("");
    expect(sourceMediaType(null)).toBe("");
    expect(sourceMediaType({ reporef_list: [{ media_type: { value: -1, string: "" } }] })).toBe("");
    expect(sourceMediaType({ reporef_list: [{ media_type: "Unknown" }] })).toBe("");
  });
});
