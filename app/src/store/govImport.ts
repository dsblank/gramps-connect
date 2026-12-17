// Bringing a GOV lookup into the tree (GOV_LOOKUP_PLAN.md, step 4): find
// which proposed places the tree already has, then write the rest as ONE
// transaction through POST /api/transactions/ -- one History entry, one
// Undo -- with a GOV Source and a Citation on every place, as GOV's licence
// (CC BY-SA 4.0) asks.
//
// The place being edited isn't written here: it's open in an editor, so
// what GOV adds to it goes into the editor's form (rootPatch), shown before
// it's saved, as the Wikidata lookup does. Places already in the tree only
// gain things -- names they don't have, links, a GOV link, coordinates when
// they have none -- and never lose or change what they had.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { blank, loadRecords, recordFields, type GrampsClass, type GrampsRecord } from "./board/records";
import { validateRecords } from "./board/validate";
import { assignGrampsIds } from "./grampsIds";
import type { GovPlaceName } from "./govApi";
import type { GovProposedPlace } from "./govWalk";
import { createHandle } from "./objectsApi";
import { PLACE_TYPE_VALUES } from "./placeDisplay";
import { draftPlaceTitle, placeTitleFollowsName } from "./placeIndex";
import { getViewStore } from "./registry";
import { postTransaction, type TransactionItem } from "./transactionsApi";

import { t } from "../i18n/i18n";
export const GOV_SOURCE_TITLE = "GOV – Geschichtliches Orts-Verzeichnis";
const GOV_SOURCE_AUTHOR = "Verein für Computergenealogie e.V.";
const GOV_SITE = "https://gov.genealogy.net";
const GOV_LICENCE_NOTE =
  "Place names, types and dated hierarchy from GOV, the Geschichtliches Orts-Verzeichnis " +
  `(${GOV_SITE}), run by the ${GOV_SOURCE_AUTHOR} ` +
  "Shared under the Creative Commons Attribution-ShareAlike 4.0 International licence (CC BY-SA 4.0, " +
  "https://creativecommons.org/licenses/by-sa/4.0/): credit GOV, and keep this licence on this data " +
  "when passing it on.";
const URL_TYPE = "GOV";
const WIKIDATA_URL_TYPE = "Wikidata";

// ---- matching places already in the tree

export interface GovMatch {
  record: GrampsRecord;
  /** "gov": it has this GOV link; "wikidata": the same Wikidata item;
   * "name": same name and type, a guess to check. */
  by: "gov" | "wikidata" | "name";
}

const QUERY_LIMIT = 200;

