// GOV, the Geschichtliches Orts-Verzeichnis (gov.genealogy.net, run by the
// Verein für Computergenealogie): a gazetteer of historical places whose
// names, types and "part of" links each carry their own dates. Read through
// its JSON API, which needs no key and allows browser requests (CORS *).
// Its data is under CC BY-SA 4.0: whatever brings it into a tree credits
// GOV (see GOV_LOOKUP_PLAN.md).
//
// This module only reads GOV and turns what it says into Gramps terms
// (dates, languages, place types). Plain fetch(), not apiFetch(): GOV isn't
// our API. Requests go one at a time, spaced out, and records are cached
// for the session, since walking up a hierarchy asks for the same district
// many times.
import { Calendar, Modifier, gregorianYmd, makeDate, type DatePart, type GrampsDate } from "@gramps-connect/gramps-date";
import govPlaceTypes from "../data/govPlaceTypes.json";

export const GOV_API = "https://gov.genealogy.net/api";
const GOV_ITEM_URL = "https://gov.genealogy.net/item/show/";

/** A point in time: a Julian day number (the same day count Gramps uses)
 * and how much of it is known. */
export interface GovTime {
  jd: number;
  /** 0: the year only (jd is 1 Jan for a start, 31 Dec for an end);
   * 1: year and month; 2: the day. */
  precision: number;
}

export interface GovTimespan {
  begin?: GovTime;
  end?: GovTime;
}

/** When something held: years, or a timespan, or nothing (always). */
export interface GovDated {
  beginYear?: number;
  endYear?: number;
  year?: number;
  timespan?: GovTimespan;
  source?: { ref?: string; page?: string; note?: string }[];
}

export interface GovProperty extends GovDated {
  value: string;
  /** ISO 639-2, e.g. "deu", "pol". */
  lang?: string;
}

export interface GovRelation extends GovDated {
  ref: string;
}

export interface GovObject {
  id: string;
  lastModification?: string;
  /** Set when GOV merged this record into another. */
  deprecated?: string;
  name?: GovProperty[];
  type?: GovProperty[];
  partOf?: GovRelation[];
  position?: { lat: number; lon: number; height?: number; type?: string };
  url?: GovProperty[];
  externalReference?: GovProperty[];
}

// ---- types

export type GovTypeGroup = "civil" | "settlement" | "church" | "court" | "registration" | "geographic" | "site" | "transport" | "other";

export interface GovTypeInfo {
  code: number;
  group: GovTypeGroup;
  /** GOV's German name, e.g. "Landkreis". */
  name: string;
  /** The Gramps place type it becomes, or null for a custom type with GOV's
   * name. */
  gramps: string | null;
}

const TYPES = govPlaceTypes.types as Record<string, { group: GovTypeGroup; name: string; gramps: string | null }>;

/** What a GOV type code means. A code the table doesn't know (GOV added it
 * since) is "other", named by its number. */
export function govType(code: number | string): GovTypeInfo {
  const t = TYPES[String(code)];
  return t ? { code: Number(code), ...t } : { code: Number(code), group: "other", name: `GOV type ${code}`, gramps: null };
}

/** The groups a lookup brings in unless asked for more. */
export const DEFAULT_GOV_GROUPS: ReadonlySet<GovTypeGroup> = new Set(["civil", "settlement"]);

// ---- dates

function part(t: GovTime): DatePart {
  const [year, month, day] = gregorianYmd(t.jd);
  if (t.precision <= 0) return [0, 0, year, false];
  if (t.precision === 1) return [0, month, year, false];
  return [day, month, year, false];
}

/** When a GOV name or link held, as a Gramps date: "from A to B" with both
 * ends, "from A" or "to B" with one (open-ended, as place titles read
 * them), "about" a single year GOV says it held in, null for always. */
