// Client-side Wikidata lookup for WikidataPlaceLookupDialog.tsx (see the
// plan, WIKIDATA_PLACE_LOOKUP_PLAN.md): search a place name, then walk its
// P131 ("located in the administrative territorial entity") chain up to the
// root, reading each level's P625 (coordinate location) and P31 (instance
// of, used to guess a Gramps PlaceType). No gramps-web-api involvement at
// all -- both calls hit Wikidata directly from the browser, the same way
// gramps-web's own queryNominatim() (src/api.js) calls Nominatim directly
// with no backend proxy. Confirmed live (2026-09-06) that both endpoints
// below send `access-control-allow-origin: *`, so this works cross-origin
// with no CORS proxy needed.
//
// The original research prototype (a Python script) set a descriptive
// User-Agent per Wikidata's request-etiquette -- not reproduced here: fetch()
// treats User-Agent as a forbidden header a page can't override, so the
// browser's own default is sent instead. Nothing about the read-only,
// unauthenticated endpoints used here requires more than that.
//
// fetchWikidataGeoshape below is the third call, added 2026-09-09 (see the
// plan's geoshape follow-up): a P3896 claim, when present, names a Commons
// `Data:*.map` page holding this level's boundary as GeoJSON -- also called
// directly from the browser, also `access-control-allow-origin: *` when the
// same `origin=*` param is used.
import type { Feature } from "geojson";
import wikidataPlaceTypes from "../data/wikidataPlaceTypes.json";

const WIKIDATA_API = "https://www.wikidata.org/w/api.php";
const WIKIDATA_ENTITY_DATA = "https://www.wikidata.org/wiki/Special:EntityData";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";

/** Max P131 hops to walk before giving up -- guards a malformed/cyclic
 * chain from hanging the lookup. Matches the plan's "~8" cap; every real
 * city->county->state->country->(root) chain seen during research was 3-4
 * hops deep. */
const MAX_CHAIN_DEPTH = 8;

export interface WikidataSearchResult {
  qid: string;
  label: string;
  /** Usually already names the state/country (e.g. "capital city of the
   * U.S. state of Indiana and seat of Marion County" for Indianapolis) --
   * what makes picking the right result out of same-named candidates easy
   * without an extra query. Null for the rare hit with none. */
  description: string | null;
  /** The alias the search matched on, when it matched one rather than the
   * label (e.g. "Hamilton, Indiana" for the town labelled "Hamilton"); null
   * for a label match. Used by rankWikidataResults. */
  matchedAlias: string | null;
  /** Known to be a Wikimedia disambiguation page (set on the candidates
   * fetchDisambiguationCandidates lists; search results leave it unset). */
  isDisambiguation?: boolean;
}

/** One page of searchWikidata's results. */
export interface WikidataSearchPage {
  results: WikidataSearchResult[];
  /** Offset to pass back for the next page; null when there are no more. */
  nextOffset: number | null;
}

/** wbsearchentities' own per-request maximum for anonymous callers. */
export const WIKIDATA_SEARCH_PAGE_SIZE = 50;

/** A label as a Gramps PlaceName wants it: `lang` is the code the tree's
 * place formats ask for ("de", "pt_BR"), not Wikidata's own ("pt-br"), so
 * a format's language matches it exactly; "" for a language-neutral one. */
export interface WikidataLabel {
  value: string;
  lang: string;
}

