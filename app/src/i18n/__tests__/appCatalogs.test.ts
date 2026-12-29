// Every language listed here has a complete catalog of the app's own text
// (app/public/lang/app/{lang}.json). A new t("...") or N_("...") string needs
// its translation in each of them, or this fails.
//
// To see what's missing: node scripts/i18n-extract.mjs --missing de
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain .mjs script, no type declarations
import { catalogFileText, extract, readCatalog, templateCatalog, TEMPLATE_PATH } from "../../../../scripts/i18n-extract.mjs";
import { editorLanguage } from "@gramps-connect/story/editor";
import { desktopOverrides, desktopStrings } from "../i18n";

const COMPLETE_LANGUAGES = ["de", "fr", "es", "pl", "it", "nl", "pt_BR", "da"];

const placeholders = (s: string) => (s.match(/\{[a-zA-Z]+\}|%[sd]/g) ?? []).sort();

describe("the app's own translation catalogs", async () => {
  const { strings, story } = (await extract()) as { strings: Map<string, string[]>; story: Set<string> };
  // Gramps' own vocabulary comes from the server in every language.
  const desktop = new Set<string>(desktopStrings);
  // The story editor's words come with its own package in the languages it
  // has (storyStrings.ts); the others need them here.
  const needed = (lang: string) =>
    [...strings.keys()].filter((s) => !desktop.has(s) && !(story.has(s) && editorLanguage([lang])));

  it("finds the story editor's words", () => {
    for (const s of ["Add slide", "Title, language and map", "Upload photo"]) expect(story, s).toContain(s);
  });

  it("the English template (en.json) lists exactly the text there is to translate", () => {
    // Rewrite it with: node scripts/i18n-extract.mjs --template
    expect(readFileSync(TEMPLATE_PATH, "utf8")).toBe(catalogFileText(templateCatalog(strings, desktop, desktopOverrides)));
  });

  it("no catalog file holds a control character, which translation tools refuse", () => {
    for (const lang of ["en", ...COMPLETE_LANGUAGES]) {
      const file = lang === "en" ? TEMPLATE_PATH : TEMPLATE_PATH.replace(/en\.json$/, `${lang}.json`);
      const keys = Object.keys(JSON.parse(readFileSync(file, "utf8")));
      // eslint-disable-next-line no-control-regex
      expect(keys.filter((k) => /[\u0000-\u001f]/.test(k)), lang).toEqual([]);
    }
  });

  for (const lang of COMPLETE_LANGUAGES) {
    const catalog = readCatalog(lang) as Record<string, string>;

    it(`${lang} translates every string the app shows`, () => {
      const missing = needed(lang).filter((s) => !catalog[s]);
      expect(missing, `${missing.length} strings have no ${lang} translation`).toEqual([]);
    });

    it(`${lang} has no entries for text the app no longer shows`, () => {
      const stale = Object.keys(catalog).filter((s) => !strings.has(s) || (desktop.has(s) && !desktopOverrides.has(s)));
      expect(stale).toEqual([]);
    });

    it(`${lang} keeps every {placeholder}`, () => {
      const broken = [...strings.keys()].filter(
        (s) => catalog[s] && placeholders(s).join() !== placeholders(catalog[s]).join(),
      );
      expect(broken).toEqual([]);
    });
  }
});
