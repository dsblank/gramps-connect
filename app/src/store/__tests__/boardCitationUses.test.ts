import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetched, loaded } = vi.hoisted(() => ({ fetched: [] as string[], loaded: [] as [string, string[]][] }));
const BACKLINKS: Record<string, Record<string, string[]>> = {
  "citations/C1": { event: ["birth", "wedding"], person: ["ann"] },
  "events/birth": { person: ["ann", "midwife"] },
  "events/wedding": { family: ["F1"] },
};
vi.mock("../../auth/auth", () => ({ getToken: async () => "t" }));
vi.mock("../apiFetch", () => ({
  apiFetch: async (url: string) => {
    fetched.push(url);
    if (url.includes("/people/query/")) return { ok: true, json: async () => ({ items: [{ handle: "named" }] }) };
    const key = /api\/(.+)\?/.exec(url)![1];
    return { ok: key in BACKLINKS, json: async () => ({ backlinks: BACKLINKS[key] }) };
  },
}));
vi.mock("../board/records", async (original) => ({
  ...(await original<typeof import("../board/records")>()),
  loadRecords: async (cls: string, handles: string[]) => {
    loaded.push([cls, handles]);
    return Object.fromEntries(handles.map((h) => [h, { _class: cls, handle: h, ...(h === "F1" ? { father_handle: "tom", mother_handle: "ruth" } : {}) }]));
  },
}));

import { loadCitationUses } from "../board/citationUses";
import { withFact, parseFact } from "../board/facts";
import { blank, type GrampsRecord } from "../board/records";

const citation = (...facts: string[]) =>
  blank<GrampsRecord>("Citation", { handle: "C1", attribute_list: facts.reduce<unknown[]>((l, f) => withFact(l, null, parseFact(f)), []) });

describe("what a citation supports", () => {
  beforeEach(() => {
    fetched.length = 0;
    loaded.length = 0;
  });

  it("finds its events, and the people and couples in them", async () => {
    const found = await loadCitationUses(citation(), {});
    expect(Object.keys(found).sort()).toEqual(["F1", "ann", "birth", "midwife", "ruth", "tom", "wedding"]);
    expect(fetched.some((u) => u.includes("query"))).toBe(false);
  });

  it("finds the people its facts name, and doesn't load what's known again", async () => {
    const known = { ann: blank<GrampsRecord>("Person", { handle: "ann" }) };
    const found = await loadCitationUses(citation("Parents (I9)"), known);
    expect(found.named).toBeTruthy();
    expect(loaded.flatMap(([, hs]) => hs)).not.toContain("ann");
  });
});