/** One level of a walked P131 chain, leaf (the searched place) first. */
export interface WikidataPlaceNode {
  qid: string;
  /** The label in the first requested language that has one (see
   * fetchWikidataChain), else a language-neutral, English or any label. */
  label: string;
  labelLang: string;
  /** Labels in the other requested languages, where they exist and differ
   * from `label`: a place's alternative names, for place formats in those
   * languages. */
  altLabels: WikidataLabel[];
  /** Wikidata's aliases ("KY", "Commonwealth of Kentucky", "USA") in the
   * requested languages plus language-neutral ("mul") ones. Used only to
   * recognize a place the tree already has under another name -- never
   * written to a new place, unlike altLabels. */
  aliases: string[];
  lat: number | null;
  long: number | null;
  /** Raw P31 ("instance of") QIDs -- kept around for callers that want to
   * show/debug the type guess, not just the guess itself. */
  instanceOf: string[];
  /** A Gramps PlaceType label (e.g. "City", "County", "State", "Country" --
   * see gramps/gen/lib/placetype.py's _DATAMAP, whose exact strings this
   * must match for gramps-web-api's fix_object_dict to recognize it as the
   * built-in type rather than a custom one) guessed from `instanceOf`, or
   * null when nothing in `instanceOf` is in the guess table -- callers
   * should fall back to a free-text custom type using `label` in that case,
   * and let the user correct a wrong guess before anything is created. */
  placeType: string | null;
  /** P3896 ("geoshape")'s value, when present -- the title of a `Data:*.map`
   * page on Wikimedia Commons holding this level's boundary as GeoJSON (see
   * fetchWikidataGeoshape). Most levels have none; that's normal, not an
   * error -- see WIKIDATA_PLACE_LOOKUP_PLAN.md's geoshape follow-up. */
  geoshapeTitle: string | null;
}

/** `P31` (instance of) QID -> Gramps PlaceType label, generated from
 * Wikidata's own ontology by scripts/update-wikidata-place-types.mjs (run
 * that script by hand to refresh as Wikidata's classes grow) -- see that
 * script's header for how the ~2700 entries are derived and its
 * wikidataPlaceTypeOverrides.json for hand-curated exceptions. Still
 * best-effort: no single Wikidata property cleanly encodes "admin level"
 * consistently across every country's administrative system, so an
 * unrecognized QID still falls through to `placeType: null` (see
 * WikidataPlaceNode) rather than getting a wrong guess. */
const PLACE_TYPE_BY_QID: Record<string, string> = wikidataPlaceTypes.byQid;

function guessPlaceType(instanceOf: string[]): string | null {
  for (const qid of instanceOf) {
    const guess = PLACE_TYPE_BY_QID[qid];
    if (guess) return guess;
  }
  return null;
}

/** Hue (degrees) per Gramps PlaceType, for geoshapeColorFor below -- every
 * county-family outline reads as the same hue next to a state's, so the map
 * still groups by administrative level at a glance. Folded into four
 * families (country / state-scale / county-scale / settlement-scale) now
 * that the expanded guess table (see PLACE_TYPE_BY_QID) can produce many
 * more Gramps types than the original nine-QID table did; an unmapped/
 * custom type gets DEFAULT_HUE's neutral grey rather than joining a bucket
 * it doesn't belong in. */
const HUE_BY_PLACE_TYPE: Record<string, number> = {
  Country: 265, // violet
  State: 210, // blue
  Province: 210,
  Region: 210,
  Department: 210,
  County: 35, // orange
  District: 35,
  Municipality: 35,
  Borough: 35,
  City: 150, // green
  Town: 150,
  Village: 150,
  Hamlet: 150,
  Parish: 150,
  Neighborhood: 150,
};
const DEFAULT_HUE = 0;

/** Deterministic [0,1) hash (FNV-1a) -- stable across sessions/browsers
 * (unlike Math.random), so re-importing the same place always gets the same
 * shade. */
