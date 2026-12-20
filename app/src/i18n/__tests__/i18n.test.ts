// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import bootstrappedLocales from "../../../public/lang/index.json";
import { addDesktopTranslations, browserLangToLocale, contextKey, contextsFor, setLanguage, t, tx } from "../i18n";
import { STORAGE_KEYS } from "../../store/storageKeys";

// setLanguage() also asks gramps-web-api for the desktop vocabulary; these
// tests only exercise the static lang/*.json side.
const desktopReply = vi.hoisted(() => ({ strings: {} as Record<string, string> }));
vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => desktopReply.strings }));

describe("browserLangToLocale", () => {
  it("maps every common Chinese tag onto our zh_CN/zh_TW/zh_HK codes", () => {
    for (const tag of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-CN", "zh-Hans-HK"]) {
      expect(browserLangToLocale(tag), tag).toBe("zh_CN");
    }
    for (const tag of ["zh-TW", "zh-Hant", "zh-Hant-TW"]) {
      expect(browserLangToLocale(tag), tag).toBe("zh_TW");
    }
    for (const tag of ["zh-HK", "zh-MO", "zh-Hant-HK", "zh-Hant-MO"]) {
      expect(browserLangToLocale(tag), tag).toBe("zh_HK");
    }
  });

  it("matches Norwegian Bokmål as nb, the code its lang file and gramps-core use", () => {
    expect(browserLangToLocale("nb-NO")).toBe("nb");
    expect(browserLangToLocale("nb")).toBe("nb");
  });

  it("only detects languages the app has bootstrapped strings for", () => {
    // gramps-core has catalogs for these, but gramps-web has no translated
    // UI strings, so neither does lang/ -- and the picker doesn't offer them.
    for (const tag of ["ne", "oc", "ln", "ln-CD"]) {
      expect(browserLangToLocale(tag), tag).toBeNull();
    }
    for (const locale of bootstrappedLocales) {
      expect(browserLangToLocale(locale.replace("_", "-")), locale).toBe(locale);
    }
  });

  it("keeps the full-code-then-base matching for everything else", () => {
    expect(browserLangToLocale("de-AT")).toBe("de_AT");
    expect(browserLangToLocale("de-CH")).toBe("de");
    expect(browserLangToLocale("pt-BR")).toBe("pt_BR");
    expect(browserLangToLocale("xx-YY")).toBeNull();
  });
});

describe("stored language preference", () => {
  afterEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("migrates a code the old language list stored", async () => {
    localStorage.setItem(STORAGE_KEYS.language, "zh_Hans");
    vi.resetModules();
    const { getI18nSnapshot } = await import("../i18n");
    expect(getI18nSnapshot().lang).toBe("zh_CN");
  });

  it("leaves a current code alone", async () => {
    localStorage.setItem(STORAGE_KEYS.language, "zh_TW");
    vi.resetModules();
    const { getI18nSnapshot } = await import("../i18n");
    expect(getI18nSnapshot().lang).toBe("zh_TW");
  });
});

describe("t", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("falls back to English for an entry exported untranslated", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ Save: "", Cancel: "Abbrechen" })));
    await setLanguage("de");
    expect(t("Save")).toBe("Save");
    expect(t("Cancel")).toBe("Abbrechen");
  });

  it("lets the app catalog override only the Gramps words it's allowed to", async () => {
    desktopReply.strings = { Clear: "Löschen", Cancel: "Abbrechen" };
    vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(
      url.includes("/lang/app/") ? { Clear: "Leeren", Cancel: "Nein" } : {},
    )));
    await setLanguage("de");
    desktopReply.strings = {};
    expect(t("Clear")).toBe("Leeren");
    expect(t("Cancel")).toBe("Abbrechen");
  });
});

describe("Gramps' words from its latest catalog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    desktopReply.strings = {};
  });

  it("uses the latest wording, and the server's for any word it lacks", async () => {
    desktopReply.strings = { Father: "Vater (old)", Child: "Kind" };
    vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(
      url.includes("/lang/gramps/") ? { Father: "Vater", Mother: "Mutter", Bookmarks: "Lesezeichen" } : {},
    )));
    await setLanguage("de");
    expect(t("Father")).toBe("Vater");
    expect(t("Child")).toBe("Kind");
    expect(t("Mother")).toBe("Mutter");
    expect(t("Bookmarks")).toBe("Lesezeichen");
  });
});

describe("tx(): the same English with two meanings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    desktopReply.strings = {};
  });

  it("uses the wording for its own meaning, and the plain text's where an app-only word has none", async () => {
    vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(
      url.includes("/lang/app/")
        // As the catalog file writes it: "␄" stands for the separator.
        ? { "source code\u2404Code": "Quelltext", Zorp: "Zorpen" }
        : {},
    )));
    await setLanguage("de");
    expect(tx("source code", "Code")).toBe("Quelltext");
    // No wording for this meaning: the plain text's, for text that is the app's own.
    expect(tx("a window", "Zorp")).toBe("Zorpen");
  });

  it("never lends a Gramps word's wording to another meaning", async () => {
    // "Parent" is a Gramps word; its Gramps wording is for Gramps' meaning.
    desktopReply.strings = { Parent: "Elternteil" };
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("de");
    expect(t("Parent")).toBe("Elternteil");
    expect(tx("a scout's", "Parent")).toBe("Parent");
  });

  it("takes Gramps' wording for a word kept under Gramps' own context", async () => {
    desktopReply.strings = { [contextKey("paper size", "Letter")]: "Lettre US" };
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("fr");
    expect(tx("paper size", "Letter")).toBe("Lettre US");
  });

  it("remembers the meanings an English text was asked for, for 'Help translate'", () => {
    tx("a made-up meaning", "Unlisted text");
    tx("another meaning", "Unlisted text");
    expect(contextsFor("Unlisted text").sort()).toEqual(["a made-up meaning", "another meaning"]);
    expect(contextsFor("Never asked")).toEqual([]);
  });
});

describe("t() and underscores", () => {
  it("strips the GTK mnemonic underscore from desktop-vocabulary strings", () => {
    expect(t("_Preformatted")).toBe("Preformatted");
  });

  it("keeps underscores in the app's own text", () => {
    expect(t("`attribute_list['Film'].value`")).toBe("`attribute_list['Film'].value`");
    expect(t("Couldn't read place_formats.xml")).toBe("Couldn't read place_formats.xml");
    expect(t("% for anything and _ for a single character")).toBe("% for anything and _ for a single character");
  });

  it("strips it from desktop strings added later, too", async () => {
    await addDesktopTranslations(["_Some Report"]);
    expect(t("_Some Report")).toBe("Some Report");
  });
});