/** Places matching a query, in Gramps' internal form. */
async function queryPlaces(whereExpr: string): Promise<GrampsRecord[]> {
  const res = await apiFetch(`${API_BASE}/api/places/query/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ select: recordFields("Place"), where_expr: whereExpr, limit: QUERY_LIMIT }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const { items } = (await res.json()) as { items: Record<string, unknown>[] };
  return items.map((item) => ({ _class: "Place", ...item }) as GrampsRecord);
}

/** A string literal for a query (single-quoted, backslash-escaped). */
function quote(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

function urlPaths(record: Record<string, unknown>): string[] {
  return ((record.urls as { path?: string }[] | undefined) ?? []).map((u) => u.path ?? "");
}

/** The GOV ids a place links to. */
export function govIdsOf(record: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const path of urlPaths(record)) {
    const m = /gov\.genealogy\.net\/item\/(?:show|map|wikihtml)\/([A-Za-z0-9_]+)/.exec(path);
    if (m) out.push(m[1]);
  }
  return out;
}

/** The Wikidata items a place links to. */
export function wikidataIdsOf(record: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const path of urlPaths(record)) {
    const m = /wikidata\.org\/wiki\/(Q\d+)$/i.exec(path.trim());
    if (m) out.push(m[1].toUpperCase());
  }
  return out;
}

/** A place type as Gramps stores it. */
export function placeTypeValue(name: string): { _class: "PlaceType"; value: number; string: string } {
  const known = Object.prototype.hasOwnProperty.call(PLACE_TYPE_VALUES, name) && name !== "Custom";
  return { _class: "PlaceType", value: known ? PLACE_TYPE_VALUES[name] : 0, string: known ? "" : name };
}

function sameType(stored: unknown, name: string): boolean {
  const want = placeTypeValue(name);
  const t = (stored ?? {}) as { value?: number; string?: string };
  return t.value === want.value && (want.value !== 0 || (t.string ?? "") === want.string);
}

const norm = (s: string) => s.normalize("NFC").trim().toLowerCase();

/** The places above `handles` in the tree, nearest first, each once (a
 * place may have several, e.g. over different periods). */
export async function treeAncestors(handles: string[], maxDepth = 10): Promise<GrampsRecord[]> {
  const out: GrampsRecord[] = [];
  const seen = new Set<string>();
  let level = handles.filter(Boolean);
  for (let depth = 0; depth < maxDepth && level.length; depth++) {
    const fresh = level.filter((h) => !seen.has(h));
    fresh.forEach((h) => seen.add(h));
    if (!fresh.length) break;
    const records = await loadRecords("Place", fresh);
    const next: string[] = [];
    for (const h of fresh) {
      const r = records[h];
      if (!r) continue;
      out.push(r);
      for (const ref of (r.placeref_list as { ref?: string }[] | undefined) ?? []) if (ref.ref) next.push(ref.ref);
    }
    level = next;
  }
  return out;
}

/** A place's names: its name (and, for a name holding a whole title, its
 * first part) and its alternative names, for comparing. */
function namesOf(record: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  const all = [record.name, ...((record.alt_names as unknown[] | undefined) ?? [])] as { value?: string }[];
  for (const n of all) {
    const v = n?.value ?? "";
    if (!v.trim()) continue;
    out.add(norm(v));
    out.add(norm(v.split(",")[0]));
  }
  return out;
}

/** Which proposed places (other than the one being edited) the tree
 * already has. In order of confidence: a place with this GOV link; a place
 * above the edited one whose Wikidata item GOV says is this record
 * (`byWikidata`); a place with the record's Wikidata item; a place above
 * the edited one with one of its names (any type); anywhere in the tree,
 * one of its names and the same type, a guess to check. Each existing
 * place stands for one GOV place at most. */
export async function findGovMatches(
  places: GovProposedPlace[],
  options: { rootId: string; editedHandle: string; ancestors?: GrampsRecord[]; byWikidata?: Map<string, GrampsRecord> },
): Promise<Map<string, GovMatch>> {
  const wanted = places.filter((p) => p.govId !== options.rootId);
  const out = new Map<string, GovMatch>();
  const used = new Set<string>([options.editedHandle]);
  const take = (govId: string, record: GrampsRecord, by: GovMatch["by"]) => {
    if (out.has(govId) || used.has(record.handle)) return;
    out.set(govId, { record, by });
    used.add(record.handle);
  };
  if (!wanted.length) return out;
  const open = () => wanted.filter((p) => !out.has(p.govId));

  const byGov = await queryPlaces(wanted.map((p) => `like(urls, ${quote(`%gov.genealogy.net/item/%/${p.govId}%`)})`).join(" or "));
  for (const p of wanted) {
    const hit = byGov.find((r) => govIdsOf(r).includes(p.govId));
    if (hit) take(p.govId, hit, "gov");
  }

  for (const p of open()) {
    const hit = options.byWikidata?.get(p.govId);
    if (hit) take(p.govId, hit, "wikidata");
  }

  const qids = open().flatMap((p) => p.wikidata);
  if (qids.length) {
    const byQid = await queryPlaces(qids.map((q) => `like(urls, ${quote(`%wikidata.org/wiki/${q}%`)})`).join(" or "));
    for (const p of open()) {
      const hit = byQid.find((r) => wikidataIdsOf(r).some((q) => p.wikidata.includes(q)));
      if (hit) take(p.govId, hit, "wikidata");
    }
  }

  const ownNames = (p: GovProposedPlace) => new Set([p.name, ...p.altNames].map((n) => norm(n.value)));
  for (const p of open()) {
    const own = ownNames(p);
    const hit = (options.ancestors ?? []).find((r) => !used.has(r.handle) && [...namesOf(r)].some((n) => own.has(n)));
    if (hit) take(p.govId, hit, "name");
  }

  const rest = open();
  const names = [...new Set(rest.flatMap((p) => [p.name, ...p.altNames].map((n) => n.value)))];
  if (names.length) {
    const byName = await queryPlaces(names.map((n) => `name.value == ${quote(n)}`).join(" or "));
    for (const p of rest) {
      const own = ownNames(p);
      const hit = byName.find((r) => !used.has(r.handle) && own.has(norm(((r.name ?? {}) as { value?: string }).value ?? "")) && sameType(r.place_type, p.placeType));
      if (hit) take(p.govId, hit, "name");
    }
  }
  return out;
}

// ---- what to write

/** The GOV Source already in the tree, if any. */
export async function findGovSource(): Promise<GrampsRecord | null> {
  const res = await apiFetch(`${API_BASE}/api/sources/query/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ select: recordFields("Source"), where_expr: `title == ${quote(GOV_SOURCE_TITLE)}`, limit: 1 }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const { items } = (await res.json()) as { items: Record<string, unknown>[] };
  return items[0] ? ({ _class: "Source", ...items[0] } as GrampsRecord) : null;
}