function hashUnit(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const light = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

/** A geoshape overlay's fill: hue from the place's Gramps type (so every
 * county reads as the same family next to a state's outline), lightness/
 * saturation varied by a hash of its QID (so sibling counties are still
 * distinguishable from each other) -- replaces the single fixed default
 * fill every imported outline used to get. QID rather than label/lat-long:
 * it's already fetched, unique, and stable across a later rename (unlike a
 * label) or a coordinate correction (unlike lat/long). */
export function geoshapeColorFor(placeType: string | null, qid: string): string {
  const hue = (placeType ? HUE_BY_PLACE_TYPE[placeType] : undefined) ?? DEFAULT_HUE;
  const unit = hashUnit(qid);
  const saturation = 45 + unit * 25; // 45-70%
  const lightness = 40 + ((unit * 7) % 1) * 20; // 40-60%, decorrelated from saturation
  return hslToHex(hue, saturation, lightness);
}

/** name -> candidate QIDs, via Wikidata's own search endpoint (no API key).
 * It matches the start of labels and aliases only, never descriptions, in
 * Wikidata's own order; `offset` pages past the first
 * WIKIDATA_SEARCH_PAGE_SIZE results (see WikidataSearchPage.nextOffset). */
export async function searchWikidata(
  term: string,
  signal?: AbortSignal,
  language = "en",
  offset = 0
): Promise<WikidataSearchPage> {
  const code = wikidataCodesFor(language)[0] ?? "en";
  const params = new URLSearchParams({
    action: "wbsearchentities",
    search: term,
    language: code,
    uselang: code,
    format: "json",
    limit: String(WIKIDATA_SEARCH_PAGE_SIZE),
    origin: "*", // required for CORS on api.php's anonymous GET (Special:EntityData needs no such param -- see fetchEntity)
  });
  if (offset > 0) params.set("continue", String(offset));
  const res = await fetch(`${WIKIDATA_API}?${params}`, { signal });
  if (!res.ok) {
    throw new Error(`Wikidata search failed (${res.status})`);
  }
  const data = (await res.json()) as {
    search?: {
      id: string;
      label?: string;
      description?: string;
      match?: { type?: string; text?: string };
    }[];
    "search-continue"?: number;
  };
  return {
    results: (data.search ?? []).map((hit) => ({
      qid: hit.id,
      label: hit.label ?? hit.id,
      description: hit.description ?? null,
      matchedAlias: hit.match?.type === "alias" ? hit.match.text ?? null : null,
      // Only a hint, from the English description; picking any hit
      // checks for real (fetchDisambiguationCandidates).
      ...(hit.description === "Wikimedia disambiguation page" ? { isDisambiguation: true } : {}),
    })),
    nextOffset: typeof data["search-continue"] === "number" ? data["search-continue"] : null,
  };
}

/** The fallback for when searchWikidata finds no place: Wikidata's
 * full-text search, which reads descriptions too ("Hamilton Indiana" finds
 * the town described as "town in Indiana"), limited to items with
 * coordinates (P625) so people, films and surnames never come back. Same
 * page size and paging as searchWikidata, still one request per page. */
export async function searchWikidataPlaces(
  term: string,
  signal?: AbortSignal,
  language = "en",
  offset = 0
): Promise<WikidataSearchPage> {
  const code = wikidataCodesFor(language)[0] ?? "en";
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: `${term} haswbstatement:P625`,
    gsrlimit: String(WIKIDATA_SEARCH_PAGE_SIZE),
    prop: "entityterms",
    wbetterms: "label|description",
    wbetlanguage: code,
    uselang: code,
    format: "json",
    origin: "*",
  });
  if (offset > 0) params.set("gsroffset", String(offset));
  const res = await fetch(`${WIKIDATA_API}?${params}`, { signal });
  if (!res.ok) {
    throw new Error(`Wikidata search failed (${res.status})`);
  }
  const data = (await res.json()) as {
    query?: {
      pages?: Record<string, {
        title: string;
        index?: number;
        entityterms?: { label?: string[]; description?: string[] };
      }>;
    };
    continue?: { gsroffset?: number };
  };
  const pages = Object.values(data.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return {
    results: pages.map((page) => ({
      qid: page.title,
      label: page.entityterms?.label?.[0] ?? page.title,
      description: page.entityterms?.description?.[0] ?? null,
      matchedAlias: null,
    })),
    nextOffset: typeof data.continue?.gsroffset === "number" ? data.continue.gsroffset : null,
  };
}

