import { describe, expect, it, vi } from "vitest";

const calls: { body: { strings: string[] } }[] = [];
vi.mock("../../auth/auth", () => ({ getToken: async () => "token" }));
vi.mock("../apiFetch", () => ({
  apiFetch: async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { strings: string[] };
    calls.push({ body });
    // What the server's gettext does: a word asked under its context is found,
    // anything else comes back as it was asked.
    const known: Record<string, string> = { "manual\u0004Bookmarks": "Zakładki", Father: "Ojciec" };
    return { ok: true, json: async () => body.strings.map((s) => ({ original: s, translation: known[s] ?? s })) };
  },
}));

import { fetchTranslations } from "../translationsApi";

describe("fetchTranslations", () => {
  it("asks for a word under its Gramps context and answers under the plain English", async () => {
    const out = await fetchTranslations(["Bookmarks", "Father", "Mother"], "pl", { Bookmarks: "manual" });
    expect(calls[calls.length - 1].body.strings).toEqual(["manual\u0004Bookmarks", "Father", "Mother"]);
    expect(out).toEqual({ Bookmarks: "Zakładki", Father: "Ojciec" });
  });

  it("asks for a word that already carries its context as it is, and answers under the same key", async () => {
    const key = "paper size\u0004Letter";
    const out = await fetchTranslations([key], "pl");
    expect(calls[calls.length - 1].body.strings).toEqual([key]);
    expect(Object.keys(out)).toEqual([]);
  });

  it("asks for plain words as they are when no context is given", async () => {
    await fetchTranslations(["Bookmarks"], "pl");
    expect(calls[calls.length - 1].body.strings).toEqual(["Bookmarks"]);
  });
});
