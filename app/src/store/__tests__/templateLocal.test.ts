import { describe, expect, it } from "vitest";
import vocabulary from "../../data/goqlVocabulary.json";
import { blank, type GrampsRecord, type Records } from "../board/records";
import { STARTER_TEMPLATES } from "../citationTemplateSyntax";
import { COLLECTIONS, evaluatePath, parsePath, RELATIONSHIPS, renderTemplateLocal, SERVER_ONLY, templateLines } from "../templateLocal";

const attr = (name: string, value: string, code = 0) => blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: code, string: name }, value });
const records: Records = {
  R1: blank<GrampsRecord>("Repository", { handle: "R1", name: "Ohio History Connection" }),
  S1: blank<GrampsRecord>("Source", {
    handle: "S1", title: "1900 census", author: "US Census Bureau",
    attribute_list: [attr("Place", "Ohio"), attr("Original", "NARA T623")],
    reporef_list: [blank("RepoRef", { ref: "R1", call_number: "T623-1234" })],
  }),
  C1: blank<GrampsRecord>("Citation", {
    handle: "C1", source_handle: "S1", page: "sheet 4",
    attribute_list: [attr("Item", "Brady household"), attr("Film", "1241234"), attr("Film", "second")],
  }),
  P1: blank<GrampsRecord>("Person", {
    handle: "P1",
    attribute_list: [blank("Attribute", { type: { _class: "AttributeType", value: 15, string: "" }, value: "Farmer" })],
  }),
};
const lookup = (h: string) => records[h];
const value = (expr: string, h = "C1") => {
  const r = evaluatePath(expr, records[h], lookup);
  return "value" in r ? r.value : r;
};

describe("template expressions in memory", () => {
  it("reads fields, indexes and entries by type", () => {
    expect(value("page")).toBe("sheet 4");
    expect(value("attribute_list['Film'].value")).toBe("1241234");
    expect(value('attribute_list["Item"].value')).toBe("Brady household");
    expect(value("attribute_list[1].value")).toBe("1241234");
    expect(value("attribute_list[9].value")).toBeNull();
    expect(value("attribute_list['Nope'].value")).toBeNull();
  });

  it("matches a built-in type by its name, as GOQL does", () => {
    expect(value("attribute_list['Occupation'].value", "P1")).toBe("Farmer");
  });

  it("follows relationships and collections", () => {
    expect(value("source.title")).toBe("1900 census");
    expect(value("source.attribute_list['Original'].value")).toBe("NARA T623");
    expect(value("source.repositories[0].name")).toBe("Ohio History Connection");
    expect(value("repositories[0].name", "S1")).toBe("Ohio History Connection");
    expect(value("repositories[1].name", "S1")).toBeNull();
    expect(value("reporef_list[0].call_number", "S1")).toBe("T623-1234");
  });

  it("says when a record it needs isn't in memory, or the expression is more than a path", () => {
    const partial: Records = { C1: records.C1 };
    expect(evaluatePath("source.title", records.C1, (h) => partial[h])).toEqual({ reason: "missing", handle: "S1" });
    expect(evaluatePath("len(attribute_list)", records.C1, lookup)).toEqual({ reason: "unsupported" });
    expect(evaluatePath("page == 'x'", records.C1, lookup)).toEqual({ reason: "unsupported" });
    expect(evaluatePath("backlinks['Person'][0].gramps_id", records.C1, lookup)).toEqual({ reason: "unsupported" });
    expect(parsePath(".page")).toBeNull();
    expect(parsePath("source title")).toBeNull();
  });

  it("writes out the starter templates", () => {
    const archive = STARTER_TEMPLATES.find((s) => s.name === "Archive record")!;
    const text = (runs: { text: string }[] | null) => runs?.map((r) => r.text).join("");
    expect(text(renderTemplateLocal(archive.source, records.S1, lookup))).toBe("1900 census, Ohio; Ohio History Connection, T623-1234");
    expect(text(renderTemplateLocal(archive.citation, records.C1, lookup))).toBe("Brady household, sheet 4; microfilm 1241234");
    expect(renderTemplateLocal("`len(attribute_list)`", records.C1, lookup)).toBeNull();
  });

  it("writes a template's two lines, or leaves it to the server when a record isn't here", () => {
    const tpl = { source: "`title`", citation: "`page`[ (`source.author`)]" };
    const text = (lines: { text: string }[][] | null) => lines?.map((l) => l.map((r) => r.text).join(""));
    expect(text(templateLines(tpl, { source: "S1", citation: "C1" }, lookup))).toEqual(["1900 census", "sheet 4 (US Census Bureau)"]);
    expect(text(templateLines(tpl, { source: null, citation: "C1" }, lookup))).toEqual(["sheet 4 (US Census Bureau)"]);
    expect(templateLines(tpl, { source: "S1", citation: "C9" }, lookup)).toBeNull();
    expect(templateLines(tpl, { source: "S1", citation: "C1" }, (h) => (h === "S1" ? undefined : records[h]))).toBeNull();
  });

  it("knows every relationship and collection GOQL has, with the same targets", () => {
    const vocabs = (vocabulary as { vocabularies: Record<string, { relationships: Record<string, string>; collections: Record<string, string | null> }> }).vocabularies;
    for (const [cls, v] of Object.entries(vocabs)) {
      const rels = Object.fromEntries(Object.entries(RELATIONSHIPS[cls] ?? {}).map(([n, r]) => [n, r.target]));
      expect(rels, cls).toEqual(v.relationships);
      const cols = Object.fromEntries(Object.entries(COLLECTIONS[cls] ?? {}).map(([n, c]) => [n, c.target]));
      const goql = Object.fromEntries(Object.entries(v.collections).filter(([n]) => !SERVER_ONLY.has(n)));
      expect(cols, cls).toEqual(goql);
    }
  });
});
