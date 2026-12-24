// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage, setSuggestion } from "../../i18n/i18n";
import { entryDescription, entryName, grampletDescription, grampletEnglishFor, grampletName, rememberStoreEntries } from "../grampletText";

vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}) }));

const translations = {
  de: { name: "Inseln", description: "Personen ohne Verbindung" },
  en: { name: "Islands", description: "People with no connection" },
};

describe("Gramplet names and descriptions in the app's language", () => {
  it("shows a Store entry in the language it has, else in English", () => {
    const entry = { name: "Islands", description: "People with no connection", translations };
    expect(entryName(entry, "de")).toBe("Inseln");
    expect(entryDescription(entry, "de_AT")).toBe("Personen ohne Verbindung");
    expect(entryName(entry, "fr")).toBe("Islands");
    expect(entryName({ name: "Islands" }, "de")).toBe("Islands");
  });

  it("translates an installed Gramplet only while it keeps the Store's own name", () => {
    expect(grampletName({ label: "Islands", translations }, "de")).toBe("Inseln");
    expect(grampletName({ label: "My islands", translations }, "de")).toBe("My islands");
    expect(grampletDescription({ description: "People with no connection", translations }, "de")).toBe("Personen ohne Verbindung");
    expect(grampletDescription({ description: "Edited", translations }, "de")).toBe("Edited");
    expect(grampletName({ label: "Islands" }, "de")).toBe("Islands");
  });
});

describe("a person's own suggestion for a Gramplet's name", () => {
  afterEach(() => {
    rememberStoreEntries([]);
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("shows whether or not the Store has a translation, until it is reset", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("pl");
    setSuggestion("Islands", "Wyspy", "person");
    setSuggestion("People with no connection", "Osoby bez połączeń");
    const entry = { name: "Islands", description: "People with no connection", translations };
    expect(entryName(entry, "pl")).toBe("Wyspy");
    expect(entryDescription(entry, "pl")).toBe("Osoby bez połączeń");
    expect(grampletName({ label: "Islands", translations }, "pl")).toBe("Wyspy");
    // Not in another language, and never over a name someone gave it themselves.
    expect(entryName(entry, "de")).toBe("Inseln");
    expect(entryName(entry, "fr")).toBe("Islands");
    expect(grampletName({ label: "My islands", translations }, "pl")).toBe("My islands");
    // Ahead of the Store's own translation, saved with the Gramplet or not.
    const withPolish = { ...translations, pl: { name: "Wyspy (Store)" } };
    const listed = { ...entry, id: "islands", version: "1.0.0", author: "a", category: "c", translations: withPolish };
    const installed = { sourceId: "islands", label: "Islands", translations };
    rememberStoreEntries([listed]);
    expect(entryName(listed, "pl")).toBe("Wyspy");
    expect(grampletName(installed, "pl")).toBe("Wyspy");
    expect(grampletName({ label: "Islands", translations: withPolish }, "pl")).toBe("Wyspy");
    setSuggestion("Islands", "");
    expect(entryName(listed, "pl")).toBe("Wyspy (Store)");
    expect(grampletName(installed, "pl")).toBe("Wyspy (Store)");
    // Clicked on in Polish, "Help translate" knows which English it is.
    expect(grampletEnglishFor("Wyspy (Store)")).toBe("Islands");
  });
});

describe("an installed Gramplet's text, once the Store's listing is known", () => {
  afterEach(() => rememberStoreEntries([]));
  const entry = { id: "islands", version: "1.0.0", author: "a", category: "c", name: "Islands", description: "People with no connection",
    translations: { ...translations, fr: { name: "Îlots", description: "Individus sans lien" } } };
  const installed = { sourceId: "islands", label: "Islands", description: "People with no connection", translations };

  it("uses a translation the Store has added since it was installed", () => {
    expect(grampletName(installed, "fr")).toBe("Islands");
    rememberStoreEntries([entry]);
    expect(grampletName(installed, "fr")).toBe("Îlots");
    expect(grampletDescription(installed, "fr")).toBe("Individus sans lien");
    expect(grampletName(installed, "de")).toBe("Inseln");
  });

  it("leaves a renamed or edited one, and one not from the Store, alone", () => {
    rememberStoreEntries([entry]);
    expect(grampletName({ ...installed, label: "My islands" }, "fr")).toBe("My islands");
    expect(grampletDescription({ ...installed, description: "Edited" }, "fr")).toBe("Edited");
    expect(grampletName({ label: "Islands" }, "fr")).toBe("Islands");
  });
});
