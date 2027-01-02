// Global translation store -- plain-module + useSyncExternalStore, same shape
// as ../auth/auth.ts (module-level state, a listener Set, emit()/subscribe()/
// getSnapshot()) rather than viewStore.ts's per-key class+registry, since
// there's only ever one active language.
//
// Three merged sources per language, later ones winning:
//  - static app/public/lang/{lang}.json, bootstrapped from Weblate's "web"
//    and "addons" components (see scripts/bootstrap-translations.py)
//  - static app/public/lang/app/{lang}.json: Gramps Connect's own text, which
//    no Weblate component has. scripts/i18n-extract.mjs lists every string
//    the app shows through t() or marks with N_(); a test checks that each
//    complete language has all of them.
//  - the Gramps desktop vocabulary, translated live via gramps-web-api's
//    existing /api/translations/<lang>/ endpoint (translationsApi.ts) -- no
//    static copy, always as fresh as the server's installed `gramps` version
import { fetchTranslations } from "../store/translationsApi";
import bootstrappedLocales from "../../public/lang/index.json";
import recordShapes from "../data/grampsRecordShapes.json";
import { STORAGE_KEYS } from "../store/storageKeys";

// In its own module, with no imports, so modules this one imports (api.ts,
// through translationsApi.ts) can use it while loading.
// Imported once and then exported: with a second import of N_, the build
// renames it and scripts/i18n-extract.mjs can't find this file's N_() texts.
import { N_, contextKey, fromCatalogFile, splitKey, CONTEXT_SEPARATOR } from "./marker";
export { N_, contextKey, splitKey, CONTEXT_SEPARATOR };
import { findEnglish, type ShownText } from "./findEnglish";

const STORAGE_KEY = STORAGE_KEYS.language;

/** Codes the language list below used to hold by mistake -- Weblate's own
 * tags, which neither app/public/lang/ nor gramps-core's locale directories
 * (and so /api/translations/<lang>) use. A browser that matched one stored
 * it as a sticky preference, so map it to the real code on the way back in. */
const LEGACY_LANGUAGE_CODES: Record<string, string> = {
  nb_NO: "nb",
  zh_Hans: "zh_CN",
  zh_Hant: "zh_TW",
  zh_Hant_HK: "zh_HK",
};

function readStoredLang(): string | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === null ? null : (LEGACY_LANGUAGE_CODES[stored] ?? stored);
  } catch {
    return null;
  }
}

function writeStoredLang(lang: string) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // localStorage unavailable (private browsing etc.) -- the choice just
    // won't survive a reload.
  }
}

/** Desktop-vocabulary strings gramps-connect actually displays -- grows as
 * more components get wrapped in t(). Posted to /api/translations/<lang>/ on
 * every language change; keep it short, it's every wrapped string's cost.
 * Audited against the ../../../gramps/po/*.po msgid set after the
 * scripts/wrap-translations.mjs sweep: every t()-wrapped string not already
 * covered by the static app/public/lang/*.json corpus, that IS a real
 * Gramps desktop msgid, landed here. (The rest of that sweep's strings are
 * gramps-connect-specific -- no corpus has them yet, so they stay English
 * until this app gets its own Weblate component.) */
