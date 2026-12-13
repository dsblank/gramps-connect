import { describe, expect, it, vi } from "vitest";

const fetched = vi.hoisted(() => ({ handles: [] as string[], where: "" }));
vi.mock("../api", async (orig) => ({
  ...(await orig<object>()),
  fetchPage: vi.fn(async (_view: unknown, _token: string, _after: unknown, _count: boolean, where: string) => {
    fetched.where = where;
    return { page: { items: fetched.handles.map((handle) => ({ handle })) }, totalCount: null };
  }),
}));
const stored = vi.hoisted(() => ({ records: {} as Record<string, Record<string, unknown>> }));
vi.mock("../board/records", async (orig) => ({
  ...(await orig<object>()),
  loadRecords: vi.fn(async (_cls: string, handles: string[]) =>
    Object.fromEntries(handles.filter((h) => stored.records[h]).map((h) => [h, stored.records[h]])),
  ),
}));
vi.mock("../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true }));

import { blank } from "../board/records";
import { applyLayout, findEarlierLayout, learnLayout, pieces } from "../citationLayout";
import { marksForParts, partsOfMarks } from "../citationMarks";
import type { PartKey } from "../citationPaste";

// Issue #125: two birth certificates copied from the Drents Archief.
const FIRST =
  "Drents Archief, Assen, access number 1100.18, inventory number 1862, Birth Register Odoorn 1862, act 80, birth certificate of Anna Maria Veenker";
const NEXT =
  "Drents Archief, Assen, access number 1100.18, inventory number 1864, Birth Register Odoorn 1864, act 77, birth certificate of Jan Veenker";
const FIRST_PARTS = new Map<PartKey, string>([
  ["repo:name", "Drents Archief, Assen"],
  ["repo:call", "access number 1100.18, inventory number 1862"],
  ["source:title", "Birth Register Odoorn 1862"],
  ["citation:page", "act 80"],
  ["citation:attr:Item", "birth certificate of Anna Maria Veenker"],
] as [PartKey, string][]);

describe("pieces", () => {
  it("splits at commas and semicolons, without the spaces around them", () => {
    expect(pieces(" a, b ;c,, d ").map((p) => " a, b ;c,, d ".slice(p.start, p.end))).toEqual(["a", "b", "c", "d"]);
  });
});

describe("learnLayout / applyLayout", () => {
  it("marks the next citation the way the first was marked", () => {
    const layout = learnLayout(FIRST, marksForParts(FIRST, FIRST_PARTS));
    expect(layout).not.toBeNull();
    const marks = applyLayout(layout!, NEXT)!;
    expect(Object.fromEntries(partsOfMarks(NEXT, marks))).toEqual({
      "repo:name": "Drents Archief, Assen",
      "repo:call": "access number 1100.18, inventory number 1864",
      "source:title": "Birth Register Odoorn 1864",
      "citation:page": "act 77",
      "citation:attr:Item": "birth certificate of Jan Veenker",
    });
  });
  it("leaves unmarked pieces unmarked", () => {
    const parts = new Map(FIRST_PARTS);
    parts.delete("citation:page");
    const marks = applyLayout(learnLayout(FIRST, marksForParts(FIRST, parts))!, NEXT)!;
    expect(partsOfMarks(NEXT, marks).has("citation:page")).toBe(false);
    expect(partsOfMarks(NEXT, marks).get("citation:attr:Item")).toBe("birth certificate of Jan Veenker");
  });
  it("can't learn marks that split a piece", () => {
    const parts = new Map<PartKey, string>([["source:title", "Drents"], ["citation:page", "act 80"]] as [PartKey, string][]);
    expect(learnLayout(FIRST, marksForParts(FIRST, parts))).toBeNull();
  });
  it("doesn't fit a text with a different number of pieces", () => {
    const layout = learnLayout(FIRST, marksForParts(FIRST, FIRST_PARTS))!;
    expect(applyLayout(layout, `${NEXT}, son of Hendrik Veenker`)).toBeNull();
  });
});

describe("findEarlierLayout", () => {
  const attr = (name: string, value: string) => blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });
  function savedFirst() {
    stored.records = {
      R1: blank("Repository", { handle: "R1", name: "Drents Archief, Assen" }),
      S1: blank("Source", {
        handle: "S1",
        title: "Birth Register Odoorn 1862",
        reporef_list: [blank("RepoRef", { ref: "R1", call_number: "access number 1100.18, inventory number 1862" })],
      }),
      C1: blank("Citation", {
        handle: "C1",
        source_handle: "S1",
        page: "act 80",
        attribute_list: [attr("Item", "birth certificate of Anna Maria Veenker"), attr("Citation text", FIRST)],
      }),
    };
  }
  it("finds the earlier citation by how the text starts and marks the new one like it", async () => {
    savedFirst();
    fetched.handles = ["C1"];
    const found = await findEarlierLayout(NEXT);
    expect(fetched.where).toContain("like(a.value, 'Drents Archief%')");
    expect(found?.name).toBe("Drents Archief, Assen");
    expect(Object.fromEntries(partsOfMarks(NEXT, found!.marks))).toEqual({
      "repo:name": "Drents Archief, Assen",
      "repo:call": "access number 1100.18, inventory number 1864",
      "source:title": "Birth Register Odoorn 1864",
      "citation:page": "act 77",
      "citation:attr:Item": "birth certificate of Jan Veenker",
    });
  });
  it("is null when no earlier citation splits the same way", async () => {
    savedFirst();
    fetched.handles = ["C1"];
    expect(await findEarlierLayout("Drents Archief, something else entirely")).toBeNull();
    fetched.handles = [];
    expect(await findEarlierLayout(NEXT)).toBeNull();
  });
});
