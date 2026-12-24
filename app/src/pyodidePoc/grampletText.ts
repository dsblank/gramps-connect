// A Gramplet's name and description in the app's language. A Store entry
// can carry them in other languages (its manifest's `translations`, kept
// by the Gramplet installed from it); without one, they stay as written, or
// as the person's own suggestion has them ("Help translate" works on these).
import { getI18nSnapshot, suggestions } from "../i18n/i18n";
import type { CatalogEntry, Gramplet, GrampletTranslations } from "./types";

/** `lang`'s entry, else its base language's ("de_AT" -> "de"). */
function inLanguage(translations: GrampletTranslations | undefined, lang: string) {
  return translations?.[lang] ?? translations?.[lang.split("_")[0]];
}

/** The English behind each translated name and description shown so far.
 * They are in no catalog, so this is how "Help translate" knows the English
 * of one it is clicked on. */
const englishShown = new Map<string, string>();

export function grampletEnglishFor(shown: string): string | undefined {
  return englishShown.get(shown);
}

/** The wording to show for a text the Store translates: the person's own
 * suggestion ("Help translate") first, as for the app's other texts, then
 * the Store's, then any the app has. */
function wording(english: string, stores: string | undefined, lang: string): string | undefined {
  const text = suggestions(lang)[english] || stores || suggested(english, lang);
  if (text && text !== english) englishShown.set(text, english);
  return text;
}

/** What the app itself has for a text, which includes a suggestion that
 * couldn't be saved in this browser. */
function suggested(english: string, lang: string): string | undefined {
  const { lang: current, strings } = getI18nSnapshot();
  return lang === current ? strings[english] || undefined : undefined;
}

/** A Store entry's name, for the Store's own listing. */
export function entryName(entry: Pick<CatalogEntry, "name" | "translations">, lang = getI18nSnapshot().lang): string {
  return wording(entry.name, inLanguage(entry.translations, lang)?.name, lang) ?? entry.name;
}

export function entryDescription(entry: Pick<CatalogEntry, "description" | "translations">, lang = getI18nSnapshot().lang): string {
  return wording(entry.description, inLanguage(entry.translations, lang)?.description, lang) ?? entry.description;
}

// The Store's entries as last fetched (grampletStore.ts's fetchCatalog()),
// by id: their translations are newer than those saved with an installed
// Gramplet.
let storeEntries: ReadonlyMap<string, CatalogEntry> = new Map();
const listeners = new Set<() => void>();

export function getStoreEntries(): ReadonlyMap<string, CatalogEntry> {
  return storeEntries;
}

export function subscribeStoreEntries(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function rememberStoreEntries(entries: CatalogEntry[]): void {
  storeEntries = new Map(entries.map((e) => [e.id, e]));
  listeners.forEach((l) => l());
}

/** The Store's translation of an installed Gramplet's `field`, while its
 * English is still the Store's. */
function storesOwn(sourceId: string | undefined, field: "name" | "description", english: string | undefined, lang: string): string | undefined {
  const entry = sourceId ? storeEntries.get(sourceId) : undefined;
  return entry && entry[field] === english ? inLanguage(entry.translations, lang)?.[field] : undefined;
}

/** An installed Gramplet's name. Translated only while it is still the
 * Store's English name: a Gramplet someone renamed keeps their name. */
export function grampletName(gramplet: Pick<Gramplet, "label" | "translations" | "sourceId">, lang = getI18nSnapshot().lang): string {
  const current = storesOwn(gramplet.sourceId, "name", gramplet.label, lang);
  if (current) return wording(gramplet.label, current, lang) ?? current;
  const english = gramplet.translations?.en?.name;
  const stillStores = english === undefined || english === gramplet.label;
  if (!stillStores) return gramplet.label;
  return wording(gramplet.label, inLanguage(gramplet.translations, lang)?.name, lang) ?? gramplet.label;
}

/** An installed Gramplet's description, the same way as grampletName(). */
export function grampletDescription(gramplet: Pick<Gramplet, "description" | "translations" | "sourceId">, lang = getI18nSnapshot().lang): string | undefined {
  const current = storesOwn(gramplet.sourceId, "description", gramplet.description, lang);
  if (current) return wording(gramplet.description ?? "", current, lang) ?? current;
  const english = gramplet.translations?.en?.description;
  const stillStores = english === undefined || english === gramplet.description;
  if (!stillStores) return gramplet.description;
  return wording(gramplet.description ?? "", inLanguage(gramplet.translations, lang)?.description, lang) ?? gramplet.description;
}