export function govDate(d: GovDated): GrampsDate | null {
  let begin: DatePart | null = null;
  let end: DatePart | null = null;
  if (d.timespan) {
    if (d.timespan.begin) begin = part(d.timespan.begin);
    if (d.timespan.end) end = part(d.timespan.end);
  } else {
    if (d.beginYear !== undefined) begin = [0, 0, d.beginYear, false];
    if (d.endYear !== undefined) end = [0, 0, d.endYear, false];
    // A single year says it was so then, not that it held only that year:
    // "about", which a time span widens by the "about" setting.
    if (!begin && !end && d.year !== undefined) return makeDate({ modifier: Modifier.ABOUT, start: [0, 0, d.year], calendar: Calendar.GREGORIAN });
  }
  if (begin && end) {
    if (begin.every((v, i) => v === end![i])) return makeDate({ start: begin });
    return makeDate({ modifier: Modifier.SPAN, start: begin, stop: end });
  }
  if (begin) return makeDate({ modifier: Modifier.FROM, start: begin });
  if (end) return makeDate({ modifier: Modifier.TO, start: end });
  return null;
}

// ---- languages

/** GOV's ISO 639-2 codes (with its own quirks) -> the ISO 639-1 codes
 * Gramps stores. A code not here is kept as GOV gives it. */
const LANGS: Record<string, string> = {
  deu: "de", ger: "de", pol: "pl", ces: "cs", cze: "cs", slk: "sk", slo: "sk", slv: "sl", hun: "hu", hrv: "hr", srp: "sr",
  ron: "ro", rum: "ro", rus: "ru", ukr: "uk", bel: "be", lit: "lt", lav: "lv", est: "et", fin: "fi", swe: "sv", dan: "da",
  nor: "no", nld: "nl", dut: "nl", fra: "fr", fre: "fr", ita: "it", spa: "es", por: "pt", eng: "en", lat: "la", yid: "yi",
  heb: "he", fry: "fy", ltz: "lb", bul: "bg", ell: "el", gre: "el", tur: "tr", hsb: "hsb", dsb: "dsb", csb: "csb", szl: "szl",
  gle: "ga", gla: "gd", cym: "cy", wel: "cy", chi: "zh", zho: "zh", jpn: "ja", ara: "ar", isl: "is", ice: "is", cat: "ca",
  eus: "eu", baq: "eu", glg: "gl",
};

export function govLang(code: string | undefined): string {
  if (!code) return "";
  return LANGS[code] ?? code;
}

// ---- ids and links

export function govUrl(id: string): string {
  return GOV_ITEM_URL + encodeURIComponent(id);
}

/** A GOV id from what someone pasted: the id itself, or a GOV page link. */
export function parseGovId(text: string): string | null {
  const s = text.trim();
  const m = /gov\.genealogy\.net\/item\/(?:show|map|wikihtml)\/([A-Za-z0-9_]+)/.exec(s) ?? /^([A-Z]{6,}[0-9]{2}[A-Z]{2}|[a-z]+_[0-9]+)$/.exec(s);
  return m ? m[1] : null;
}

/** The Wikidata QIDs a GOV record names ("wikidata:Q123"). */
export function govWikidataIds(obj: GovObject): string[] {
  const out: string[] = [];
  for (const r of obj.externalReference ?? []) {
    const m = /^wikidata:(Q\d+)$/i.exec(r.value);
    if (m) out.push(m[1].toUpperCase());
  }
  return out;
}

// ---- requests

/** Time between the starts of two GOV requests. */
const SPACING_MS = 300;
let last: Promise<unknown> = Promise.resolve();
let lastStart = 0;

/** One GET to GOV, after the ones before it, spaced out. Resolves to the
 * response, or null for 404. */