// Head nouns of descriptions Wikidata gives places ("town in Indiana",
// "census designated place in Glenn County", "largest city in ..."). English
// only: in other languages nothing gets this boost, which just leaves
// Wikidata's own order in charge.
const PLACE_HEAD_WORDS = new RegExp(
  "\\b(" + [
    "city", "town", "village", "hamlet", "township", "borough", "county", "parish",
    "municipality", "commune", "settlement", "community", "neighbou?rhood", "suburb",
    "census[- ]designated place", "populated place", "district", "state", "province", "region",
    "country", "capital", "county seat", "department", "canton", "prefecture",
    "oblast", "shire", "island", "locality", "quarter", "ward", "metropolis",
    "seat", "colony", "territory", "kingdom", "duchy", "principality",
    "area", "nation", "republic", "empire", "city-state", "townland", "barangay",
    "voivodeship", "gmina", "comune", "arrondissement", "civil parish",
    // Smaller places a Gramps tree records too (Farm, Building, Street).
    "street", "road", "square", "farm", "building", "cemetery", "graveyard",
    "church", "chapel", "cathedral", "abbey", "priory", "monastery", "castle",
    "manor", "estate", "mansion", "plantation", "mill",
  ].join("|") + ")s?\\b",
  "i"
);

/** "town in Indiana, United States" -> "town": the part of a description
 * before its first in/of/on/near or comma, which is what the thing *is*
 * ("mine in Fremont County" is a mine, not a county). */
