// Walking up GOV's hierarchy from one place, keeping only the kinds of place
// asked for (civil and settlement unless more are chosen), and turning what
// was found into proposed Gramps places with dated "enclosed by" links. Pure
// apart from fetching records, which the caller can replace (tests do).
//
// GOV's hierarchy is far richer than a Gramps tree: a municipality may sit
// in districts, parishes, a court district and a registry office at once.
// A parent of a kind not asked for is skipped, but the walk goes on through
// it, so a district behind a registry office isn't lost; the link then
// holds only while both did. Church and court places aren't gone through:
// they have hierarchies of their own (parish, deanery, diocese...) that
// don't lead back to civil places, and would use up the walk's requests.
import { Modifier, gregorianSdn, type GrampsDate } from "@gramps-connect/gramps-date";
import {
  DEFAULT_GOV_GROUPS, fetchGovObject, govDate, govPlace,
  type GovDated, type GovObject, type GovPlace, type GovPlaceName, type GovTime, type GovTypeGroup, type GovTypeInfo,
} from "./govApi";

/** A dated "part of" link kept by the walk. */
export interface GovWalkLink {
  /** The GOV id of the enclosing place. */
  ref: string;
  /** When it held, as GOV gives it (combined, when it passed through
   * skipped places). */
  dated: GovDated;
  date: GrampsDate | null;
  /** The skipped places it passed through, nearest first. */
  via: string[];
}

export interface GovWalkPlace {
  place: GovPlace;
  /** Steps up from the starting place (0 for it). */
  depth: number;
  parents: GovWalkLink[];
}

export interface GovWalkResult {
  rootId: string;
  /** The places kept, the starting place first, then by depth. */
  places: Map<string, GovWalkPlace>;
  /** Stopped early at the cap on records or depth. */
  truncated: boolean;
  /** Ids GOV had no record for (or only a merged-away one). */
  missing: string[];
}

export interface GovWalkOptions {
  groups?: ReadonlySet<GovTypeGroup>;
  /** The most records to fetch. */
  maxObjects?: number;
  /** The most steps up from the starting place. */
  maxDepth?: number;
  /** The most skipped places one link may pass through. */
  maxVia?: number;
  signal?: AbortSignal;
  fetch?: (id: string, signal?: AbortSignal) => Promise<GovObject | null>;
}

// ---- combining dates

const sdn = (year: number, month: number, day: number) => gregorianSdn(year, month, day);

/** A GOV date as its two ends ("always" where open), or a single year. */
function ends(d: GovDated): { begin?: GovTime; end?: GovTime; year?: number } {
  if (d.timespan) return { begin: d.timespan.begin, end: d.timespan.end };
  const begin = d.beginYear !== undefined ? { jd: sdn(d.beginYear, 1, 1), precision: 0 } : undefined;
  const end = d.endYear !== undefined ? { jd: sdn(d.endYear, 12, 31), precision: 0 } : undefined;
  if (!begin && !end && d.year !== undefined) return { year: d.year };
  return { begin, end };
}

/** When two links both held: the later start and the earlier end. A single
 * year ("so in 1885") stays as it is, as long as the other link could hold
 * then. Null when they never held together. */
export function overlapGovDates(a: GovDated, b: GovDated): GovDated | null {
  const x = ends(a);
  const y = ends(b);
  if (x.year !== undefined || y.year !== undefined) {
    const [single, other] = x.year !== undefined ? [x, y] : [y, x];
    const year = single.year!;
    if (other.year !== undefined) return other.year === year ? { year } : null;
    if (other.begin && sdn(year, 12, 31) < other.begin.jd) return null;
    if (other.end && sdn(year, 1, 1) > other.end.jd) return null;
    return { year };
  }
  const begin = !x.begin ? y.begin : !y.begin ? x.begin : x.begin.jd >= y.begin.jd ? x.begin : y.begin;
  const end = !x.end ? y.end : !y.end ? x.end : x.end.jd <= y.end.jd ? x.end : y.end;
  if (begin && end && begin.jd > end.jd) return null;
  if (!begin && !end) return {};
  return { timespan: { ...(begin && { begin }), ...(end && { end }) } };
}

function link(ref: string, dated: GovDated, via: string[]): GovWalkLink {
  return { ref, dated, date: govDate(dated), via };
}

// ---- the walk

/** Kinds of place with their own hierarchies, not walked through when
 * they're left out. */
const OWN_HIERARCHY: ReadonlySet<GovTypeGroup> = new Set(["church", "court"]);

/** Types the walk never goes into: 71 Staatenbund, which GOV uses for
 * confederations and alliances above countries (German Confederation,
 * League of Nations, European Union, United Nations). */
