// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../store/translationsApi", () => ({ fetchTranslations: async () => ({}) }));

import { setLanguage } from "../../../i18n/i18n";
import { summaryLine } from "../../related/summary";
import { snippetFor } from "../searchSnippet";

describe("search results in the app's language", () => {
  beforeAll(async () => {
    // The app's real German files.
    vi.stubGlobal("fetch", async (url: string) => new Response(readFileSync(join(__dirname, "../../../../public", url), "utf8")));
    await setLanguage("de");
  });
  afterAll(async () => {
    await setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("a person's and a family's lines", () => {
    expect(snippetFor("person", {
      profile: {
        gramps_id: "I1", birth: { date: "1900", place: "Bonn" }, death: { place: "Ulm" },
        families: [{ father: { gramps_id: "I1" }, mother: { gramps_id: "I2", name_display: "Jane Doe" } }],
      },
    })).toEqual(["Geboren 1900 in Bonn", "Gestorben in Ulm", "Ehepartner: Jane Doe"]);
    expect(snippetFor("family", { profile: { marriage: { date: "1920" }, children: [{}, {}] } }))
      .toEqual(["Verheiratet 1920 · 2 Kinder"]);
  });

  it("types and confidence, in Gramps' own words", () => {
    expect(snippetFor("repository", { type: "Library" })).toEqual(["Bibliothek"]);
    expect(snippetFor("citation", { confidence: 4, profile: { page: "7" } })).toEqual(["S. 7", "Vertrauenswürdigkeit: Sehr hoch"]);
  });

  it("puts names in as they are, even ones that look like a gap or a pattern", () => {
    expect(snippetFor("event", { profile: { date: "{place}", place: "$& Hof" } })).toEqual(["{place}, $& Hof"]);
  });

  it("what stands in for a missing name or title", () => {
    expect(summaryLine("person", { gramps_id: "I9" })).toBe("[I9] (ohne Namen)");
    expect(summaryLine("source", { gramps_id: "S9" })).toBe("[S9] (Quelle)");
  });
});
