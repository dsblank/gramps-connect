import { describe, expect, it } from "vitest";
import { boardCitationText, citationLinesText, citationTextNeeds } from "../board/citationText";
import { normalizeDisplaySettings } from "../displaySettings";
import { blank, type GrampsRecord, type Records } from "../board/records";

const attr = (type: string, value: string) => ({ _class: "SrcAttribute", type: { _class: "SrcAttributeType", value: 0, string: type }, value, private: false });

function fixture(): Records {
  const repo = blank("Repository", { handle: "R1", name: "County Archive" }) as unknown as GrampsRecord;
  const source = blank("Source", {
    handle: "S1",
    title: "Parish register",
    author: "St Mary's",
    reporef_list: [{ _class: "RepoRef", ref: "R1", call_number: "PR/12" }],
  }) as unknown as GrampsRecord;
  const citation = blank("Citation", { handle: "C1", source_handle: "S1", page: "p. 14" }) as unknown as GrampsRecord;
  return { R1: repo, S1: source, C1: citation };
}

const text = (records: Records, base: Records, formatter = "legacy", templates: { id: string; name: string; source: string; citation: string }[] = []) =>
  boardCitationText("C1", records, base, normalizeDisplaySettings({ citation: { formatter, templates } }));

describe("boardCitationText", () => {
  it("writes the tree's built-in format from the board's records", () => {
    const records = fixture();
    const legacy = text(records, records);
    expect(legacy?.kind).toBe("written");
    expect(citationLinesText(legacy!.lines)).toEqual(['St Mary\'s, "Parish register"', "p. 14"]);
    const enhanced = text(records, records, "enhanced");
    expect(citationLinesText(enhanced!.lines)[0]).toBe('County Archive [PR/12], St Mary\'s, "Parish register"');
  });

  it("shows unsaved board edits in a built-in format", () => {
    const base = fixture();
    const records = { ...base, C1: { ...base.C1, page: "p. 15" } };
    expect(citationLinesText(text(records, base)!.lines)[1]).toBe("p. 15");
  });

  it("prefers the citation's manual text", () => {
    const records = fixture();
    records.C1 = { ...records.C1, attribute_list: [attr("Citation text", "Typed by hand")] };
    expect(text(records, records)).toEqual({ kind: "manual", lines: [[{ text: "Typed by hand" }]] });
  });

  it("follows the source's chosen format", () => {
    const records = fixture();
    records.S1 = { ...records.S1, attribute_list: [attr("Citation template", "Enhanced")] };
    expect(citationLinesText(text(records, records)!.lines)[0]).toMatch(/^County Archive/);
  });

  it("writes a tree template in memory, unsaved edits and all", () => {
    const tpl = { id: "t1", name: "Mine", source: "`title`[; `repositories[0].name`]", citation: "`page`[ (`source.author`)]" };
    const base = fixture();
    const records = { ...base, C1: { ...base.C1, page: "p. 15" } };
    const written = text(records, base, "t1", [tpl]);
    expect(written?.kind).toBe("written");
    expect(citationLinesText(written!.lines)).toEqual(["Parish register; County Archive", "p. 15 (St Mary's)"]);
  });

  it("asks the server for a template it can't write in memory, only while the citation and source are saved as shown", () => {
    const tpl = { id: "t1", name: "Mine", source: "`title`", citation: "`len(attribute_list)`" };
    const base = fixture();
    const saved = text(base, base, "t1", [tpl]);
    expect(saved).toMatchObject({ kind: "template", saved: true, source: "S1", template: tpl });
    // Legacy stands in until the server's text arrives.
    expect(citationLinesText(saved!.lines)).toEqual(['St Mary\'s, "Parish register"', "p. 14"]);

    const editedSource = { ...base, S1: { ...base.S1, title: "Register" } };
    expect(text(editedSource, base, "t1", [tpl])).toMatchObject({ kind: "template", saved: false });
    const draft = fixture();
    expect(text(draft, {}, "t1", [tpl])).toMatchObject({ kind: "template", saved: false });
  });

  it("isn't for other records", () => {
    const records = fixture();
    expect(boardCitationText("S1", records, records, normalizeDisplaySettings({}))).toBeNull();
  });
});

describe("citationTextNeeds", () => {
  it("names the source and its first repository", () => {
    const records = fixture();
    expect(citationTextNeeds(records.C1, records)).toEqual({ source: "S1", repository: "R1" });
    expect(citationTextNeeds(records.C1, { C1: records.C1 })).toEqual({ source: "S1", repository: null });
  });
});
