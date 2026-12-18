import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain .mjs script, no type declarations
import { combineSuggestions, readSuggestionFile } from "../../../../scripts/i18n-extract.mjs";
import { contextKey } from "../marker";
import { suggestionFile } from "../suggestionFile";

describe("the file 'Copy my suggestions' writes", () => {
  const own = { Stories: "Historie", [contextKey("source code", "Code")]: "Kod źródłowy", Graph: "Graf" };
  const places = { Stories: "person", [contextKey("source code", "Code")]: "gramplet" };

  it("has one entry per text, with the language, any context and the screen", () => {
    expect(suggestionFile("pl", own, places)).toEqual({
      language: "pl",
      suggestions: [
        { english: "Stories", text: "Historie", seen_on: "person" },
        { english: "Code", context: "source code", text: "Kod źródłowy", seen_on: "gramplet" },
        { english: "Graph", text: "Graf" },
      ],
    });
  });

  it("is read back by --merge as the same keys, and so is the older flat form", () => {
    const back = readSuggestionFile(JSON.parse(JSON.stringify(suggestionFile("pl", own, places))));
    expect(back.language).toBe("pl");
    expect(back.own).toEqual(own);
    expect(back.places).toEqual(places);
    const flat = readSuggestionFile({ Stories: "Historie", _seen_on: { Stories: "person" } });
    expect(flat).toEqual({ language: undefined, own: { Stories: "Historie" }, places: { Stories: "person" } });
  });

  it("keeps two meanings of one English text apart when merging, and still flags real conflicts", () => {
    const a = { name: "a.json", content: suggestionFile("pl", { Close: "Zamknij", [contextKey("a window", "Close")]: "Zamknij okno" }, {}) };
    const b = { name: "b.json", content: { Close: "Zamknąć" } };
    const { combined, conflicts } = combineSuggestions([a, b]);
    expect(conflicts.map((c: { english: string }) => c.english)).toEqual(["Close"]);
    expect(combined[contextKey("a window", "Close")]).toBe("Zamknij okno");
  });
});