function govGet(url: string, signal?: AbortSignal): Promise<Response | null> {
  const run = last.then(async () => {
    const wait = lastStart + SPACING_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    signal?.throwIfAborted();
    lastStart = Date.now();
    const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GOV: ${res.status} for ${url.replace(GOV_API, "")}`);
    return res;
  });
  last = run.catch(() => undefined);
  return run;
}

/** Records fetched this session. A failed request is forgotten, so asking
 * again retries it. */
const cache = new Map<string, Promise<GovObject | null>>();

/** One GOV record by id, or null when GOV has no such record. */
export function fetchGovObject(id: string, signal?: AbortSignal): Promise<GovObject | null> {
  let p = cache.get(id);
  if (!p) {
    p = govGet(`${GOV_API}/getObject?itemId=${encodeURIComponent(id)}`, signal).then(
      (res) => (res ? (res.json() as Promise<GovObject>) : null),
    );
    cache.set(id, p);
    p.catch(() => cache.delete(id));
  }
  return p;
}

/** The GOV record that names this Wikidata item, or null. */
export async function fetchGovObjectForWikidata(qid: string, signal?: AbortSignal): Promise<GovObject | null> {
  const res = await govGet(`${GOV_API}/getObjectByExternalId?system=wikidata&ref=${encodeURIComponent(qid)}`, signal);
  if (!res) return null;
  const obj = (await res.json()) as GovObject;
  if (obj?.id) cache.set(obj.id, Promise.resolve(obj));
  return obj?.id ? obj : null;
}

/** GOV records with this name (any of its names, any time), optionally only
 * of some types. */
export async function searchGov(name: string, types: number[] = [], signal?: AbortSignal): Promise<GovObject[]> {
  const q = new URLSearchParams({ placename: name });
  if (types.length) q.set("types", types.join(","));
  const res = await govGet(`${GOV_API}/searchByNameAndType?${q}`, signal);
  if (!res) return [];
  const list = (await res.json()) as GovObject[];
  for (const obj of list) if (obj?.id && !cache.has(obj.id)) cache.set(obj.id, Promise.resolve(obj));
  return list.filter((o) => o?.id && !o.deprecated);
}

/** Empties the record cache (for tests). */
export function clearGovCache(): void {
  cache.clear();
}

// ---- a record in Gramps terms

export interface GovPlaceName {
  value: string;
  /** ISO 639-1 where known. */
  lang: string;
  date: GrampsDate | null;
}

export interface GovPlaceLink {
  /** The GOV id of the place it was part of. */
  ref: string;
  date: GrampsDate | null;
  /** When it held, as GOV gives it (for combining with other links). */
  dated: GovDated;
}

export interface GovPlace {
  id: string;
  names: GovPlaceName[];
  /** Its types, latest first (a record with no end date counts as latest). */
  types: (GovTypeInfo & { date: GrampsDate | null })[];
  partOf: GovPlaceLink[];
  coords: [lat: number, lon: number] | null;
  wikidata: string[];
  url: string;
}

/** The latest end of a GOV date, for ordering (open-ended is latest). */
function endKey(d: GovDated): number {
  if (d.timespan) return d.timespan.end ? d.timespan.end.jd : Infinity;
  if (d.endYear !== undefined) return d.endYear * 1000;
  if (d.year !== undefined) return d.year * 1000;
  return Infinity;
}

/** Just the dates of a GOV name or link. */
function datedOnly(d: GovDated): GovDated {
  const { beginYear, endYear, year, timespan } = d;
  return {
    ...(beginYear !== undefined && { beginYear }), ...(endYear !== undefined && { endYear }),
    ...(year !== undefined && { year }), ...(timespan && { timespan }),
  };
}

/** A GOV record as names, types and links with Gramps dates and languages. */
export function govPlace(obj: GovObject): GovPlace {
  const types = [...(obj.type ?? [])]
    .sort((a, b) => endKey(b) - endKey(a))
    .map((t) => ({ ...govType(t.value), date: govDate(t) }));
  return {
    id: obj.id,
    names: (obj.name ?? []).filter((n) => n.value?.trim()).map((n) => ({ value: n.value.trim(), lang: govLang(n.lang), date: govDate(n) })),
    types,
    partOf: (obj.partOf ?? []).map((p) => ({ ref: p.ref, date: govDate(p), dated: datedOnly(p) })),
    coords: obj.position && Number.isFinite(obj.position.lat) && Number.isFinite(obj.position.lon) ? [obj.position.lat, obj.position.lon] : null,
    wikidata: govWikidataIds(obj),
    url: govUrl(obj.id),
  };
}