const listedDesktopStrings = [
  "About", "Add", "Added", "Addresses", "Alternate names", "Associations", "Attributes", "Author",
  "Birth", "Birth place", "Books", "Calendar", "Call name", "Call number", "Cancel",
  "Children", "Citations", "City", "Clear", "Close", "Code Generators", "Color", "Confidence",
  "Connector", "Continue", "Country", "County", "Date", "Death", "Death place", "Delete", "Deleted",
  "Description", "Display as", "Download", "Edit", "Edit relationship", "Event", "Events",
  "Families", "Family", "Family Trees", "Father", "Format", "Forward", "Gender", "Given name", "Gramps",
  "Gramps ID", "Graphical Reports", "Graphs", "Group as", "Help", "Home", "Import",
  "Import Family Tree", "Import failed", "Last changed", "Latitude", "Locality", "Longitude",
  "Map", "Media", "Message", "Mother", "Name", "Name type", "New year begins", "Nickname",
  "Notes", "Origin", "Output", "Page", "Parents", "Participants", "People", "Person", "Phone",
  "Place", "Places", "Postal code", "Prefix", "Preview", "Primary", "Private",
  "Quality", "Relationship", "Remove", "Reports", "Repositories", "Role", "Save", "Select",
  "Sort as", "Source", "Sources", "State", "Statistics", "Street", "Suffix", "Surname",
  "Surnames", "System Information", "Tags", "Text", "Text Reports", "Timeline", "Title", "Update", "Updated",
  "Trees", "Type", "URL", "Value", "View", "Web Pages",
  "Years", "new", "to",
  // Added 2026-11-01: Gramps desktop msgids the app already used (in t() or in
  // a label rendered through t()) but never listed. Each checked against its
  // meaning in Gramps; left out on purpose: "Run" (de translation ends in a
  // stray period) and "Tag" (Gramps: the noun).
  // Added 2026-11-08 for the Place editor's alternate locations:
  "Parish", "Alternate Locations",
  // Added 2026-11-08 for the Note editor's format switch (t() drops the
  // GTK accelerator underscore):
  "_Preformatted",
  // Menu names, which Gramps keeps apart from the same words elsewhere:
  // its "About" is the date word ("about 1850") and its "View" the verb.
  "_About", "_View",
  "Abbreviation", "Address", "Adopted people", "After", "Age at death", "All",
  "Alternative names", "Apply", "Arabic", "Auto", "Before", "Birth date", "Bulgarian",
  "Calculated", "Catalan", "Category", "Change", "Check and Repair Database", "Checksum",
  "Colors", "Compact", "Content", "Croatian", "Custom", "Czech", "Danish", "Date format",
  "Death date", "Default", "Disconnected people", "Do not include living people", "Dutch",
  "Email", "English", "Estimated", "Example", "Failed", "Families with incomplete events",
  "Female", "Females", "Filters", "Finnish", "French", "From", "Generations", "German",
  "Greek", "Hebrew", "Hungarian", "Icelandic", "Include all selected people",
  "Include children", "Include data marked private", "Include marriages", "Include places",
  "Install", "Installed", "Italian", "Japanese", "Korean", "Landscape", "Language",
  "Lithuanian", "Male", "Males", "Marriage", "Name format", "Never", "New", "Next", "None",
  "Number Street", "Off", "On", "Other", "PDF", "Path", "People missing parents",
  "People who are neither male nor female", "People with a nickname",
  "People with an alternate name", "People with children", "People with incomplete events",
  "People with incomplete names", "People with multiple marriage records",
  "People with no marriage records", "People with unknown gender",
  "People without a known birth date", "People without a known death date", "Place format",
  "Place:", "Polish", "Portrait", "Preferences", "Previous", "Publication info", "Range",
  "Regular", "Reload", "Replace complete name of living people",
  "Replace given names of living people", "Researcher", "Russian", "Serbian", "Setting",
  "Show all", "Slovak", "Slovenian", "Span", "Spanish", "Standard", "Stop", "Street Number",
  "Swedish", "Text only", "To", "Tools", "Ukrainian", "Undo", "Unknown", "Warnings",
  // Gramps type names shown in the edit dialogs' dropdowns (child and family
  // relationship, event role, name type, repository media type, web link): the same
  // strings Gramps desktop translates for its own type lists.
  "Adopted", "Stepchild", "Sponsored", "Foster", "Married", "Unmarried", "Civil Union",
  "Birth Name", "Married Name", "Also Known As", "Clergy", "Celebrant", "Aide", "Bride",
  "Groom", "Witness", "Informant", "Godparent", "Parent", "Child", "Multiple birth",
  "Friend", "Neighbor", "Officiator", "Audio", "Book", "Card", "Electronic", "Fiche", "Film",
  "Magazine", "Manuscript", "Newspaper", "Photo", "Tombstone", "Video",
  // Web link types.
  "E-mail", "Web Home", "Web Search", "FTP",
  // Citation text (store/citationFormat.ts, ported from Gramps'
  // plugins/cite/legacy.py, which translates these same separators and
  // confidence levels).
  ", ", '"%s"', "Very Low", "Low", "Normal", "High", "Very High", "Legacy",
  // LDS ordinance types and statuses (LdsOrdinancesSection.tsx, from
  // gramps/gen/lib/ldsord.py).
  "Baptism", "Endowment", "Sealed to Parents", "Sealed to Spouse", "Confirmation", "Initiatory",
  "Born in Covenant", "Canceled", "Cleared", "Completed", "Do not seal", "Infant", "Pre-1970",
  "Qualified", "Do not seal/Cancel", "Stillborn", "Submitted", "Uncleared",
  // Words the app's own text shares with Gramps, spelled the way Gramps spells
  // them (scripts/i18n-extract.mjs --where shows the match), so each language
  // reads them as Gramps does, whatever the app once chose. Only words Gramps
  // still has (not its obsolete entries) belong here: a word it dropped has no
  // translation to take. Where the app means something else by the same word,
  // the app's meaning gets a context -- tx("source code", "Code") -- and the
  // plain word stays Gramps'. A word Gramps keeps under a context is listed
  // with it, as "context\u0004text" (tx("paper size", "Letter")). Left out
  // on purpose, because the app means something else by them and has no
  // context for it yet: "Records" (what was visited), "Kind" (a Gramplet's),
  // "from" (the evidence's direction) and "Run" (Gramps' German has a stray
  // period).
  "(empty)", "(untitled)", "Add a new event", "Add a new family", "Add a new note",
  "Add a new person", "Add a new place", "Add a new repository", "Add a new source",
  "Add a person", "Ancestors", "Association", "Attribute", "Birth year", "Bookmarked people",
  "Bookmarks", "Charts", "Check and Repair", "Choose file…", "Citation formatter", "Code",
  "Columns", "Contributor", "Count", "Create", "Death year", "Descendants", "Details",
  "Edit Citation", "Edit Event", "Edit Family", "Edit Note", "Edit Person", "Edit Place",
  "Edit Repository", "Edit Source", "Edit person", "Edited", "Event type", "Export",
  "Family Member", "Family Tree name", "FamilySearch", "File", "Filter", "Folder",
  "French Republican", "Full", "Full Name", "Funeral", "Generating report", "Germany", "Given",
  "Given Surname Suffix", "Gramplet", "Gregorian", "Highlight", "Home Person", "ID", "Islamic",
  "Julian", "Living People", "Main Surnames, Given Patronymic Suffix Prefix", "Merge",
  "Move Down", "Move Up", "New Citation", "New Event", "New Family", "New Name", "New Note",
  "New Person", "New Place", "New Repository", "New Source", "New Tag", "No Home Person",
  "Not found", "Note", "Number of children", "Number of repositories", "OK", "Persian",
  "Place Name", "Place Title", "Plain Text", "Primary Name", "Privacy",
  "Publication information", "Relationships", "Repository", "Reset", "Search", "Search URL",
  "Selected", "Settings", "Sidebar", "Sign in", "Starting", "Status", "Surname, Given Suffix",
  "Tag", "Tags:", "Utilities", "Web Links", "Wedding", "What's Next?", "Yes", "and", "child",
  "date", "death", "father", "female", "male", "marriage", "more than", "mother", "name",
  "note", "paper size\u0004Letter", "place", "source", "surname", "title",
];