const ABOVE_COUNTRIES: ReadonlySet<number> = new Set([71]);

/** Whether a record is of a kind asked for: any of its types in a chosen
 * group. */
function wanted(place: GovPlace, groups: ReadonlySet<GovTypeGroup>): boolean {
  return place.types.some((t) => groups.has(t.group));
}

/** Walks up from a GOV record, breadth first, keeping the places of the
 * chosen kinds and the dated links between them. */
export async function walkGov(rootId: string, opts: GovWalkOptions = {}): Promise<GovWalkResult> {
  const groups = opts.groups ?? DEFAULT_GOV_GROUPS;
  const maxObjects = opts.maxObjects ?? 60;
  const maxDepth = opts.maxDepth ?? 10;
  const maxVia = opts.maxVia ?? 2;
  const get = opts.fetch ?? fetchGovObject;

  const fetched = new Map<string, GovPlace | null>();
  const missing: string[] = [];
  let truncated = false;

  /** A record, or null when GOV has none, or undefined past the cap. */
  async function load(id: string): Promise<GovPlace | null | undefined> {
    if (fetched.has(id)) return fetched.get(id);
    if (fetched.size >= maxObjects) {
      truncated = true;
      return undefined;
    }
    opts.signal?.throwIfAborted();
    const obj = await get(id, opts.signal);
    const place = obj && !obj.deprecated ? govPlace(obj) : null;
    fetched.set(id, place);
    if (!place) missing.push(id);
    return place;
  }

  const root = await load(rootId);
  if (!root) throw new Error(`GOV has no record ${rootId}`);
  const places = new Map<string, GovWalkPlace>([[rootId, { place: root, depth: 0, parents: [] }]]);
  const queue = [rootId];

  while (queue.length) {
    const id = queue.shift()!;
    const node = places.get(id)!;
    const direct: GovWalkLink[] = [];
    const passed: GovWalkLink[] = [];

    // Follows one "part of" link: keeps it if its target is wanted, else
    // goes on through the target to its own parents.
    const follow = async (ref: string, dated: GovDated, via: string[]) => {
      if (ref === id || via.includes(ref)) return; // a loop
      const parent = await load(ref);
      if (!parent || parent.types.some((t) => ABOVE_COUNTRIES.has(t.code))) return;
      if (wanted(parent, groups)) {
        (via.length ? passed : direct).push(link(ref, dated, via));
        return;
      }
      if (via.length >= maxVia || parent.types.every((t) => OWN_HIERARCHY.has(t.group))) return;
      for (const p of parent.partOf) {
        const both = overlapGovDates(dated, p.dated);
        if (both) await follow(p.ref, both, [...via, ref]);
      }
    };

    for (const p of node.place.partOf) await follow(p.ref, p.dated, []);
    // A place reached directly needs no second, indirect link to it.
    const directRefs = new Set(direct.map((l) => l.ref));
    const seen = new Set<string>();
    for (const l of passed) {
      const key = l.ref + JSON.stringify(l.dated);
      if (directRefs.has(l.ref) || seen.has(key)) continue;
      seen.add(key);
      direct.push(l);
    }
    node.parents = direct;

    for (const l of node.parents) {
      if (places.has(l.ref)) continue;
      const parent = fetched.get(l.ref)!;
      const depth = node.depth + 1;
      places.set(l.ref, { place: parent, depth, parents: [] });
      if (depth < maxDepth) queue.push(l.ref);
      else truncated = true;
    }
  }
  return { rootId, places, truncated, missing };
}

// ---- proposed places

export interface GovProposedPlace {
  govId: string;
  /** The name to show: in the tree's language where GOV has one. */
  name: GovPlaceName;
  /** GOV's other names, each with its language and date. */
  altNames: GovPlaceName[];
  /** A Gramps place type, or GOV's German name as a custom type. */
  placeType: string;
  /** GOV's type it came from (its latest), or null when GOV gives none. */
  govType: GovTypeInfo | null;
  coords: [lat: number, lon: number] | null;
  url: string;
  wikidata: string[];
  depth: number;
  /** Dated links to the places it was part of, among those proposed. */
  enclosedBy: GovWalkLink[];
}

/** Whether a name still holds at its latest (no end date). */
function current(n: GovPlaceName): boolean {
  const m = n.date?.modifier;
  return m === undefined || m === Modifier.FROM || m === Modifier.ABOUT || m === Modifier.AFTER;
}

/** The name to give a place: one in the language asked for, else one that
 * still holds, else the first; a current one wins among equals. The rest
 * become alternative names. */
