// The Gramplet Store: browse a catalog of ready-made Gramplets, install one
// into the tree, update it when the catalog publishes a newer version, or
// remove it. See gramplet-store/README.md (this repo's own catalog source,
// aggregated by app/scripts/build-gramplet-catalog.mjs) for the catalog's
// own format, and project memory `project_gramplet_store_plan.md` for the
// full feature plan.
//
// An installed Gramplet is nothing new -- it's an ordinary Gramplet (see
// types.ts), created via grampletMedia.ts's own uploadGramplet()/
// saveGrampletManifest(), exactly as if a viewer had pasted the same code
// into "Create new Gramplet" by hand. The only addition is three optional
// provenance fields on the manifest (Gramplet.sourceId/sourceVersion/
// sourceCodeHash, see types.ts) that let this module tell whether an
// installed copy is still the one the catalog shipped, or whether the
// catalog has since moved on to a newer version.
//
// Deliberately NOT gated on canAuthorGramplets() internally -- same
// division of responsibility grampletMedia.ts's own uploadGramplet()/
// saveGrampletManifest() already use: the permission is enforced once, at
// every real UI entry point (see grampletMedia.ts's
// GRAMPLET_AUTHOR_PERMISSION doc comment), not duplicated inside each
// logic-layer function that ends up calling them.
import { getToken } from "../auth/auth";
import { deleteMedia } from "../store/jobsApi";
import { hashCode } from "../store/hash";

export { hashCode };
import { saveGrampletManifest, uploadGramplet } from "./grampletMedia";
import type { CatalogEntry, Gramplet } from "./types";
import { strFromU8, unzipSync } from "fflate";
import { newId } from "../newId";
import { sha256Hex } from "../sha256";

import { t } from "../i18n/i18n";
import { entryName, rememberStoreEntries } from "./grampletText";
// Provisional -- points at GitHub Pages serving this repo's own
// gramplet-store/ directory once Pages is enabled for it (see
// gramplet-store/README.md). Until then, fetchCatalog() below fails with a
// normal network error, which the Store panel (not yet built) shows as
// "Couldn't reach the Gramplet Store" rather than crashing -- see its own
// doc comment.
/** The Store's listing: every entry's details, never its code
 * (MULTIFILE_GRAMPLETS_PLAN.md). The dev server reads the repo's own
 * gramplet-store/ instead, so Store changes can be tried before they're
 * published. */
export const DEFAULT_CATALOG_URL = import.meta.env.DEV
  ? new URL(`/@fs${__GRAMPLET_STORE_DIR__}/listings/gramplets-en.json`, globalThis.location?.origin ?? "http://localhost").toString()
  : "https://dsblank.github.io/gramps-connect/gramplet-store/listings/gramplets-en.json";

/** Fetches and parses the catalog at `catalogUrl` -- plain, unauthenticated
 * fetch() (public static content, unlike every other request this app
 * makes -- see this file's own top comment). Throws a plain Error with a
 * message fit to show directly in the Store panel on any failure (network
 * error, non-2xx status, invalid JSON, or JSON that isn't an array) rather
 * than letting a raw fetch()/JSON.parse() exception surface -- callers
 * should still wrap this in their own try/catch, since a network failure
 * here is expected/routine (offline, catalog host down), not a bug. */
export async function fetchCatalog(catalogUrl: string = DEFAULT_CATALOG_URL): Promise<CatalogEntry[]> {
  let res: Response;
  try {
    // no-cache: revalidate with the host every time (a cheap 304 when
    // unchanged) instead of reusing a copy for GitHub Pages' max-age=600,
    // so a just-published update shows up when the Store is reopened.
    res = await fetch(catalogUrl, { cache: "no-cache" });
  } catch (err) {
    throw new Error(t("Couldn't reach the Gramplet Store: {error}").replace("{error}", err instanceof Error ? err.message : String(err)));
  }
  if (!res.ok) {
    throw new Error(t("The Gramplet Store answered {status}").replace("{status}", `${res.status} ${res.statusText}`));
  }
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch (err) {
    throw new Error(t("The Gramplet Store's list can't be read: {error}").replace("{error}", err instanceof Error ? err.message : String(err)));
  }
  if (!Array.isArray(parsed)) {
    throw new Error(t("The Gramplet Store's list can't be read: {error}").replace("{error}", "not a list of entries"));
  }
  rememberStoreEntries(parsed as CatalogEntry[]);
  return parsed as CatalogEntry[];
}