function descriptionHead(description: string): string {
  return description.split(/\s(?:in|of|on|near|at|within)\s|,/i)[0];
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Whether a hit's description says it's a place (true) or something else
 * -- a person, film, surname... (false); null when it has no description to
 * tell by. English descriptions only (see PLACE_HEAD_WORDS). */
export function isLikelyPlace(hit: WikidataSearchResult): boolean | null {
  if (!hit.description) return null;
  return PLACE_HEAD_WORDS.test(descriptionHead(hit.description));
}

/** How relevant a search hit is as a *place* for `term`; higher is better. */
export function wikidataRelevance(hit: WikidataSearchResult, term: string): number {
  const query = normalize(term);
  const label = normalize(hit.label);
  const alias = hit.matchedAlias ? normalize(hit.matchedAlias) : null;
  let score = 0;
  if (label === query) score += 40;
  else if (alias === query) score += 30;
  else if (label.startsWith(query)) score += 10;
  // "Hamilton Indiana": the place's whole name, then words narrowing it down.
  else if (query.startsWith(`${label} `)) score += 10;
  if (hit.description && isLikelyPlace(hit)) score += 25;
  if (!hit.description) score -= 5;
  // Each word typed counts most in the name, less in the description, so
  // "Hamilton Indiana" puts the town Hamilton above Wayne Township
  // ("township in Hamilton County, Indiana").
  const labelWords = new Set(label.split(" "));
  const descriptionWords = new Set(hit.description ? normalize(hit.description).split(" ") : []);
  for (const word of query.split(" ")) {
    if (word.length < 2) continue;
    if (labelWords.has(word)) score += 20;
    else if (descriptionWords.has(word)) score += 12;
  }
  return score;
}

/** `results` most relevant first (see wikidataRelevance), keeping
 * Wikidata's own order among equally relevant hits. */
export function rankWikidataResults(results: WikidataSearchResult[], term: string): WikidataSearchResult[] {
  return results
    .map((hit, index) => ({ hit, index, score: wikidataRelevance(hit, term) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ hit }) => hit);
}

interface WikidataSnak {
  mainsnak?: { datavalue?: { value?: unknown } };
}

interface WikidataEntity {
  labels?: Record<string, { value?: string }>;
  descriptions?: Record<string, { value?: string }>;
  aliases?: Record<string, { value?: string }[]>;
  claims?: Record<string, WikidataSnak[]>;
  sitelinks?: Record<string, { site?: string; title?: string; url?: string }>;
}

// The last few entities fetched, so checking a picked item for a
// disambiguation page (fetchDisambiguationCandidates) and then walking its
// chain (fetchWikidataChain) is one request, not two. Successes only.
const ENTITY_CACHE_SIZE = 20;
const entityCache = new Map<string, WikidataEntity>();

async function fetchEntity(qid: string, signal?: AbortSignal): Promise<WikidataEntity> {
  const cached = entityCache.get(qid);
  if (cached) return cached;
  const res = await fetch(`${WIKIDATA_ENTITY_DATA}/${encodeURIComponent(qid)}.json`, { signal });
  if (!res.ok) {
    throw new Error(`Wikidata entity fetch failed for ${qid} (${res.status})`);
  }
  const data = (await res.json()) as { entities: Record<string, WikidataEntity> };
  // A redirected QID comes back under its target's key.
  const entity = data.entities[qid] ?? Object.values(data.entities)[0];
  entityCache.set(qid, entity);
  if (entityCache.size > ENTITY_CACHE_SIZE) entityCache.delete(entityCache.keys().next().value as string);
  return entity;
}

/** Empties fetchEntity's cache (for tests). */
export function clearWikidataEntityCache(): void {
  entityCache.clear();
}

/** P31 value of a "Wikimedia disambiguation page" item. */
const DISAMBIGUATION_QID = "Q4167410";

/** A disambiguation page's own label, and what its Wikipedia page lists. */
export interface WikidataDisambiguation {
  label: string;
  /** The Wikipedia page the candidates came from. */
  pageUrl: string;
  /** Every linked article with a Wikidata item, labelled with its article
   * title ("Richland Township, Benton County, Indiana") and that wiki's
   * short description -- most relevant to `label` first. */
  results: WikidataSearchResult[];
}

/** Most links a disambiguation page's candidates are read from: about
 * three requests' worth, far more than any real one lists. */
const MAX_DISAMBIGUATION_LINKS = 1500;

/** The Wikipedia sitelink to read a disambiguation page's candidates from:
 * the search language's wiki, then English, then any Wikipedia. */
function pickWikipediaSitelink(entity: WikidataEntity, languages: string[]): { title: string; host: string } | null {
  const links = Object.values(entity.sitelinks ?? {}).filter(
    (l) => l.title && l.url && /^https:\/\/[a-z0-9-]+\.wikipedia\.org\//.test(l.url)
  );
  const byCode = (code: string) => links.find((l) => l.site === `${code.replace(/-/g, "_")}wiki`);
  const codes = [...languages.flatMap(wikidataCodesFor), "en"];
  const link = codes.map(byCode).find(Boolean) ?? links[0];
  return link ? { title: link.title!, host: new URL(link.url!).host } : null;
}

/** When `qid` is a Wikimedia disambiguation page, the places it points
 * to; null when it's anything else (callers then walk its chain as
 * usual). The Wikidata item itself holds nothing but a label, so the
 * candidates come from its Wikipedia page's links (one generator query
 * also returning each linked article's QID and short description --
 * `origin=*` makes it CORS-safe, like the Wikidata calls). Links to
 * missing articles and ones with no Wikidata item are dropped, and so are
 * redirects, which usually land on a broader article (a township's
 * redirect to its county) -- except onto another disambiguation page
 * ("Richland Township (disambiguation)"), which is kept so it can be
 * opened in turn. Empty `results` (no Wikipedia page, or nothing usable
 * linked) is still a disambiguation. */
export async function fetchDisambiguationCandidates(
  qid: string,
  languages: string[] = ["en"],
  signal?: AbortSignal
): Promise<WikidataDisambiguation | null> {
  const entity = await fetchEntity(qid, signal);
  if (!readQidList(entity, "P31").includes(DISAMBIGUATION_QID)) return null;
  const { label } = readLabels(entity, qid, languages);
  const sitelink = pickWikipediaSitelink(entity, languages);
  if (!sitelink) return { label, pageUrl: `https://www.wikidata.org/wiki/${qid}`, results: [] };

  type LinkedPage = {
    title: string;
    missing?: boolean;
    description?: string;
    pageprops?: { wikibase_item?: string; disambiguation?: string };
  };
  const pages = new Map<string, LinkedPage>();
  const redirectedTo = new Set<string>();
  let cont: Record<string, string> | undefined;
  do {
    const params = new URLSearchParams({
      action: "query",
      generator: "links",
      titles: sitelink.title,
      gplnamespace: "0",
      gpllimit: "max",
      redirects: "1",
      prop: "pageprops|description",
      ppprop: "wikibase_item|disambiguation",
      format: "json",
      formatversion: "2",
      origin: "*",
      ...cont,
    });
    const res = await fetch(`https://${sitelink.host}/w/api.php?${params}`, { signal });
    if (!res.ok) throw new Error(`Wikipedia lookup failed (${res.status})`);
    const data = (await res.json()) as {
      query?: { pages?: LinkedPage[]; redirects?: { from: string; to: string }[] };
      continue?: Record<string, string>;
    };
    for (const r of data.query?.redirects ?? []) redirectedTo.add(r.to);
    // A continued batch can repeat a page with only the props it adds.
    for (const page of data.query?.pages ?? []) {
      const prev = pages.get(page.title);
      pages.set(page.title, prev ? { ...prev, ...page, pageprops: { ...prev.pageprops, ...page.pageprops } } : page);
    }
    cont = data.continue;
  } while (cont && pages.size < MAX_DISAMBIGUATION_LINKS);

  const results: WikidataSearchResult[] = [];
  for (const page of [...pages.values()].sort((a, b) => a.title.localeCompare(b.title))) {
    const itemQid = page.pageprops?.wikibase_item;
    if (page.missing || !itemQid || itemQid === qid) continue;
    const isDisambiguation = page.pageprops?.disambiguation !== undefined;
    if (redirectedTo.has(page.title) && !isDisambiguation) continue;
    results.push({
      qid: itemQid,
      label: page.title,
      description: page.description ?? null,
      matchedAlias: null,
      isDisambiguation,
    });
  }
  return {
    label,
    pageUrl: `https://${sitelink.host}/wiki/${encodeURIComponent(sitelink.title.replace(/ /g, "_"))}`,
    results: rankWikidataResults(results, label),
  };
}

/** A Gramps language code -> the Wikidata label keys to try for it, best
 * first: "pt_BR" -> ["pt-br", "pt"]. */
function wikidataCodesFor(lang: string): string[] {
  const code = lang.trim().toLowerCase().replace(/_/g, "-");
  if (!code) return [];
  const base = code.split("-")[0];
  return base === code ? [code] : [code, base];
}

function labelIn(entity: WikidataEntity, lang: string): string | null {
  for (const code of wikidataCodesFor(lang)) {
    const value = entity.labels?.[code]?.value;
    if (value) return value;
  }
  return null;
}

/** `languages` in order of preference; the first with a label becomes the
 * name, the rest alternative names. With none, a "mul" (language-neutral)
 * label, then English, then whatever label there is, then the QID. */
function readLabels(entity: WikidataEntity, qid: string, languages: string[]): Pick<WikidataPlaceNode, "label" | "labelLang" | "altLabels"> {
  const found: WikidataLabel[] = [];
  for (const lang of languages) {
    const value = labelIn(entity, lang);
    if (value && !found.some((l) => l.lang === lang)) found.push({ value, lang });
  }
  let primary = found.shift();
  if (!primary) {
    const labels = entity.labels ?? {};
    const mul = labels.mul?.value;
    const [anyCode, anyLabel] = Object.entries(labels).find(([, l]) => l.value) ?? [];
    primary = mul
      ? { value: mul, lang: "" }
      : labels.en?.value
        ? { value: labels.en.value, lang: "en" }
        : anyCode && anyLabel?.value
          ? { value: anyLabel.value, lang: anyCode }
          : { value: qid, lang: "" };
  }
  return {
    label: primary.value,
    labelLang: primary.lang,
    altLabels: found.filter((l) => l.value !== primary.value),
  };
}

/** Aliases in `languages` (best first) and then "mul", deduplicated. */
function readAliases(entity: WikidataEntity, languages: string[]): string[] {
  const out: string[] = [];
  for (const code of [...languages.flatMap(wikidataCodesFor), "mul"]) {
    for (const alias of entity.aliases?.[code] ?? []) {
      if (alias.value && !out.includes(alias.value)) out.push(alias.value);
    }
  }
  return out;
}

/** A place name reduced for comparison: case, periods and apostrophes
 * ignored, other punctuation treated as a space, so "Washington, D.C.",
 * "washington dc" and "Washington DC" are all the same name. Accents are
 * kept: they can tell two real places apart. */
export function normalizePlaceName(name: string): string {
  return name
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[.'\u2019`]/g, "")
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readCoords(entity: WikidataEntity): { lat: number; long: number } | null {
  const value = entity.claims?.P625?.[0]?.mainsnak?.datavalue?.value as
    | { latitude?: number; longitude?: number }
    | undefined;
  if (value?.latitude == null || value?.longitude == null) return null;
  return { lat: value.latitude, long: value.longitude };
}

function readQidList(entity: WikidataEntity, property: string): string[] {
  const claims = entity.claims?.[property] ?? [];
  return claims
    .map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id)
    .filter((id): id is string => Boolean(id));
}

function readGeoshapeTitle(entity: WikidataEntity): string | null {
  const value = entity.claims?.P3896?.[0]?.mainsnak?.datavalue?.value;
  return typeof value === "string" ? value : null;
}

export function wikidataItemUrl(qid: string): string {
  return `https://www.wikidata.org/wiki/${qid}`;
}

export interface OutlineClaims {
  /** The P3896 geoshape: its outline's page on Wikimedia Commons. */
  shape: string | null;
  placeType: string | null;
  coords: [lat: number, long: number] | null;
  /** The English description, whatever language was searched in. */
  english: string | null;
  /** It no longer exists (P576), so its outline isn't today's. */
  ended: boolean;
}

/** Which of these items have an outline, and what and where they are: one
 * request for all of them (at most WIKIDATA_SEARCH_PAGE_SIZE). */
export async function fetchOutlineClaims(qids: string[], signal?: AbortSignal): Promise<Map<string, OutlineClaims>> {
  const params = new URLSearchParams({
    action: "wbgetentities", ids: qids.slice(0, WIKIDATA_SEARCH_PAGE_SIZE).join("|"), props: "claims|descriptions", languages: "en",
    format: "json", origin: "*",
  });
  const res = await fetch(`${WIKIDATA_API}?${params}`, { signal });
  if (!res.ok) throw new Error(`Wikidata lookup failed (${res.status})`);
  const { entities = {} } = (await res.json()) as { entities?: Record<string, WikidataEntity> };
  return new Map(Object.entries(entities).map(([qid, entity]) => {
    const at = readCoords(entity);
    return [qid, {
      shape: readGeoshapeTitle(entity),
      placeType: guessPlaceType(readQidList(entity, "P31")),
      coords: at && [at.lat, at.long],
      english: entity.descriptions?.en?.value ?? null,
      ended: !!entity.claims?.P576?.length,
    }];
  }));
}

/** Walks P131 ("located in the administrative territorial entity") from
 * `startQid` up to the root, one entity fetch per level. Returns the chain
 * leaf-first (`[0]` is `startQid` itself, last is the root -- a country, or
 * wherever the chain runs out of P131 claims) -- callers that create
 * ancestors top-down (see the plan: a child needs its parent's handle to
 * exist first) should reverse this before creating anything, and should
 * skip `[0]` since that's the place already being edited, not a new
 * ancestor.
 *
 * Cycle-guarded (never re-fetches a QID already in the chain -- a
 * malformed P131 loop just truncates the chain there rather than hanging)
 * and depth-capped at MAX_CHAIN_DEPTH. `languages` (Gramps codes, best
 * first) pick each level's name and alternative names -- see readLabels;
 * an entity fetch already carries every language's label. */
export async function fetchWikidataChain(
  startQid: string,
  signal?: AbortSignal,
  languages: string[] = ["en"]
): Promise<WikidataPlaceNode[]> {
  const chain: WikidataPlaceNode[] = [];
  const visited = new Set<string>();
  let qid: string | undefined = startQid;
  while (qid && !visited.has(qid) && chain.length < MAX_CHAIN_DEPTH) {
    visited.add(qid);
    const entity = await fetchEntity(qid, signal);
    const coords = readCoords(entity);
    const instanceOf = readQidList(entity, "P31");
    chain.push({
      qid,
      ...readLabels(entity, qid, languages),
      aliases: readAliases(entity, languages),
      lat: coords?.lat ?? null,
      long: coords?.long ?? null,
      instanceOf,
      placeType: guessPlaceType(instanceOf),
      geoshapeTitle: readGeoshapeTitle(entity),
    });
    qid = readQidList(entity, "P131")[0];
  }
  return chain;
}

/** Minimum gap between successive fetchWikidataGeoshape calls -- Wikidata/
 * Commons throttles unauthenticated callers after roughly 8 rapid
 * sequential requests (found empirically). A single lookup's chain is only
 * ever a handful of levels, so this keeps a chain-walk's geoshape fetches
 * safely under that without needing a queue or backoff/retry logic. Module-
 * level and shared across every call (not per-caller) so this holds even if
 * two lookups happen to overlap. */
const GEOSHAPE_THROTTLE_MS = 300;
let lastGeoshapeCallAt = 0;

async function throttleGeoshapeCall(): Promise<void> {
  const wait = lastGeoshapeCallAt + GEOSHAPE_THROTTLE_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastGeoshapeCallAt = Date.now();
}

/** Fetches a Commons `Data:*.map` page (a P3896 geoshape value, e.g.
 * "Data:Alabama.map") and returns its boundary as GeoJSON features, `[]` on
 * any failure -- a missing/malformed page contributes nothing rather than
 * failing the caller (same "one bad attachment shouldn't blank out
 * everything else" philosophy as kmlMedia.ts's fetchKmlFeatures). Verified
 * live (2026-09-09): `action=query&prop=revisions&rvprop=content` with
 * `origin=*` returns `Access-Control-Allow-Origin: *`, so this is a plain
 * client-side fetch, no proxy/API key -- same pattern as this module's
 * other two calls. Self-throttled (see throttleGeoshapeCall) since this is
 * the one call in this module known to hit Wikimedia's anonymous-use rate
 * limit when called several times in quick succession. */
export async function fetchWikidataGeoshape(dataTitle: string, signal?: AbortSignal): Promise<Feature[]> {
  await throttleGeoshapeCall();
  try {
    const params = new URLSearchParams({
      action: "query",
      titles: dataTitle,
      prop: "revisions",
      rvprop: "content",
      format: "json",
      origin: "*",
    });
    const res = await fetch(`${COMMONS_API}?${params}`, { signal });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: { pages?: Record<string, { revisions?: { "*"?: string }[] }> };
    };
    const page = Object.values(data.query?.pages ?? {})[0];
    const content = page?.revisions?.[0]?.["*"];
    if (!content) return [];
    // Commons wraps the GeoJSON in its own map-data envelope
    // ({license, description, sources, data: <GeoJSON>, ...}) -- `.data` is
    // the actual FeatureCollection/Feature.
    const geo = (JSON.parse(content) as { data?: { type?: string; features?: Feature[] } | Feature }).data;
    if (!geo || typeof geo !== "object") return [];
    if (geo.type === "FeatureCollection") return (geo as { features?: Feature[] }).features ?? [];
    if (geo.type === "Feature") return [geo as Feature];
    return [];
  } catch {
    return [];
  }
}