/** "Stored": Gramps' internal form, for the transaction. "Form": the form
 * the place editor holds (types as words). */
type Shape = "stored" | "form";

function dateOf(date: GrampsDate | null): Record<string, unknown> {
  return blank("Date", date ? { ...date, _class: "Date" } : {});
}

function sameDate(a: unknown, b: Record<string, unknown>): boolean {
  const x = (a ?? blank("Date")) as Record<string, unknown>;
  return x.modifier === b.modifier && JSON.stringify(x.dateval) === JSON.stringify(b.dateval);
}

function isEmptyDate(d: unknown): boolean {
  const x = d as { dateval?: number[]; text?: string } | null | undefined;
  return !x || ((x.dateval ?? []).slice(0, 3).every((v) => !v) && (x.dateval ?? []).length <= 4 && !x.text);
}

function placeName(n: GovPlaceName): Record<string, unknown> {
  return blank("PlaceName", { value: n.value, lang: n.lang, date: dateOf(n.date) });
}

function url(path: string, type: string, shape: Shape): Record<string, unknown> {
  return blank("Url", { path, type: shape === "stored" ? { _class: "UrlType", value: 0, string: type } : type });
}

export function wikidataUrl(qid: string): string {
  return `https://www.wikidata.org/wiki/${qid}`;
}

export interface GovSaveInput {
  /** The proposed places, the one being edited among them. */
  places: GovProposedPlace[];
  rootId: string;
  /** The place being edited: its handle and the editor's current form. */
  edited: { handle: string; data: Record<string, unknown> };
  /** Places the tree already has, by GOV id (accepted matches only). */
  matches: Map<string, GrampsRecord>;
  /** Type changes made on the review screen, by GOV id. */
  types?: Map<string, string>;
  /** The GOV Source, when the tree has one. */
  source: GrampsRecord | null;
  /** Places (handles) already citing GOV for this GOV id, so a second
   * lookup doesn't cite it twice. */
  cited: Set<string>;
  /** The day the lookup was made, for the citations. */
  today: GrampsDate;
  newHandle?: () => string;
}

export interface GovSavePlan {
  adds: GrampsRecord[];
  updates: { old: GrampsRecord; new: GrampsRecord }[];
  /** Changes for the editor's form of the place being edited, or null. */
  rootPatch: Record<string, unknown> | null;
  /** New places, and existing places that gain something. */
  created: number;
  updated: number;
}

