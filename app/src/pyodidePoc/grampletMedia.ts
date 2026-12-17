// Gramplets are ordinary Gramps Media objects, classified by a "Gramplet"
// Tag rather than a MIME type -- see project memory (the pyodide-addon-poc
// entry) for why: a genuinely custom MIME type makes gramps-web-api's
// get_default_filename() raise "MIME type not recognized" (it only
// resolves its hard-coded table or Python's stdlib mimetypes database),
// which would need a backend change; tagging instead reuses the exact
// mechanism GENERATED_VIEW already uses for reports/exports
// (`any(t.name == '...' for t in tags)`), no backend change needed.
//
// This makes a Gramplet a real tree object: it syncs to every client and
// travels with a Gramps XML export. Authoring (creating one, or editing an
// existing one's code) is gated on GRAMPLET_AUTHOR_PERMISSION below, above
// ordinary Media edit rights -- see its own doc comment for why (discussion
// #4, F9: an ordinary Editor being able to silently change what code runs
// in another user's browser, under that user's own token, was flagged as a
// real trust problem, not just a load one). That gate is enforced
// client-side only (every caller in this app funnels through it, and
// GrampletEditDialog.tsx checks it again itself as a second line of
// defense) -- gramps-web-api has no dedicated Gramplet permission of its
// own, so the underlying Media object is still technically writable by
// anyone with plain EditObject via the raw API. Closing that for good
// needs a real backend permission, which is out of scope for a
// client-only fix.
import { API_BASE } from "../config";
import { getToken, hasPermissions } from "../auth/auth";
import { fetchPage, parseErrorMessage } from "../store/api";
import { MEDIA_VIEW, type ColumnConfig } from "../store/views";
import { uploadMedia, updateMediaFile, setMediaDesc, getOrCreateTagHandle, tagAndDescribeMedia } from "../store/jobsApi";
import { validateGrampletKindFields } from "./grampletManifest";
import { OBJECT_TYPES } from "./objectEndpoints";
import type { Gramplet } from "./types";
import { apiFetch } from "../store/apiFetch";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { t, N_ } from "../i18n/i18n";
import { fetchOwnUser } from "../store/usersApi";
import { grampletAddedViewsKey } from "../store/storageKeys";

export const GRAMPLET_TAG_NAME = "Gramplet";
const GRAMPLET_MIME = "application/json";

/** The permission every Gramplet-authoring entry point in this app gates
 * on (PyodidePocPanel.tsx's "Create new Gramplet" and per-tab edit-pencil,
 * MediaGrampletEditButton.tsx, MenuBar.tsx's "Add Gramplet…",
 * GrampletEditDialog.tsx itself) -- deliberately Owner-tier, not the plain
 * `EditObject` any Editor already has for every other Media object.
 * gramps-web-api has no permission of its own for "may author Gramplet
 * code" (it's an ordinary Media object server-side), so this reuses
 * `EditTree`: the closest existing Owner-tier permission in meaning, since
 * a Gramplet's code runs in *every viewer's* browser once they add it to
 * their own view, not just the author's -- the same "affects the tree for
 * everyone, not just your own edit" character `EditTree` already gates
 * elsewhere. */
export const GRAMPLET_AUTHOR_PERMISSION = "EditTree";

export function canAuthorGramplets(): boolean {
  return hasPermissions(GRAMPLET_AUTHOR_PERMISSION);
}

// Per-user, per-browser "which of my views does this Gramplet show a tab
// on" -- discussion #4, F9's other half: this used to be `addedViews` on
// the shared manifest itself (toggled via PyodidePocPanel.tsx's (+)/(-)
// glyphs, written back with the same saveGrampletManifest() PUT authoring
// uses), so one person's "add to my People view" pushed a tab into every
// other viewer's People view too, with no choice of their own in it. Now
// local-only, same localStorage-per-key pattern PyodidePocPanel.tsx's own
// panel `height`/`collapsed` already use -- never written back to the
// tree, and (unlike those two) not something authoring needs to touch, so
// removing a Gramplet from your own view needs no permission at all.
const addedViewsStorageKey = grampletAddedViewsKey;

