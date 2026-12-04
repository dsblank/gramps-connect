import { describe, expect, it } from "vitest";
import { applyChanges, ChangeBuilder } from "../board/changes";
import { applyDetails, detailFields, formatChoices, leadFormat } from "../board/citationDetails";
import { blank, type GrampsRecord, type Records } from "../board/records";
import { STARTER_TEMPLATES } from "../citationTemplateSyntax";
import type { DisplaySettings } from "../displaySettings";

const archive = STARTER_TEMPLATES.find((s) => s.name === "Archive record")!;
const online = STARTER_TEMPLATES.find((s) => s.name === "Online record")!;
const settings = (formatter: string): DisplaySettings =>
  ({ citation: { formatter, templates: [{ id: "t1", ...archive }, { id: "t2", ...online }] } }) as unknown as DisplaySettings;
const keys = (fs: { on: string; key: string }[]) => fs.map((f) => `${f.on}:${f.key}`);

describe("the details a citation format asks for", () => {
  it("reads attributes and fields from a template, source first, each once", () => {
    expect(keys(detailFields(archive))).toEqual(["source:attr:Place", "citation:attr:Item", "citation:field:page", "citation:field:date", "citation:attr:Film"]);
  });

  it("puts the citation line's source.… on the source", () => {
    expect(keys(detailFields(online))).toContain("source:attr:Original");
    expect(keys(detailFields(online))).toContain("source:attr:Medium");
  });

  it("follows the tree's format, a source's own, or one chosen", () => {
    expect(leadFormat(settings("t1"), null).name).toBe("Archive record");
    expect(leadFormat(settings("legacy"), null)).toMatchObject({ name: null });
    expect(keys(leadFormat(settings("legacy"), null).fields)).toEqual(["source:field:author", "source:field:pubinfo", "source:field:abbrev", "citation:field:page", "citation:field:date"]);
    expect(leadFormat(settings("legacy"), null, "online record").name).toBe("Online record");
    const source = blank<GrampsRecord>("Source", { handle: "S1", attribute_list: [{ type: { _class: "SrcAttributeType", value: 0, string: "Citation template" }, value: "Online record" }] });
    expect(leadFormat(settings("t1"), source).name).toBe("Online record");
    // The tree's own first, then the built-in ones it hasn't its own copy of.
    const choices = formatChoices(settings("legacy"));
    expect(choices.slice(0, 2)).toEqual(["Archive record", "Online record"]);
    expect(choices).toContain("Find a Grave");
    expect(choices.filter((c) => c === "Online record")).toHaveLength(1);
  });

  it("writes them on the new source and citation, and names a chosen format", () => {
    const records: Records = {
      S1: blank<GrampsRecord>("Source", { handle: "S1" }),
      C1: blank<GrampsRecord>("Citation", { handle: "C1", source_handle: "S1" }),
    };
    const b = new ChangeBuilder(records);
    const date = { _class: "Date", year: 1900 } as Record<string, unknown>;
    applyDetails(b, { source: "S1", citation: "C1" }, [
      { on: "source", key: "attr:Place", value: " Ohio " },
      { on: "source", key: "field:author", value: "US Census Bureau" },
      { on: "citation", key: "attr:Film", value: "1241234" },
      { on: "citation", key: "field:date", value: "1900", date },
      { on: "citation", key: "attr:Item", value: "  " },
    ], "Archive record");
    const after = applyChanges(records, [b.change("x")]);
    const attrs = (r: GrampsRecord) => ((r.attribute_list ?? []) as { type: { string: string }; value: string }[]).map((a) => `${a.type.string}=${a.value}`);
    expect(attrs(after.S1)).toEqual(["Place=Ohio", "Citation template=Archive record"]);
    expect(after.S1.author).toBe("US Census Bureau");
    expect(attrs(after.C1)).toEqual(["Film=1241234"]);
    expect(after.C1.date).toEqual(date);
  });

  it("leaves an existing source alone", () => {
    const records: Records = { C1: blank<GrampsRecord>("Citation", { handle: "C1" }) };
    const b = new ChangeBuilder(records);
    applyDetails(b, { source: null, citation: "C1" }, [{ on: "source", key: "attr:Place", value: "Ohio" }]);
    expect(b.change("x").steps).toEqual([]);
  });
});