export function chooseGovName(names: GovPlaceName[], lang: string): { name: GovPlaceName; altNames: GovPlaceName[] } | null {
  if (!names.length) return null;
  const base = lang.toLowerCase().split(/[-_]/)[0];
  const inLang = base ? names.filter((n) => n.lang === base) : [];
  const name = inLang.find(current) ?? inLang[0] ?? names.find(current) ?? names[0];
  const seen = new Set([key(name)]);
  const altNames: GovPlaceName[] = [];
  for (const n of names) {
    if (seen.has(key(n))) continue;
    seen.add(key(n));
    altNames.push(n);
  }
  return { name, altNames };
}

function key(n: GovPlaceName): string {
  return `${n.value}\u0000${n.lang}\u0000${JSON.stringify(n.date?.dateval ?? null)}\u0000${n.date?.modifier ?? ""}`;
}

/** Records named in more languages than this are taken to list
 * translations (a country's name in Danish, Russian, ...), and don't say
 * which languages the area's places are named in. */
const LOCAL_MAX_LANGUAGES = 3;

/** How far up the walk the area's own languages are read: the place and
 * its municipality and district, not the empires above them. */
const LOCAL_DEPTH = 2;

/** The languages the area's own places are named in: those of the place
 * and the places just above it that are named in only a few languages
 * (Ohlau: German and Polish). */
export function localGovLanguages(walk: GovWalkResult): Set<string> {
  const out = new Set<string>();
  for (const { place, depth } of walk.places.values()) {
    if (depth > LOCAL_DEPTH) continue;
    const langs = new Set(place.names.map((n) => n.lang).filter(Boolean));
    if (langs.size <= LOCAL_MAX_LANGUAGES) langs.forEach((l) => out.add(l));
  }
  return out;
}

/** Leaves out the plain translations among a place's other names: an
 * undated name is kept only in one of `keep` (the place formats'
 * languages and the area's own), a language the place has a dated name
 * in, or with no language. Dated names are always kept: they're its
 * history. */
export function withoutTranslations(names: GovPlaceName[], all: GovPlaceName[], keep: ReadonlySet<string>): GovPlaceName[] {
  const dated = new Set(all.filter((n) => n.date).map((n) => n.lang));
  return names.filter((n) => n.date || !n.lang || keep.has(n.lang) || dated.has(n.lang));
}

/** The places a walk found, as Gramps places to propose, in the walk's
 * order. Places in `leaveOut` (never the starting place) aren't proposed;
 * whatever was part of one is linked to what that one was part of instead,
 * for the time both held. `languages`: the place formats' languages, whose
 * names are always kept (see withoutTranslations). */
export function proposeGovPlaces(
  walk: GovWalkResult, lang: string, leaveOut: ReadonlySet<string> = new Set(), languages: string[] = [lang],
): GovProposedPlace[] {
  const out: GovProposedPlace[] = [];
  const keep = new Set([...localGovLanguages(walk), ...languages.map((l) => l.toLowerCase().split(/[-_]/)[0]).filter(Boolean)]);
  for (const [id, node] of walk.places) {
    if (id !== walk.rootId && leaveOut.has(id)) continue;
    const names = chooseGovName(node.place.names, lang) ?? { name: { value: id, lang: "", date: null }, altNames: [] };
    const t = node.place.types[0] ?? null;
    out.push({
      govId: id,
      name: names.name,
      altNames: withoutTranslations(names.altNames, node.place.names, keep),
      placeType: t ? t.gramps ?? t.name : "Unknown",
      govType: t ? { code: t.code, group: t.group, name: t.name, gramps: t.gramps } : null,
      coords: node.place.coords,
      url: node.place.url,
      wikidata: node.place.wikidata,
      depth: node.depth,
      enclosedBy: linksPast(walk, node.parents, leaveOut),
    });
  }
  return out;
}

/** A place's links, with each link to a left-out place replaced by that
 * place's own links (dates overlapped). */
function linksPast(walk: GovWalkResult, links: GovWalkLink[], leaveOut: ReadonlySet<string>, depth = 0): GovWalkLink[] {
  const out: GovWalkLink[] = [];
  for (const l of links) {
    if (!leaveOut.has(l.ref) || l.ref === walk.rootId) {
      out.push(l);
      continue;
    }
    if (depth > walk.places.size) continue; // a loop
    const past = walk.places.get(l.ref)?.parents ?? [];
    for (const p of linksPast(walk, past, leaveOut, depth + 1)) {
      const both = overlapGovDates(l.dated, p.dated);
      if (both) out.push(link(p.ref, both, [...l.via, l.ref, ...p.via]));
    }
  }
  // Two routes to the same place at the same time: keep one.
  const seen = new Set<string>();
  return out.filter((l) => {
    const k = l.ref + JSON.stringify(l.dated);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