/** This browser's own choice of which views show `grampletId` as a tab, or
 * null if never set here -- callers fall back to the Gramplet's own
 * (legacy, pre-F9) manifest `addedViews` in that case, see
 * effectiveAddedViews() below. */
function readLocalAddedViews(grampletId: string): string[] | null {
  try {
    const raw = localStorage.getItem(addedViewsStorageKey(grampletId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((v) => typeof v === "string") ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLocalAddedViews(grampletId: string, viewKeys: string[]): void {
  try {
    localStorage.setItem(addedViewsStorageKey(grampletId), JSON.stringify(viewKeys));
  } catch {
    // Storage full/unavailable -- the (+)/(-) toggle just won't stick
    // across a reload, not worth surfacing as an error over.
  }
}

/** Which views `gramplet` actually shows a tab on, in *this* browser --
 * this browser's own localStorage choice if it's ever touched the (+)/(-)
 * toggle for this Gramplet, else the value its manifest was saved with
 * (only ever non-empty for a Gramplet saved before F9 shipped -- see
 * normalizeGramplet() below, which is why an untouched *new* Gramplet
 * correctly starts out added to no view at all rather than every view). */
export function effectiveAddedViews(gramplet: Gramplet): string[] {
  const local = gramplet.id ? readLocalAddedViews(gramplet.id) : null;
  return local ?? gramplet.addedViews ?? [];
}

function isGramplet(value: unknown): value is Gramplet {
  if (!value || typeof value !== "object") return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.id === "string" &&
    typeof g.label === "string" &&
    (g.description === undefined || typeof g.description === "string") &&
    typeof g.code === "string" &&
    (g.views === undefined || (Array.isArray(g.views) && g.views.every((v) => typeof v === "string"))) &&
    (g.addedViews === undefined ||
      (Array.isArray(g.addedViews) && g.addedViews.every((v) => typeof v === "string"))) &&
    (g.listensToSelection === undefined || typeof g.listensToSelection === "boolean") &&
    (g.listensToFilter === undefined || typeof g.listensToFilter === "boolean") &&
    (g.sourceId === undefined || typeof g.sourceId === "string") &&
    (g.author === undefined || typeof g.author === "string") &&
    (g.help === undefined || typeof g.help === "string") &&
    (g.readme === undefined || typeof g.readme === "string") &&
    (g.readmeTranslations === undefined ||
      (typeof g.readmeTranslations === "object" &&
        g.readmeTranslations !== null &&
        Object.values(g.readmeTranslations).every((v) => typeof v === "string"))) &&
    (g.translations === undefined ||
      (typeof g.translations === "object" &&
        g.translations !== null &&
        Object.values(g.translations).every((v) => typeof v === "object" && v !== null))) &&
    (g.sourceVersion === undefined || typeof g.sourceVersion === "string") &&
    (g.sourceCodeHash === undefined || typeof g.sourceCodeHash === "string") &&
    validateGrampletKindFields(g) === null
  );
}

/** Fills in `views` when a manifest doesn't have it (the 3 seed examples,
 * uploaded before the field existed) -- "every object type" is exactly the
 * behavior those Gramplets already had (selectable everywhere), so this
 * keeps that rather than having them silently become unselectable the
 * moment this feature landed. `addedViews` gets no such fallback: a
 * missing value there means either the same pre-`addedViews` seed examples
 * (which showed as a tab everywhere before this app tracked *where*
 * separately from *can run where*, so `[]` -- not added to anything until
 * a viewer explicitly adds it via effectiveAddedViews()'s own localStorage
 * layer -- is a deliberate, one-time behavior change, not a bug) or,
 * post-F9, *every* Gramplet going forward, since authoring no longer
 * writes this field to the tree at all (see saveGrampletManifest()/
 * uploadGramplet() below) -- see effectiveAddedViews() for the per-viewer
 * value this manifest-level one now only ever seeds as a legacy default.
 * Also attaches `handle` (the Media object's own, not part of the stored
 * JSON -- see types.ts). */
function normalizeGramplet(gramplet: Gramplet, handle: string): Gramplet {
  return {
    ...gramplet,
    views: gramplet.views ?? OBJECT_TYPES,
    addedViews: gramplet.addedViews ?? [],
    handle,
  };
}

/** A zip Gramplet's settings and its code (see MULTIFILE_GRAMPLETS_PLAN.md);
 * every other file in the zip is a module or data the code may use. */
const ZIP_MANIFEST = "gramplet.json";
const ZIP_CODE = "gramplet.py";
const GRAMPLET_ZIP_MIME = "application/zip";

function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/** A Gramplet's Media file: a JSON manifest, or a zip holding
 * gramplet.json (the manifest without `code`), gramplet.py, and other
 * files the code imports. */
function parseGrampletFile(bytes: Uint8Array, checksum: string): unknown {
  if (!isZip(bytes)) return JSON.parse(strFromU8(bytes));
  const entries = unzipSync(bytes, { filter: (f) => f.name === ZIP_MANIFEST || f.name === ZIP_CODE });
  if (!entries[ZIP_MANIFEST] || !entries[ZIP_CODE]) throw new Error(t("The zip has no {0} or {1}.").replace("{0}", ZIP_MANIFEST).replace("{1}", ZIP_CODE));
  const manifest = JSON.parse(strFromU8(entries[ZIP_MANIFEST]));
  return { ...manifest, code: strFromU8(entries[ZIP_CODE]), zip: bytes, zipChecksum: checksum };
}

/** The zip's other files (not gramplet.json / gramplet.py), name -> size,
 * in name order. Empty for a Gramplet that isn't a zip. */
export function grampletZipFiles(gramplet: Gramplet): { name: string; size: number }[] {
  if (!gramplet.zip) return [];
  const files: { name: string; size: number }[] = [];
  unzipSync(gramplet.zip, {
    filter: (f) => {
      if (f.name !== ZIP_MANIFEST && f.name !== ZIP_CODE && !f.name.endsWith("/")) files.push({ name: f.name, size: f.originalSize });
      return false;
    },
  });
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

/** One file of a zip Gramplet, as text (shown read-only in the editor). */
export function grampletZipFileText(gramplet: Gramplet, name: string): string {
  if (!gramplet.zip) return "";
  const entries = unzipSync(gramplet.zip, { filter: (f) => f.name === name });
  return entries[name] ? strFromU8(entries[name]) : "";
}

/** What to store as a Gramplet's Media file: a zip Gramplet is written back
 * as a zip (its other files kept as they were), any other as JSON. */
function grampletFile(gramplet: Gramplet): { blob: Blob; mime: string } {
  const { handle: _handle, addedViews: _addedViews, zip, zipChecksum: _zipChecksum, ...manifest } = gramplet;
  if (!zip) return { blob: new Blob([JSON.stringify(manifest, null, 2)], { type: GRAMPLET_MIME }), mime: GRAMPLET_MIME };
  const { code, ...settings } = manifest;
  const entries: Record<string, Uint8Array> = unzipSync(zip);
  entries[ZIP_MANIFEST] = strToU8(JSON.stringify(settings, null, 2));
  entries[ZIP_CODE] = strToU8(code);
  const bytes = zipSync(entries);
  return { blob: new Blob([bytes as BlobPart], { type: GRAMPLET_ZIP_MIME }), mime: GRAMPLET_ZIP_MIME };
}

/** Asks for a Gramplet zip file and adds it to the tree as a new Gramplet
 * (MenuBar.tsx's "Upload Gramplet Zip…"): checked the way a loaded one is,
 * then uploaded unchanged as one "Gramplet"-tagged Media object. */
export async function uploadGrampletZip(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isZip(bytes)) throw new Error(t("That file is not a zip file."));
  const gramplet = parseGrampletFile(bytes, "");
  if (!isGramplet(gramplet)) throw new Error(t("The zip's {0} is not a valid Gramplet.").replace("{0}", ZIP_MANIFEST));
  const token = await getToken();
  // A zip that doesn't say who wrote it is taken to be the uploader's own,
  // like a Gramplet written in the editor; gramplet.json is rewritten to
  // say so, the other files kept as they are.
  let blob = new Blob([bytes as BlobPart], { type: GRAMPLET_ZIP_MIME });
  if (!gramplet.author) {
    const user = await fetchOwnUser(token).catch(() => null);
    const author = user ? user.full_name?.trim() || user.name : "";
    if (author) blob = grampletFile({ ...gramplet, author }).blob;
  }
  const handle = await uploadMedia(token, blob, GRAMPLET_ZIP_MIME);
  const tagHandle = await getOrCreateTagHandle(token, GRAMPLET_TAG_NAME);
  await tagAndDescribeMedia(token, handle, gramplet.label, tagHandle);
  return handle;
}

/** The only column fetchGramplets()'s tag query needs beyond `handle`
 * (which fetchPage() always selects): the Media object's file checksum,
 * which gramps-web-api recomputes on every file PUT (and serves as that
 * file's own ETag) -- so (handle, checksum) identifies a manifest's exact
 * content, unlike `change`, whose one-second resolution can miss a second
 * edit in the same second. */
const CHECKSUM_COLUMN: ColumnConfig = { key: "checksum", label: N_("Checksum"), select: "checksum", sqlType: "TEXT" };

/** Parsed manifests by Media handle, each with the checksum it was parsed
 * from -- see fetchGramplets(). `gramplet: null` remembers a file that
 * wasn't a valid manifest, so a bad upload isn't re-downloaded every load
 * either. Module-level: shared by every PyodidePocPanel/dialog for the
 * life of the page, and safe to keep across a user/tree switch since an
 * entry is only ever reused for the same handle *and* content. */
const manifestCache = new Map<string, { checksum: string; gramplet: Gramplet | null }>();

let inFlight: Promise<Gramplet[]> | null = null;

/** Every Media object tagged "Gramplet", with its raw file content parsed
 * as a Gramplet manifest. A tagged Media whose content isn't valid JSON in
 * that shape is skipped (logged, not thrown) rather than failing the whole
 * panel over one bad upload -- the same "don't let one bad row sink the
 * list" posture the rest of this app takes with cached data.
 *
 * Always re-runs the tag query (one request), but only downloads the
 * `/file` of a Gramplet that's new or whose checksum changed since it was
 * last parsed -- so a PyodidePocPanel remount (e.g. People -> Home ->
 * Families) or a reload triggered by some unrelated Media edit costs 1
 * request instead of 1 + one per Gramplet. Concurrent callers share one
 * in-flight load (React StrictMode's double mount, several panels/dialogs
 * at once); pass `fresh` from a caller that's reacting to a change it knows
 * happened *after* any load already in flight began (a live-sync "media"
 * notification, the end of a save), so it can't be handed that older,
 * possibly pre-change result. */
export function fetchGramplets({ fresh = false }: { fresh?: boolean } = {}): Promise<Gramplet[]> {
  if (!inFlight || fresh) {
    const load = loadGramplets().finally(() => {
      if (inFlight === load) inFlight = null;
    });
    inFlight = load;
  }
  return inFlight;
}

async function loadGramplets(): Promise<Gramplet[]> {
  const token = await getToken();
  const { page } = await fetchPage(
    MEDIA_VIEW,
    token,
    null,
    false,
    `any(t.name == ${JSON.stringify(GRAMPLET_TAG_NAME)} for t in tags)`,
    MEDIA_VIEW.orderBy,
    100,
    [CHECKSUM_COLUMN]
  );
  const seen = new Set<string>();
  const gramplets = await Promise.all(
    page.items.map(async (item): Promise<Gramplet | null> => {
      seen.add(item.handle);
      const checksum = typeof item.checksum === "string" ? item.checksum : "";
      const cached = manifestCache.get(item.handle);
      if (cached && checksum && cached.checksum === checksum) return cached.gramplet;
      let bytes: Uint8Array;
      try {
        const res = await apiFetch(`${API_BASE}/api/media/${encodeURIComponent(item.handle)}/file`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(await parseErrorMessage(res));
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        // A failed download isn't cached -- it's retried next load.
        console.warn(`[gramplets] skipping ${item.handle}:`, err);
        return null;
      }
      let gramplet: Gramplet | null = null;
      try {
        const manifest = parseGrampletFile(bytes, checksum);
        if (!isGramplet(manifest)) throw new Error("not a valid Gramplet manifest");
        gramplet = normalizeGramplet(manifest, item.handle);
      } catch (err) {
        console.warn(`[gramplets] skipping ${item.handle}:`, err);
      }
      if (checksum) manifestCache.set(item.handle, { checksum, gramplet });
      return gramplet;
    })
  );
  for (const handle of manifestCache.keys()) {
    if (!seen.has(handle)) manifestCache.delete(handle);
  }
  return gramplets.filter((g): g is Gramplet => g !== null);
}

/** One Gramplet's manifest by its Media handle, normalized the same way
 * fetchGramplets() does -- used by GrampletEditDialog.tsx (opening the
 * editor) rather than re-deriving from the already-fetched list, since
 * that list may be stale by the time a dialog opened from it is saved. */
export async function fetchGrampletManifest(handle: string): Promise<Gramplet> {
  const token = await getToken();
  const res = await apiFetch(`${API_BASE}/api/media/${encodeURIComponent(handle)}/file`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const manifest = parseGrampletFile(new Uint8Array(await res.arrayBuffer()), res.headers.get("ETag")?.replace(/"/g, "") ?? "");
  if (!isGramplet(manifest)) throw new Error("not a valid Gramplet manifest");
  return normalizeGramplet(manifest, handle);
}

/** Replaces an existing Gramplet's content in place (PUT, same handle) and
 * keeps `desc` mirroring its `label` -- called by GrampletEditDialog.tsx's
 * Save. Strips `handle` before writing -- it's runtime-only metadata (see
 * types.ts), never part of the stored JSON itself -- and `addedViews`:
 * post-F9 that's a per-viewer localStorage preference
 * (effectiveAddedViews()), never written back to the shared manifest, so
 * an author saving a code edit can't accidentally push their own
 * PyodidePocPanel tab layout onto every other viewer's. */
export async function saveGrampletManifest(handle: string, gramplet: Gramplet): Promise<void> {
  const token = await getToken();
  const { blob, mime } = grampletFile(gramplet);
  await updateMediaFile(token, handle, blob, mime);
  await setMediaDesc(token, handle, gramplet.label);
}

/** Uploads `gramplet` as a new "Gramplet"-tagged Media object: POST the
 * manifest as plain application/json (uploadMedia), get-or-create the
 * Gramplet tag, then set desc/tag_list (tagAndDescribeMedia) -- the same
 * three-step promotion jobsPromote.ts already does for reports/exports.
 * Strips `addedViews` for the same reason saveGrampletManifest() does --
 * see its own doc comment. The creating tab's own "show up here
 * immediately" behavior (PyodidePocPanel.tsx's "Create new Gramplet")
 * instead seeds *that browser's* localStorage preference after this
 * resolves, from the in-memory value newGramplet() set on the
 * not-yet-uploaded object -- see GrampletEditDialog.tsx's handleSave(). */
export async function uploadGramplet(gramplet: Gramplet): Promise<string> {
  const token = await getToken();
  const { blob, mime } = grampletFile(gramplet);
  const handle = await uploadMedia(token, blob, mime);
  const tagHandle = await getOrCreateTagHandle(token, GRAMPLET_TAG_NAME);
  await tagAndDescribeMedia(token, handle, gramplet.label, tagHandle);
  return handle;
}