/** Works out every record to add or change. Pure. */
export function planGovSave(input: GovSaveInput): GovSavePlan {
  const newHandle = input.newHandle ?? createHandle;
  const adds: GrampsRecord[] = [];
  const handles = new Map<string, string>([[input.rootId, input.edited.handle]]);
  for (const p of input.places) {
    if (p.govId === input.rootId) continue;
    handles.set(p.govId, input.matches.get(p.govId)?.handle ?? newHandle());
  }

  let source = input.source;
  if (!source) {
    const note = blank<GrampsRecord>("Note", {
      handle: newHandle(), gramps_id: "",
      text: blank("StyledText", { string: GOV_LICENCE_NOTE }),
    });
    source = blank<GrampsRecord>("Source", {
      handle: newHandle(), gramps_id: "", title: GOV_SOURCE_TITLE, author: GOV_SOURCE_AUTHOR, pubinfo: GOV_SITE,
      note_list: [note.handle],
    });
    adds.push(source, note);
  }

  const citationFor = (p: GovProposedPlace): string => {
    const c = blank<GrampsRecord>("Citation", {
      handle: newHandle(), gramps_id: "", source_handle: source!.handle, page: p.url, date: dateOf(input.today),
    });
    adds.push(c);
    return c.handle;
  };

  const typeOf = (p: GovProposedPlace) => input.types?.get(p.govId) ?? p.placeType;

  /** `place` with everything GOV adds to it, in the given shape. */
  const enrich = (place: Record<string, unknown>, p: GovProposedPlace, shape: Shape, handle: string): Record<string, unknown> | null => {
    let changed = false;
    const next: Record<string, unknown> = { ...place };

    const name = (place.name ?? {}) as { value?: string };
    const altNames = [...((place.alt_names as Record<string, unknown>[] | undefined) ?? [])];
    if (!(name.value ?? "").trim()) {
      next.name = placeName(p.name);
      changed = true;
    }
    // A name holding a whole title ("Coburg, Saxe-Coburg-Saalfeld, ...")
    // already has its first part as a name.
    const known = namesOf({ name: next.name, alt_names: altNames });
    for (const n of [p.name, ...p.altNames]) {
      if (known.has(norm(n.value))) continue;
      known.add(norm(n.value));
      altNames.push(placeName(n));
      changed = true;
    }
    next.alt_names = altNames;

    const refs = [...((place.placeref_list as Record<string, unknown>[] | undefined) ?? [])];
    const filled = new Set<number>();
    for (const l of p.enclosedBy) {
      const ref = handles.get(l.ref);
      if (!ref || ref === handle) continue;
      const date = dateOf(l.date);
      if (refs.some((r) => r.ref === ref && sameDate(r.date, date))) continue;
      // An undated link to the same place gets GOV's date (filling in,
      // not changing); a second one is added beside it.
      const undated = refs.findIndex((r, i) => r.ref === ref && isEmptyDate(r.date) && !filled.has(i));
      if (undated >= 0 && !isEmptyDate(date)) {
        refs[undated] = { ...refs[undated], date };
        filled.add(undated);
      } else {
        refs.push(blank("PlaceRef", { ref, date }));
      }
      changed = true;
    }
    next.placeref_list = refs;

    const paths = new Set(urlPaths(place));
    const urls = [...((place.urls as Record<string, unknown>[] | undefined) ?? [])];
    if (!govIdsOf(place).includes(p.govId)) {
      urls.push(url(p.url, URL_TYPE, shape));
      changed = true;
    }
    for (const q of p.wikidata) {
      if (wikidataIdsOf(place).includes(q) || paths.has(wikidataUrl(q))) continue;
      urls.push(url(wikidataUrl(q), WIKIDATA_URL_TYPE, shape));
      changed = true;
    }
    next.urls = urls;

    if (p.coords && !String(place.lat ?? "").trim() && !String(place.long ?? "").trim()) {
      next.lat = String(p.coords[0]);
      next.long = String(p.coords[1]);
      changed = true;
    }

    const type = place.place_type;
    const unknownType = shape === "stored"
      ? !type || (type as { value?: number }).value === -1
      : !type || type === "Unknown";
    if (unknownType && typeOf(p) !== "Unknown") {
      next.place_type = shape === "stored" ? placeTypeValue(typeOf(p)) : typeOf(p);
      changed = true;
    }

    if (!input.cited.has(handle)) {
      next.citation_list = [...((place.citation_list as string[] | undefined) ?? []), citationFor(p)];
      changed = true;
    }
    return changed ? next : null;
  };

  const updates: { old: GrampsRecord; new: GrampsRecord }[] = [];
  const pending = new Map<string, Record<string, unknown>>();
  let created = 0;
  let rootPatch: Record<string, unknown> | null = null;
  for (const p of input.places) {
    const handle = handles.get(p.govId)!;
    if (p.govId === input.rootId) {
      const next = enrich(input.edited.data, p, "form", handle);
      if (next) {
        const patch: Record<string, unknown> = {};
        for (const k of ["name", "alt_names", "placeref_list", "urls", "lat", "long", "place_type", "citation_list"]) {
          if (next[k] !== input.edited.data[k]) patch[k] = next[k];
        }
        rootPatch = patch;
      }
      continue;
    }
    const existing = input.matches.get(p.govId);
    if (existing) {
      const next = enrich(existing, p, "stored", handle);
      if (next) {
        updates.push({ old: existing, new: next as GrampsRecord });
        pending.set(handle, next);
      }
      continue;
    }
    const fresh = blank<GrampsRecord>("Place", {
      handle, gramps_id: "", name: placeName(p.name), place_type: placeTypeValue(typeOf(p)),
    });
    const next = enrich(fresh, p, "stored", handle)!;
    next.title = "";
    adds.push(next as GrampsRecord);
    pending.set(handle, next);
    created++;
  }

  // Titles, now that every place's links are known: a new place gets the
  // title its hierarchy builds (what it shows with automatic titles off);
  // an existing one only when its title was following its hierarchy.
  for (const r of adds) {
    if (r._class === "Place") r.title = draftPlaceTitle(r, pending) ?? ((r.name as { value?: string }).value ?? "");
  }
  for (const u of updates) {
    const name = ((u.old.name ?? {}) as { value?: string }).value ?? "";
    if (placeTitleFollowsName(u.old) && !name.includes(",")) {
      const title = draftPlaceTitle(u.new, pending);
      if (title != null) u.new.title = title;
    }
  }
  return { adds, updates, rootPatch, created, updated: updates.length };
}