/** Every value of Gramps' own types (event, place, attribute, note,
 * repository, role and relationship types), from the generated
 * data/grampsRecordShapes.json: shown wherever a record's type is, and
 * already translated in Gramps' own catalog. */
const grampsTypeNames = Object.values(recordShapes.type_names).flatMap((names) => Object.values(names));

/** Gramps words whose translation Gramps keeps under a gettext context, so a
 * plain lookup of the English misses them: the context to ask under. They are
 * in the list above like any other Gramps word. */
export const desktopContexts: Record<string, string> = {
  Bookmarks: "manual",
  Gregorian: "calendar", Julian: "calendar", Islamic: "calendar", Persian: "calendar",
  "French Republican": "calendar",
  // A note type (a Gramplet of the same name has its own entry).
  "To Do": "notetype",
};

export const desktopStrings = [...new Set([...listedDesktopStrings, ...grampsTypeNames])];

/** Gramps words an app catalog may translate differently from Gramps,
 * because the app puts them where Gramps' word would be wrong or
 * ambiguous: German Gramps says "Löschen" for both Clear and Delete, which
 * sit side by side in the Filters dialog. French Gramps calls "Home" (its
 * go-to-home-person button) "Souche", which is wrong for the Home page, and
 * the "Father Age" of a birth the age of the husband or partner.
 * A language without its own entry keeps Gramps' word. */
