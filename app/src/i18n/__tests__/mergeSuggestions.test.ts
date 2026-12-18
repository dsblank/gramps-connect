import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain .mjs script, no type declarations
import { checkSuggestions } from "../../../../scripts/i18n-extract.mjs";

type Check = (
  file: Record<string, unknown>,
  strings: Map<string, string[]>,
  catalog: Record<string, string>,
  desktop: Set<string>,
  store?: Map<string, { id: string; field: string; current?: string }[]>,
) => { accepted: { english: string; text: string; store?: unknown }[]; rejected: { english: string; reason: string }[] };

const check = checkSuggestions as Check;

describe("merging 'Help translate' suggestions", () => {
  const strings = new Map([["Stories", ["a.tsx"]]]);

  it("sends a Gramplet Store entry's name to its manifest, not to the app's catalog", () => {
    const store = new Map([["Age-at-Death Histogram", [{ id: "age-at-death-histogram", field: "name" }]]]);
    const { accepted, rejected } = check(
      { "Age-at-Death Histogram": "Histogram długości życia", Stories: "Historie" },
      strings, {}, new Set(), store,
    );
    expect(rejected).toEqual([]);
    expect(accepted.map((a) => [a.english, a.text, a.store !== undefined])).toEqual([
      ["Age-at-Death Histogram", "Histogram długości życia", true],
      ["Stories", "Historie", false],
    ]);
  });

  it("skips a Store text its manifest already says that way, and text no one shows", () => {
    const store = new Map([["Islands", [{ id: "islands", field: "name", current: "Wyspy" }]]]);
    const { accepted, rejected } = check({ Islands: "Wyspy", "Gone text": "x" }, strings, {}, new Set(), store);
    expect(accepted).toEqual([]);
    expect(rejected.map((r) => r.reason)).toEqual([
      "already the current translation",
      "this English text is not in the app (any more)",
    ]);
  });
});
