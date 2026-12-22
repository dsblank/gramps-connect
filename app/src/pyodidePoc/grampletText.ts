// A Gramplet's name and description in the app's language. A Store entry
// can carry them in other languages (its manifest's `translations`, kept
// by the Gramplet installed from it); without one, they stay as written, or
// as the person's own suggestion has them ("Help translate" works on these).
import { getI18nSnapshot } from "../i18n/i18n";
import type { CatalogEntry, Gramplet, GrampletTranslations } from "./types";

/** `lang`'s entry, else its base language's ("de_AT" -> "de"). */
function inLanguage(translations: GrampletTranslations | undefined, lang: string) {
  return translations?.[lang] ?? translations?.[lang.split("_")[0]];
}

/** The person's own suggestion for a text, from "Help translate". These
 * texts are in no catalog, so a suggestion is all the app can have for one. */
function suggested(english: string, lang: string): string | undefined {
  const { lang: current, strings } = getI18nSnapshot();
  return lang === current ? strings[english] || undefined : undefined;
}

/** A Store entry's name, for the Store's own listing. */
export function entryName(entry: Pick<CatalogEntry, "name" | "translations">, lang = getI18nSnapshot().lang): string {
  return inLanguage(entry.translations, lang)?.name ?? suggested(entry.name, lang) ?? entry.name;
}

export function entryDescription(entry: Pick<CatalogEntry, "description" | "translations">, lang = getI18nSnapshot().lang): string {
  return inLanguage(entry.translations, lang)?.description ?? suggested(entry.description, lang) ?? entry.description;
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
  if (current) return current;
  const english = gramplet.translations?.en?.name;
  const translated = inLanguage(gramplet.translations, lang)?.name ?? suggested(gramplet.label, lang);
  const stillStores = english === undefined || english === gramplet.label;
  return translated && stillStores ? translated : gramplet.label;
}

/** An installed Gramplet's description, the same way as grampletName(). */
export function grampletDescription(gramplet: Pick<Gramplet, "description" | "translations" | "sourceId">, lang = getI18nSnapshot().lang): string | undefined {
  const current = storesOwn(gramplet.sourceId, "description", gramplet.description, lang);
  if (current) return current;
  const english = gramplet.translations?.en?.description;
  const translated = inLanguage(gramplet.translations, lang)?.description ?? suggested(gramplet.description ?? "", lang);
  const stillStores = english === undefined || english === gramplet.description;
  return translated && stillStores ? translated : gramplet.description;
}