export const desktopOverrides = new Set(["Clear", "Home", N_("Father Age"), N_("Mother Age")]);

// Locale codes actually bootstrapped by scripts/bootstrap-translations.py --
// read straight from the app/public/lang/index.json it writes, the same list
// UserMenu.tsx's language picker offers from, rather than a hand-copied
// duplicate (gramps-web keeps one in src/strings.js; ours drifted, picking
// up Weblate's raw "nb_NO"/"zh_Hans" and languages with no strings at all).
// Those codes are "nb"/"zh_CN" -- also gramps-core's own locale names.
const SUPPORTED_LANGUAGES: readonly string[] = bootstrappedLocales;

/** A Chinese BCP 47 tag (already split on "_") -> zh_CN/zh_TW/zh_HK.
 * Browsers report Chinese with a script subtag, a region, both, or neither
 * ("zh-CN", "zh-Hans", "zh-Hans-CN", "zh-SG", "zh-TW", "zh-Hant-HK", "zh"),
 * so neither a full-code nor a base-language match finds our codes. The
 * script decides Simplified vs Traditional when given; otherwise the
 * region does, defaulting to Simplified. */
function chineseLocale(subtags: string[]): string {
  const lower = subtags.map((s) => s.toLowerCase());
  const hongKongOrMacau = lower.includes("hk") || lower.includes("mo");
  if (lower.includes("hans")) return "zh_CN";
  if (lower.includes("hant")) return hongKongOrMacau ? "zh_HK" : "zh_TW";
  if (hongKongOrMacau) return "zh_HK";
  if (lower.includes("tw")) return "zh_TW";
  return "zh_CN";
}

/** navigator.language ("de-AT") -> one of our locale codes ("de_AT"), or
 * null if nothing bootstrapped matches. Mirrors gramps-web's own
 * getBrowserLanguage() (src/util.js:541): normalize hyphens to underscores,
 * try the full code, then just the base language -- plus Chinese, whose
 * script/region subtags that match can't map (see chineseLocale()). */
export function browserLangToLocale(navigatorLang: string): string | null {
  const browserLang = navigatorLang.replace(/-/g, "_");
  const [base, ...subtags] = browserLang.split("_");
  if (base.toLowerCase() === "zh") return chineseLocale(subtags);
  if (SUPPORTED_LANGUAGES.includes(browserLang)) return browserLang;
  if (SUPPORTED_LANGUAGES.includes(base)) return base;
  return null;
}

function detectBrowserLang(): string | null {
  if (typeof navigator === "undefined" || !navigator.language) return null;
  return browserLangToLocale(navigator.language);
}

// useSyncExternalStore requires getSnapshot to return the same reference
// until something actually changes (it re-invokes this on every render and
// bails only on Object.is equality) -- a fresh object per call is an
// infinite re-render loop. Cache it, same as viewStore.ts's `this.snapshot`.
let snapshot: { lang: string; strings: Record<string, string> } = {
  // Browser language only applies with nothing stored yet -- once App.tsx's
  // mount effect calls setLanguage() for it, that persists it too, same as
  // gramps-web's own GrampsJs.js:750 (detect once, then sticky like any
  // explicit choice, not re-detected every load).
  lang: readStoredLang() ?? detectBrowserLang() ?? "en",
  strings: {},
};
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getI18nSnapshot(): { lang: string; strings: Record<string, string> } {
  return snapshot;
}

/** A static translation file, or {} if this language has none. */
function fetchStatic(url: string): Promise<Record<string, string>> {
  return fetch(url).then((res) => (res.ok ? res.json() : {})).catch(() => ({}));
}

