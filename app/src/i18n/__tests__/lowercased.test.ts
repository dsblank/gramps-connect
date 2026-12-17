// Translated text mustn't be lowercased for display: German capitalises
// nouns, so "Add the {occasion}" with a lowercased "Hochzeit" reads
// "hochzeit hinzufügen". Use lowerFirst() from i18n.ts, which leaves German
// alone. Lowercasing only to compare, or as a Map/Set key, is fine.
//
// To see where: node scripts/i18n-extract.mjs --lowercased
import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain .mjs script, no type declarations
import { lowercasedTranslations } from "../../../../scripts/i18n-extract.mjs";

describe("translated text", () => {
  it("is never lowercased for display", async () => {
    expect(await lowercasedTranslations()).toEqual([]);
  });
});
