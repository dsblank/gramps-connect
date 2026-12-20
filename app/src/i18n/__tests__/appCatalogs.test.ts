// Every language listed here has a complete catalog of the app's own text
// (app/public/lang/app/{lang}.json). A new t("...") or N_("...") string needs
// its translation in each of them, or this fails.
//
// To see what's missing: node scripts/i18n-extract.mjs --missing de
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain .mjs script, no type declarations
import { extract, readCatalog, templateCatalog, TEMPLATE_PATH } from "../../../../scripts/i18n-extract.mjs";
import { desktopOverrides, desktopStrings } from "../i18n";

const COMPLETE_LANGUAGES = ["de", "fr"];

const placeholders = (s: string) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort();

describe("the app's own translation catalogs", async () => {
  const { strings } = (await extract()) as { strings: Map<string, string[]> };
  // Gramps' own vocabulary comes from the server in every language.
  const desktop = new Set<string>(desktopStrings);
  const needed = [...strings.keys()].filter((s) => !desktop.has(s));

  it("the English template (en.json) lists exactly the text there is to translate", () => {
    // Rewrite it with: node scripts/i18n-extract.mjs --template
    const template = JSON.parse(readFileSync(TEMPLATE_PATH, "utf8"));
    expect(template).toEqual(templateCatalog(strings, desktop, desktopOverrides));
  });

  for (const lang of COMPLETE_LANGUAGES) {
    const catalog = readCatalog(lang) as Record<string, string>;

    it(`${lang} translates every string the app shows`, () => {
      const missing = needed.filter((s) => !catalog[s]);
      expect(missing, `${missing.length} strings have no ${lang} translation`).toEqual([]);
    });

    it(`${lang} has no entries for text the app no longer shows`, () => {
      const stale = Object.keys(catalog).filter((s) => !strings.has(s) || (desktop.has(s) && !desktopOverrides.has(s)));
      expect(stale).toEqual([]);
    });

    it(`${lang} keeps every {placeholder}`, () => {
      const broken = needed.filter(
        (s) => catalog[s] && placeholders(s).join() !== placeholders(catalog[s]).join(),
      );
      expect(broken).toEqual([]);
    });
  }
});