/** Resolves a CatalogEntry's picture or download (a path relative to the catalog
 * itself, e.g. "screenshots/hello-table.webp") against the catalog's own URL --
 * `new URL()` handles this correctly regardless of whether `catalogUrl`
 * ends in a filename (catalog.json) or a directory, since it always
 * resolves relative to the last path *segment* being replaced, exactly
 * like an `<a href>` on a normal web page. */
export function resolveCatalogAssetUrl(catalogUrl: string, relativeUrl: string): string {
  return new URL(relativeUrl, catalogUrl).toString();
}

/** The installed Gramplet (if any) whose `sourceId` matches `entry.id` --
 * how the Store panel decides whether to show "Install" or "Installed"/
 * "Update available" for a given catalog entry. A catalog entry installed
 * more than once (nothing prevents that -- see installFromCatalog()'s own
 * doc comment) returns whichever match `installed` lists first. */
/** Whether this Gramps Connect is too old for `entry`: its `requires`
 * (e.g. "1.16") is newer than the running version. Compared as numbers,
 * part by part; a missing part counts as 0. */
export function needsNewerApp(entry: CatalogEntry, appVersion: string = __APP_VERSION__): boolean {
  if (!entry.requires) return false;
  const need = entry.requires.split(".").map((n) => parseInt(n, 10) || 0);
  const have = appVersion.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(need.length, have.length); i++) {
    const a = need[i] ?? 0;
    const b = have[i] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

export function findInstalledEntry(installed: Gramplet[], catalogId: string): Gramplet | undefined {
  return installed.find((g) => g.sourceId === catalogId);
}

/** Whether `entry` has a newer `version` than the one `gramplet` was last
 * installed/updated from. False (not "unknown") when `gramplet` wasn't
 * installed from this entry at all (`sourceId` mismatch, or never
 * installed) -- callers that already matched the two via
 * findInstalledEntry() won't hit that case, but this stays safe to call
 * on an arbitrary pair regardless. Plain inequality, not real semver
 * ordering -- flags "different", not "newer" specifically; good enough
 * since the catalog is the single source of truth an installed copy is
 * only ever compared against, never rolled back client-side. */
export function hasCatalogUpdate(gramplet: Gramplet, entry: CatalogEntry): boolean {
  return gramplet.sourceId === entry.id && gramplet.sourceVersion !== entry.version;
}

/** Whether `gramplet`'s own `code` has been hand-edited since it was last
 * installed/updated from the catalog -- Update should confirm with the
 * viewer before overwriting when this is true, rather than silently
 * discarding their changes. False for a Gramplet that was never installed
 * from the catalog at all (no `sourceCodeHash` to compare against). */
export function wasEditedSinceInstall(gramplet: Gramplet): boolean {
  return gramplet.sourceCodeHash !== undefined && hashCode(gramplet.code) !== gramplet.sourceCodeHash;
}

/** Builds the in-memory Gramplet a fresh install of `entry` becomes -- not
 * yet uploaded. Exported mainly for testing; installFromCatalog() is the
 * real entry point. `defaultViewKey`, when given, scopes `views` to just
 * that type and seeds `addedViews` with it too (in-memory only --
 * uploadGramplet() strips `addedViews` before writing, same as
 * GrampletEditDialog.tsx's own newGramplet(); a caller wanting the newly
 * installed Gramplet to actually show up as a tab immediately still needs
 * to call writeLocalAddedViews(built.id, built.addedViews) itself after a
 * successful install, exactly as PyodidePocPanel.tsx's "Create new
 * Gramplet" flow already does) -- omitted, it's installed usable
 * everywhere but shown nowhere yet, same "deliberate curation" default
 * newGramplet() uses. */
/** What Install / Update download: the entry's zip, checked against the
 * listing's SHA-256. A zip holding only gramplet.json and gramplet.py is
 * installed as an ordinary single-file Gramplet (stored as JSON, which
 * older Gramps Connect versions can read too); one with other files is
 * kept as a zip. */
export interface CatalogEntryContent {
  code: string;
  zip?: Uint8Array;
  /** The entry's README.md and README.<lang>.md files, from its
   * gramplet.json (see build-gramplet-catalog.mjs). */
  readme?: string;
  readmeTranslations?: Record<string, string>;
}

export async function fetchCatalogEntryContent(entry: CatalogEntry, catalogUrl: string = DEFAULT_CATALOG_URL): Promise<CatalogEntryContent> {
  if (!entry.url || !entry.sha256) throw new Error(t('The Gramplet Store entry "{name}" has no download.').replace("{name}", entryName(entry)));
  const res = await fetch(resolveCatalogAssetUrl(catalogUrl, entry.url), { cache: "no-cache" });
  if (!res.ok) throw new Error(t('The Gramplet Store answered {status} for "{name}"').replace("{status}", `${res.status} ${res.statusText}`).replace("{name}", entryName(entry)));
  const bytes = new Uint8Array(await res.arrayBuffer());
  const hex = await sha256Hex(bytes);
  if (hex !== entry.sha256) throw new Error(t('The download for "{name}" doesn\'t match the Gramplet Store\'s listing, so it wasn\'t installed.').replace("{name}", entryName(entry)));
  const names: string[] = [];
  const entries = unzipSync(bytes, {
    filter: (f) => {
      if (!f.name.endsWith("/")) names.push(f.name);
      return f.name === "gramplet.py" || f.name === "gramplet.json";
    },
  });
  if (!entries["gramplet.py"]) throw new Error(t('The download for "{name}" has no gramplet.py.').replace("{name}", entryName(entry)));
  const code = strFromU8(entries["gramplet.py"]);
  const onlyCode = names.every((n) => n === "gramplet.py" || n === "gramplet.json");
  return { code, ...(onlyCode ? {} : { zip: bytes }), ...readmeFromSettings(entries["gramplet.json"]) };
}

/** An entry's help, in English and other languages. */
export interface StoreReadme {
  readme: string;
  readmeTranslations?: Record<string, string>;
}

/** An entry's current help, from its `readmeUrl`; null when it can't be
 * had. Newer than the copy in the download, which stays as it was when its
 * version was published. */
export async function fetchStoreReadme(readmeUrl: string, catalogUrl: string = DEFAULT_CATALOG_URL): Promise<StoreReadme | null> {
  try {
    const res = await fetch(resolveCatalogAssetUrl(catalogUrl, readmeUrl), { cache: "no-cache" });
    if (!res.ok) return null;
    const { readme, readmeTranslations } = readmeFromSettings(new Uint8Array(await res.arrayBuffer()));
    return readme ? { readme, readmeTranslations } : null;
  } catch {
    return null;
  }
}

/** What to install for `entry`: its download, with the Store's current help. */
async function fetchEntryToInstall(entry: CatalogEntry): Promise<CatalogEntryContent> {
  const [content, help] = await Promise.all([
    fetchCatalogEntryContent(entry),
    entry.readmeUrl ? fetchStoreReadme(entry.readmeUrl) : null,
  ]);
  return { ...content, ...help };
}

/** `readme` and `readmeTranslations` from a download's gramplet.json (or
 * an entry's help file), keeping only the usable ones. */
function readmeFromSettings(bytes: Uint8Array | undefined): Pick<CatalogEntryContent, "readme" | "readmeTranslations"> {
  if (!bytes) return {};
  let settings: { readme?: unknown; readmeTranslations?: unknown };
  try {
    settings = JSON.parse(strFromU8(bytes));
  } catch {
    return {};
  }
  const out: Pick<CatalogEntryContent, "readme" | "readmeTranslations"> = {};
  if (typeof settings.readme === "string" && settings.readme.trim()) out.readme = settings.readme;
  const given = settings.readmeTranslations;
  if (given && typeof given === "object") {
    const translations = Object.fromEntries(
      Object.entries(given).filter(([lang, text]) => /^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang) && typeof text === "string" && text.trim()),
    ) as Record<string, string>;
    if (Object.keys(translations).length) out.readmeTranslations = translations;
  }
  return out;
}

