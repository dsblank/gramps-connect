import { describe, expect, it } from "vitest";
import { blank, type GrampsRecord } from "../board/records";
import { leftoversIn } from "../citationLeftovers";
import { ENHANCED_TEMPLATE, LEGACY_TEMPLATE, linesToText } from "../citationTemplateSyntax";
import { BUILTIN_TEMPLATES } from "../displaySettings";
import { templateLines } from "../templateLocal";

const attr = (name: string, value: string) => blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });

describe("leftoversIn", () => {
  it("finds what a missing value leaves", () => {
    expect(leftoversIn(", memorial page for , Find a Grave Memorial ID 12")).toHaveLength(2);
    expect(leftoversIn("Smith ()")).toContain("empty brackets or quotes");
    expect(leftoversIn("Book, p. 12 (https://example.org : accessed 4 May 2024)")).toEqual([]);
  });
});

describe("the built-in formats", () => {
  // Records with every field, and with only a few: a missing value must
  // take its words and separators with it.
  const shapes: [string, Record<string, GrampsRecord>][] = [
    ["title and page", {
      S: blank<GrampsRecord>("Source", { handle: "S", title: "Parish register" }),
      C: blank<GrampsRecord>("Citation", { handle: "C", source_handle: "S", page: "folio 12" }),
    }],
    ["title only", {
      S: blank<GrampsRecord>("Source", { handle: "S", title: "Parish register" }),
      C: blank<GrampsRecord>("Citation", { handle: "C", source_handle: "S" }),
    }],
    ["page and web address", {
      S: blank<GrampsRecord>("Source", { handle: "S", title: "Parish register" }),
      C: blank<GrampsRecord>("Citation", { handle: "C", source_handle: "S", page: "folio 12", attribute_list: [attr("URL", "https://example.org/12")] }),
    }],
  ];
  for (const fmt of [{ name: "Legacy", ...LEGACY_TEMPLATE }, { name: "Enhanced", ...ENHANCED_TEMPLATE }, ...BUILTIN_TEMPLATES]) {
    it(`${fmt.name} leaves nothing behind when a value is missing`, () => {
      for (const [shape, recs] of shapes) {
        const lines = (templateLines(fmt, { source: "S", citation: "C" }, (h) => recs[h]) ?? []).map((l) => linesToText([l]));
        for (const line of lines) expect({ shape, line, leftovers: leftoversIn(line) }).toEqual({ shape, line, leftovers: [] });
      }
    });
  }
});
