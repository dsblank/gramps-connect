import { describe, expect, it } from "vitest";
import { pasteDrafts } from "../citationPasteSave";

const ORIGINAL = "England and Wales Census, 1881, database with images, FamilySearch, John Smith household, RG11/4321.";
const parts = new Map([
  ["source:title", "England and Wales Census, 1881"],
  ["source:attr:Medium", "database with images"],
  ["repo:name", "FamilySearch"],
  ["citation:attr:Item", "John Smith household"],
  ["citation:page", "RG11/4321"],
]);
const attrs = (list: unknown) => Object.fromEntries((list as { type: string; value: string }[]).map((a) => [a.type, a.value]));

describe("pasteDrafts", () => {
  it("makes a new source, its repository and the citation", () => {
    const d = pasteDrafts(ORIGINAL, parts, null);
    expect(d.source).toMatchObject({ title: "England and Wales Census, 1881" });
    expect(attrs(d.source!.attribute_list)).toEqual({ Medium: "database with images" });
    expect(d.repository).toMatchObject({ _class: "Repository", name: "FamilySearch" });
    expect(d.source!.reporef_list).toEqual([expect.objectContaining({ ref: d.repository!.handle })]);
    expect(d.citation.page).toBe("RG11/4321");
    expect(d.citation.source_handle).toBeUndefined();
    // The pasted text is kept on the citation, as where its parts came from.
    expect(attrs(d.citation.attribute_list)).toEqual({ Item: "John Smith household", "Citation text": ORIGINAL });
  });
  it("uses an existing source and leaves it alone", () => {
    const d = pasteDrafts(ORIGINAL, parts, { handle: "S1", grampsId: "S0003", title: "England and Wales Census, 1881" });
    expect(d.source).toBeNull();
    expect(d.repository).toBeNull();
    expect(d.citation.source_handle).toBe("S1");
  });
  it("links the new source to a repository already in the tree", () => {
    const d = pasteDrafts(ORIGINAL, parts, null, { handle: "R7", grampsId: "R0007", name: "FamilySearch" });
    expect(d.repository).toBeNull();
    expect(d.source!.reporef_list).toEqual([expect.objectContaining({ ref: "R7" })]);
  });
  it("has no repository without a website or archive", () => {
    const d = pasteDrafts("Smith family Bible, page 3", new Map([["source:title", "Smith family Bible"], ["citation:page", "page 3"]]), null);
    expect(d.repository).toBeNull();
    expect(d.source!.reporef_list).toBeUndefined();
  });
});