/** Places (by handle) that already cite the GOV Source for their own GOV
 * page. */
export async function placesCitingGov(source: GrampsRecord | null, places: { handle: string; citations: string[]; url: string }[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!source) return out;
  const all = places.flatMap((p) => p.citations);
  if (!all.length) return out;
  const citations = await loadRecords("Citation", all);
  for (const p of places) {
    if (p.citations.some((h) => citations[h]?.source_handle === source.handle && citations[h]?.page === p.url)) out.add(p.handle);
  }
  return out;
}

export interface GovSaved {
  message: string;
  transaction: TransactionItem[];
  created: number;
  updated: number;
}

/** Writes a plan as one transaction. Resolves to null when there's nothing
 * to write outside the editor's form. */
export async function saveGovPlan(plan: GovSavePlan, message: string): Promise<GovSaved | null> {
  if (!plan.adds.length && !plan.updates.length) return null;
  if (!canChangeData()) throw new Error(t("Adding places needs Editor rights or above."));
  const needIds = plan.adds.filter((r) => !r.gramps_id);
  const { objects } = needIds.length ? await assignGrampsIds(await getToken(), needIds, { builtInFallback: true }) : { objects: [] };
  const ids = new Map(objects.map((o) => [String(o.handle), String(o.gramps_id)]));
  const adds = plan.adds.map((r) => (ids.has(r.handle) ? { ...r, gramps_id: ids.get(r.handle)! } : r));
  if (adds.some((r) => !r.gramps_id)) throw new Error(t("No Gramps ID could be picked for a new record"));
  // The endpoint doesn't check what it stores.
  validateRecords([...adds, ...plan.updates.map((u) => u.new)]);
  const items: TransactionItem[] = [
    ...adds.map((r): TransactionItem => ({ type: "add", _class: r._class, handle: r.handle, old: null, new: r })),
    ...plan.updates.map((u): TransactionItem => ({ type: "update", _class: u.old._class, handle: u.old.handle, old: u.old, new: u.new })),
  ];
  const transaction = await postTransaction(items, { message });
  for (const cls of new Set(items.map((i) => i._class as GrampsClass))) {
    const view = { Place: "place", Source: "source", Citation: "citation", Note: "note" }[cls as string];
    if (view) getViewStore(view).requeryDebounced();
  }
  return { message, transaction, created: plan.created, updated: plan.updated };
}