export function buildGrampletFromCatalogEntry(entry: CatalogEntry, content: CatalogEntryContent, defaultViewKey?: string): Gramplet {
  return {
    id: newId(),
    label: entry.name,
    description: entry.description,
    author: entry.author,
    source: entry.source,
    help: entry.help,
    readme: content.readme,
    readmeTranslations: content.readmeTranslations,
    translations: entry.translations,
    code: content.code,
    zip: content.zip,
    views: defaultViewKey ? [defaultViewKey] : entry.views,
    addedViews: defaultViewKey ? [defaultViewKey] : [],
    listensToSelection: entry.listensToSelection,
    listensToFilter: entry.listensToFilter,
    kind: entry.kind,
    category: entry.category,
    allowChanges: entry.allowChanges,
    sourceId: entry.id,
    sourceVersion: entry.version,
    sourceCodeHash: hashCode(content.code),
  };
}

/** Installs `entry` as a brand new Gramplet (a new Media object, a new
 * `id` -- see buildGrampletFromCatalogEntry()) and returns it with its
 * freshly assigned `handle` attached, the same shape fetchGramplets()
 * itself returns. Nothing stops installing the same catalog entry more
 * than once (each call makes an unrelated new Gramplet) -- that's a
 * deliberate non-restriction, not an oversight: e.g. installing "Filter"
 * twice to hand-customize one copy while keeping the stock one around is
 * a legitimate thing to want, and enforcing "only one copy of any given
 * sourceId" would need tracking removal history to not just re-block a
 * reinstall after someone deletes their only copy. */