/** Where each translated word came from, for the "Help translate" panel. */
let parts: { frontend: Record<string, string>; app: Record<string, string>; desktop: Record<string, string> } = {
  frontend: {}, app: {}, desktop: {},
};

export type TranslationSource = "app" | "gramps" | "grampsWeb" | "suggestion" | "missing";

/** Which catalog an English text is translated from in the current language. */
export function translationSource(english: string): TranslationSource {
  if (suggestions(snapshot.lang)[english]) return "suggestion";
  if (parts.desktop[english] && !desktopOverrides.has(english)) return "gramps";
  if (parts.app[english]) return "app";
  if (parts.frontend[english]) return "grampsWeb";
  return "missing";
}

/** What the catalogs say for an English text, leaving out the person's own
 * suggestions: the wording a suggestion replaces. */
export function officialTranslation(english: string): string {
  const { frontend, app, desktop } = parts;
  if (desktopOverrides.has(english) && app[english]) return app[english];
  return desktop[english] || app[english] || frontend[english] || "";
}

// Every text the app has, from the English template: a text with no
// translation yet is in no other catalog, but "Help translate" must still
// know it. Loaded only once someone turns that on.
let templateKeys: string[] = [];
let templateLoad: Promise<void> | null = null;

export function loadEnglishTemplate(): Promise<void> {
  templateLoad ??= fetchStatic("/lang/app/en.json").then((file) => {
    templateKeys = Object.keys(fromCatalogFile(file));
    // Failed (offline, say): try again next time.
    if (templateKeys.length === 0) templateLoad = null;
  });
  return templateLoad;
}

/** The English texts that read as `shown` on screen now: see findEnglish(). */
export function englishFor(shown: string): string[] {
  const texts: ShownText[] = Object.entries(snapshot.strings)
    .filter(([, translated]) => translated)
    .map(([key, translated]) => ({ key, shown: mnemonicStrings.has(key) ? translated.replace("_", "") : translated }));
  // A text with a context and no wording is left to contextsFor().
  for (const key of templateKeys) {
    if (!snapshot.strings[key] && !splitKey(key).context) texts.push({ key, shown: key });
  }
  return findEnglish(shown, texts);
}

// The person's own better wordings, kept in this browser per language until
// they copy them (see helpTranslate.ts). They apply straight away.
const SUGGESTIONS_KEY = "gc.translationSuggestions.";

export function suggestions(lang: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SUGGESTIONS_KEY + lang) ?? "{}");
  } catch {
    return {};
  }
}

// Where each suggestion was made (the screen's name, nothing more), a hint
// for whoever reviews the copied text when one English word needs
// different wording in different places.
const PLACES_KEY = "gc.translationSuggestionPlaces.";

export function suggestionPlaces(lang: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(PLACES_KEY + lang) ?? "{}");
  } catch {
    return {};
  }
}

// The official wording each suggestion replaced when it was saved, so a
// later release that changes it can be noticed.
const BEFORE_KEY = "gc.translationSuggestionBefore.";

function readMap(key: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}");
  } catch {
    return {};
  }
}

export function suggestionBefore(lang: string): Record<string, string> {
  return readMap(BEFORE_KEY + lang);
}

export type SuggestionStatus = "ok" | "changed" | "gone";

/** "changed": the official wording is not what the suggestion replaced any
 * more. "gone": it had a translation then and has none now, so the English
 * text was probably reworded or removed. */
export function suggestionStatus(english: string): SuggestionStatus {
  const before = suggestionBefore(snapshot.lang)[english];
  if (before === undefined) return "ok"; // saved before this was tracked
  const now = officialTranslation(english);
  if (before && !now) return "gone";
  return before !== now ? "changed" : "ok";
}

/** Forget the suggestions the official translation now says exactly (their
 * contribution has been taken in). Run when a language loads. */
function tidySuggestions(lang: string): void {
  const all = suggestions(lang);
  const places = suggestionPlaces(lang);
  const before = suggestionBefore(lang);
  let changed = false;
  for (const [english, text] of Object.entries(all)) {
    if (officialTranslation(english) === text) {
      delete all[english];
      delete places[english];
      delete before[english];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    localStorage.setItem(SUGGESTIONS_KEY + lang, JSON.stringify(all));
    localStorage.setItem(PLACES_KEY + lang, JSON.stringify(places));
    localStorage.setItem(BEFORE_KEY + lang, JSON.stringify(before));
  } catch {
    // Nothing saved; they are tidied on the next load.
  }
}

/** Use `text` for `english` from now on, or forget the suggestion if empty.
 * `seenOn` names the screen it was made on. */
export function setSuggestion(english: string, text: string, seenOn = ""): void {
  const lang = snapshot.lang;
  const all = suggestions(lang);
  const places = suggestionPlaces(lang);
  const before = suggestionBefore(lang);
  if (text.trim() && seenOn) places[english] = seenOn;
  else if (!text.trim()) delete places[english];
  // The wording being replaced: kept from the first save, not the latest.
  if (text.trim() && before[english] === undefined) before[english] = officialTranslation(english);
  else if (!text.trim()) delete before[english];
  if (text.trim()) all[english] = text.trim();
  else delete all[english];
  try {
    localStorage.setItem(SUGGESTIONS_KEY + lang, JSON.stringify(all));
    localStorage.setItem(PLACES_KEY + lang, JSON.stringify(places));
    localStorage.setItem(BEFORE_KEY + lang, JSON.stringify(before));
  } catch {
    // localStorage unavailable: the suggestion lasts until the page reloads.
  }
  const strings = { ...snapshot.strings };
  if (text.trim()) strings[english] = text.trim();
  else putOfficial(strings, english);
  snapshot = { lang, strings };
  emit();
}

function putOfficial(strings: Record<string, string>, english: string): void {
  const official = officialTranslation(english);
  if (official) strings[english] = official;
  else delete strings[english];
}

/** Forget every suggestion in the current language. Returns a function that
 * puts them back; one made again in the meantime keeps its newer wording. */
export function resetAllSuggestions(): () => void {
  const lang = snapshot.lang;
  const removed: [string, Record<string, string>][] = [SUGGESTIONS_KEY, PLACES_KEY, BEFORE_KEY]
    .map((key) => [key + lang, readMap(key + lang)]);
  const own = suggestions(lang);
  try {
    for (const [key] of removed) localStorage.removeItem(key);
  } catch {
    // localStorage unavailable: there was nothing saved to forget.
  }
  const strings = { ...snapshot.strings };
  for (const english of Object.keys(own)) putOfficial(strings, english);
  snapshot = { lang, strings };
  emit();
  return () => {
    try {
      for (const [key, map] of removed) localStorage.setItem(key, JSON.stringify({ ...map, ...readMap(key) }));
    } catch {
      // localStorage unavailable: they last until the page reloads.
    }
    if (snapshot.lang === lang) {
      snapshot = { lang, strings: { ...snapshot.strings, ...own, ...suggestions(lang) } };
    }
    emit();
  };
}

export async function setLanguage(newLang: string): Promise<void> {
  const [frontend, app, latest, server] = await Promise.all([
    newLang === "en" ? Promise.resolve({}) : fetchStatic(`/lang/${newLang}.json`),
    newLang === "en" ? Promise.resolve({}) : fetchStatic(`/lang/app/${newLang}.json`).then(fromCatalogFile),
    // Gramps' words from its latest catalog (scripts/bootstrap-translations.py):
    // newer than whichever Gramps the server has installed.
    newLang === "en" ? Promise.resolve({}) : fetchStatic(`/lang/gramps/${newLang}.json`),
    newLang === "en" ? Promise.resolve({}) : fetchTranslations(desktopStrings, newLang, desktopContexts),
  ]);
  // The latest wording wins; the server's Gramps fills in any word it lacks.
  const desktop = { ...server, ...latest };
  parts = { frontend, app, desktop };
  tidySuggestions(newLang);
  snapshot = {
    lang: newLang,
    // The app's own catalog wins over Gramps Web's, whose wording was
    // written for a different app; the desktop corpus wins over both, so
    // the same vocabulary term (e.g. "Cancel") reads the way Gramps says it,
    // except for the few words in desktopOverrides.
    strings: {
      ...frontend, ...app, ...desktop,
      ...Object.fromEntries(Object.entries(app).filter(([s]) => desktopOverrides.has(s))),
      ...suggestions(newLang),
    },
  };
  writeStoredLang(newLang);
  emit();
}

/** For desktop-vocabulary content that isn't known ahead of time, so can't
 * live in the static `desktopStrings` list -- e.g. MenuBar.tsx's installed
 * report names, which come from whatever plugins the server has and are
 * genuinely translated in the same Gramps desktop corpus (report plugins
 * register their name via gettext `_()` too). Merges into the current
 * snapshot rather than replacing it, so it composes with setLanguage()
 * instead of racing it. No-op for English or an empty list. Callers should
 * re-call this whenever *their* dynamic list changes AND whenever the
 * current language changes -- previously-merged translations were for
 * whatever language was active at the time. */
export async function addDesktopTranslations(strings: string[]): Promise<void> {
  for (const s of strings) mnemonicStrings.add(s);
  const lang = snapshot.lang;
  if (lang === "en" || strings.length === 0) return;
  const extra = await fetchTranslations(strings, lang);
  // The active language may have changed while this was in flight -- don't
  // merge a stale-language result into the new snapshot.
  if (snapshot.lang !== lang || Object.keys(extra).length === 0) return;
  parts = { ...parts, desktop: { ...parts.desktop, ...extra } };
  snapshot = { lang, strings: { ...snapshot.strings, ...extra } };
  emit();
}

/** Strings from the Gramps desktop vocabulary (desktopStrings, plus any
 * added later through addDesktopTranslations) -- the only ones that can
 * carry a GTK mnemonic underscore ("_Preformatted", "_Zurück"). */
const mnemonicStrings = new Set<string>(desktopStrings);


/** A phrase's first letter lowercased, for putting it inside a sentence
 * ("Ancestors of" in "relatives of ancestors of ..."). Not in German,
 * where nouns keep their capital and a phrase usually starts with one. */
export function lowerFirst(s: string): string {
  return snapshot.lang.startsWith("de") ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** Like gramps-web's _(s) (GrampsJs.js:1368), including stripping the
 * desktop corpus's GTK mnemonic-accelerator underscore (e.g. "_Zurück") --
 * translations sourced from the same gettext catalog carry the same
 * syntax, and gramps-connect has no keyboard-accelerator use for it. Only
 * for desktop-vocabulary strings, though: the app's own text uses
 * underscores for real (`attribute_list`, place_formats.xml, GOQL's "_
 * for a single character"), and stripping its first one garbled those. */
export function t(s: string): string {
  // `||`, not `??`: an untranslated entry exported as "" falls back to the
  // English instead of rendering as blank text.
  const out = snapshot.strings[s] || s;
  return mnemonicStrings.has(s) ? out.replace("_", "") : out;
}

/** The contexts each English text has been asked for under, so "Help
 * translate" can offer them for text that is still in English on screen. */
const contextsSeen = new Map<string, Set<string>>();

export function contextsFor(english: string): string[] {
  return [...(contextsSeen.get(english) ?? [])];
}

/** t() for a text that means something else somewhere else, like gettext's
 * pgettext(): the same English with two meanings gets two catalog entries,
 * "context<EOT>text". With no wording for this meaning, the plain text's is
 * used, unless that is a word Gramps translates (its wording is for Gramps'
 * meaning, which this one isn't); then the English shows. When the context
 * is Gramps' own (e.g. "paper size"), the word is in `desktopStrings` as
 * contextKey("paper size", "Letter") and Gramps' wording is used. */
export function tx(context: string, s: string): string {
  const seen = contextsSeen.get(s);
  if (seen) seen.add(context);
  else contextsSeen.set(s, new Set([context]));
  const key = contextKey(context, s);
  const own = snapshot.strings[key];
  if (own) return mnemonicStrings.has(key) ? own.replace("_", "") : own;
  return mnemonicStrings.has(s) ? s : t(s);
}