export async function installFromCatalog(entry: CatalogEntry, defaultViewKey?: string): Promise<Gramplet> {
  const built = buildGrampletFromCatalogEntry(entry, await fetchEntryToInstall(entry), defaultViewKey);
  const handle = await uploadGramplet(built);
  return { ...built, handle };
}

/** Overwrites `installed`'s code/description/views/listening flags/kind/
 * category/allowChanges with `entry`'s current content and bumps its
 * `sourceVersion`/`sourceCodeHash` to match -- same PUT saveGrampletManifest() already
 * uses for an ordinary hand-edit save. Deliberately leaves `label`
 * untouched (a viewer's own rename of the tab is not "content" the
 * catalog owns) and `addedViews`/`handle`/`id`/`sourceId` alone (identity
 * and per-viewer tab placement, not something an update should disturb).
 *
 * Does NOT check wasEditedSinceInstall() itself -- whether to warn (and
 * how) before calling this on a hand-edited copy is a UI decision (the
 * Store panel's job), not something this logic-layer function should
 * decide unilaterally; call wasEditedSinceInstall(installed) first and
 * confirm with the viewer before calling this if it returns true. */
export async function updateFromCatalog(installed: Gramplet, entry: CatalogEntry): Promise<Gramplet> {
  if (!installed.handle) {
    throw new Error(t("Cannot update a Gramplet that hasn't been uploaded yet"));
  }
  const content = await fetchEntryToInstall(entry);
  const updated: Gramplet = {
    ...installed,
    // A name nobody changed follows the Store's, so it stays translatable
    // (grampletText.ts); a renamed one is the viewer's own.
    label: installed.label === installed.translations?.en?.name ? entry.name : installed.label,
    description: entry.description,
    author: entry.author,
    source: entry.source,
    help: entry.help,
    readme: content.readme,
    readmeTranslations: content.readmeTranslations,
    translations: entry.translations,
    code: content.code,
    zip: content.zip,
    views: entry.views,
    listensToSelection: entry.listensToSelection,
    listensToFilter: entry.listensToFilter,
    kind: entry.kind,
    category: entry.category,
    allowChanges: entry.allowChanges,
    sourceVersion: entry.version,
    sourceCodeHash: hashCode(content.code),
  };
  await saveGrampletManifest(installed.handle, updated);
  return updated;
}

/** Deletes the Media object backing an installed Gramplet -- a thin
 * wrapper over jobsApi.ts's own deleteMedia(), the same generic Media
 * delete every other Media-backed feature in this app already uses (see
 * DeleteButton.tsx), not a second delete mechanism specific to Gramplets. */
export async function removeGramplet(handle: string): Promise<void> {
  const token = await getToken();
  await deleteMedia(token, handle);
}
