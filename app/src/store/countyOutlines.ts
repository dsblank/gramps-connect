// US county outlines over time, from the Newberry Library's Atlas of
// Historical County Boundaries: finding a place's county, and adding its
// outline as a map overlay. The data is one GeoJSON file per county, with
// every version of its boundary and their dates, on GitHub Pages
// (github.com/dsblank/historical-county-outlines); an overlay made from one
// shows the version for the map's year (the story package's shapeDates.ts).
import type { FeatureCollection, MultiPolygon } from "geojson";
import type { Timespan } from "@gramps-connect/story/map-edit";
import { getToken } from "../auth/auth";
import { deleteMedia } from "./jobsApi";
import { fetchOverlaySource } from "./kmlMedia";
import { createOverlay } from "./mapOverlays";
import { attachRefListEntry } from "./refListApi";
import { getViewStore } from "./registry";
import { PLACE_VIEW } from "./views";
import { geoshapeColorFor } from "./wikidataApi";

import { t } from "../i18n/i18n";

const DATA_URL = "https://dsblank.github.io/historical-county-outlines";

/** One line of the data's index.json. */
export interface County {
  id: string;
  /** "Bartow", "Norfolk (city)", "Baine (extinct)". */
  name: string;
  state: string;
  begin: string;
  /** Absent for a county that still existed when the Atlas's survey
   * stopped (the end of 2000). */
  end?: string;
  versions: number;
  /** [west, south, east, north], over every version. */
  bbox: [number, number, number, number];
  otherNames?: string[];
  otherStates?: string[];
}

export type CountyOutline = FeatureCollection<MultiPolygon, {
  name: string;
  timespan: Timespan;
  /** The county's name, and what it was part of, at the time. */
  nameThen: string;
  stateThen: string;
  change: string;
  citation: string;
}>;

export function countyTitle(county: County): string {
  return `${county.name}, ${county.state}`;
}

/** The file's address, which is also recorded as the overlay's source: how
 * an outline already added is recognized. */
export function countyUrl(id: string): string {
  return `${DATA_URL}/counties/${id}.geojson`;
}

const fetched = new Map<string, Promise<unknown>>();

/** Fetched once a session; a failure is forgotten, so it can be tried again. */
function fetchOnce<T>(url: string): Promise<T> {
  let promise = fetched.get(url) as Promise<T> | undefined;
  if (!promise) {
    promise = fetch(url).then((res) => {
      if (!res.ok) throw new Error(t("The county outlines can't be reached right now (error {status}).").replace("{status}", String(res.status)));
      return res.json() as Promise<T>;
    });
    promise.catch(() => fetched.delete(url));
    fetched.set(url, promise);
  }
  return promise;
}

export async function fetchCounties(): Promise<County[]> {
  return (await fetchOnce<{ counties: County[] }>(`${DATA_URL}/index.json`)).counties;
}

export function fetchCountyOutline(id: string): Promise<CountyOutline> {
  return fetchOnce<CountyOutline>(countyUrl(id));
}

// ---- finding a place's county

/** What's known about a place, for finding its county. */
export interface CountyClues {
  /** Its names, the main one first. */
  names: string[];
  /** Names of the places it's in, and the rest of a name that is a whole
   * title ("Bartow, Georgia, USA"). */
  within: string[];
  /** [latitude, longitude]. */
  coords: [number, number] | null;
  /** The place is a city, so an independent city goes before a county of
   * the same name. */
  isCity: boolean;
}

const STATE_CODES: Record<string, string> = Object.fromEntries((
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|"
  + "FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|"
  + "MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|"
  + "NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|"
  + "PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|"
  + "WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming"
).split("|").map((entry) => [entry.slice(0, 2).toLowerCase(), entry.slice(3)]));

function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** A county's name for comparing: "De Kalb County", "DeKalb Co." and
 * "DeKalb" are the same, and so are "Saint Mary's Parish" and "St. Marys". */
export function countyKey(name: string): string {
  return plain(name)
    .replace(/\(.*?\)/g, " ")
    .replace(/^\s*(city|county|parish|borough) of\s+/, "")
    .replace(/\b(county|co|parish|borough|census area)\b\.?/g, " ")
    .replace(/\bsaint\b/g, "st").replace(/\bsainte\b/g, "ste")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** A state's name for comparing: "GA", "State of Georgia" and "Georgia
 * Colony" are all Georgia. */
function stateKey(name: string): string {
  const text = plain(name).replace(/[.]/g, "").trim();
  return plain(STATE_CODES[text] ?? text)
    .replace(/^(the )?(state|commonwealth|territory) of /, "")
    .replace(/ (state|colony|territory|republic)$/, "");
}

/** Clues from a place record and the places above it. */
export function countyClues(place: Record<string, unknown>, above: Record<string, unknown>[]): CountyClues {
  const namesOf = (record: Record<string, unknown>) =>
    ([record.name, ...((record.alt_names as unknown[] | undefined) ?? [])] as ({ value?: string } | undefined)[])
      .map((n) => (n?.value ?? "").trim()).filter(Boolean);
  const own = namesOf(place);
  if (own.length === 0 && typeof place.title === "string") own.push(place.title);
  const rest = own.flatMap((n) => n.split(",").slice(1));
  const lat = parseFloat(String(place.lat ?? ""));
  const long = parseFloat(String(place.long ?? ""));
  const type = place.place_type as { string?: string } | string | undefined;
  return {
    names: own.map((n) => n.split(",")[0].trim()).filter(Boolean),
    within: [...rest, ...above.flatMap(namesOf).flatMap((n) => n.split(","))].map((n) => n.trim()).filter(Boolean),
    coords: Number.isFinite(lat) && Number.isFinite(long) ? [lat, long] : null,
    isCity: (typeof type === "string" ? type : type?.string) === "City",
  };
}

/** Whether coordinates are in the box round a county, or just outside it. */
export function nearCounty(county: County, coords: [number, number]): boolean {
  const [west, south, east, north] = county.bbox;
  const margin = 0.05;
  return coords[0] >= south - margin && coords[0] <= north + margin && coords[1] >= west - margin && coords[1] <= east + margin;
}

interface Ranked {
  county: County;
  /** The place's state or coordinates agree, not only its name. */
  sure: boolean;
}

/** `counties`, likeliest first: in the place's state, then where its
 * coordinates are, then by its name now rather than a former one. */
function rank(counties: County[], clues: CountyClues): Ranked[] {
  const names = new Set(clues.names.map(countyKey));
  const states = new Set(clues.within.map(stateKey));
  return counties.map((county) => {
    const state = states.has(stateKey(county.state)) ? 2 : (county.otherStates ?? []).some((s) => states.has(stateKey(s))) ? 1 : 0;
    const near = clues.coords && nearCounty(county, clues.coords) ? 1 : 0;
    const name = names.has(countyKey(county.name)) ? 1 : 0;
    const city = county.name.endsWith("(city)") === clues.isCity ? 1 : 0;
    const score = [Math.min(state, 1), near, state, name, city, county.end ? 0 : 1];
    return { county, score, sure: state > 0 || near > 0 };
  }).sort((a, b) => {
    const i = a.score.findIndex((s, j) => s !== b.score[j]);
    return i >= 0 ? b.score[i] - a.score[i] : countyTitle(a.county).localeCompare(countyTitle(b.county));
  });
}

/** Counties with one of the place's names, likeliest first, and the one to
 * pick for it: only when its state or coordinates agree too, since most
 * county names are used in several states. */
export function suggestCounties(counties: County[], clues: CountyClues): { found: County[]; pick: County | null } {
  const names = new Set(clues.names.map(countyKey).filter(Boolean));
  const ranked = rank(counties.filter((c) => [c.name, ...(c.otherNames ?? [])].some((n) => names.has(countyKey(n)))), clues);
  return { found: ranked.map((r) => r.county), pick: ranked[0]?.sure ? ranked[0].county : null };
}

const codeOfState = new Map(Object.entries(STATE_CODES).map(([code, state]) => [plain(state), code]));

/** Counties matching typed words, each the start of a word of a name it has
 * had or of its state ("bart geo", "cass ga"). */
export function searchCounties(counties: County[], text: string, clues: CountyClues): County[] {
  const split = (s: string) => plain(s).replace(/['’.]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const wanted = split(text).filter((w) => w !== "county" && w !== "parish");
  if (wanted.length === 0) return [];
  const found = counties.filter((c) => {
    const states = [c.state, ...(c.otherStates ?? [])];
    const words = [c.name, ...(c.otherNames ?? []), ...states].flatMap(split);
    const codes = states.map((s) => codeOfState.get(stateKey(s)));
    return wanted.every((w) => codes.includes(w) || words.some((word) => word.startsWith(w)));
  });
  // A county called exactly what was typed goes before longer names.
  const key = countyKey(text);
  const ranked = rank(found, clues).map((r) => r.county);
  return [...ranked.filter((c) => countyKey(c.name) === key), ...ranked.filter((c) => countyKey(c.name) !== key)];
}

// ---- adding one

/** The addresses the overlays among `handles` were made from. */
export async function overlaySources(handles: string[]): Promise<Set<string>> {
  const sources = await Promise.all(handles.map((h) => fetchOverlaySource(h).catch(() => undefined)));
  return new Set(sources.filter((s): s is string => !!s));
}

function requery(): void {
  getViewStore("media").requeryDebounced();
  getViewStore("place").requeryDebounced();
}

/** Adds a county's outline to a place as a map overlay, and returns the
 * overlay. All or nothing: if it can't be put on the place, the overlay
 * already uploaded is deleted again. */
export async function addCountyOutline(placeHandle: string, county: County): Promise<string> {
  const outline = await fetchCountyOutline(county.id);
  const color = geoshapeColorFor("County", county.id);
  const features = outline.features.map((f) => ({ ...f, properties: { ...f.properties, color } }));
  const token = await getToken();
  const handle = await createOverlay(token, features, [], countyTitle(county), countyUrl(county.id));
  try {
    await attachRefListEntry(token, PLACE_VIEW, placeHandle, "media_list", { _class: "MediaRef", ref: handle });
  } catch (err) {
    await deleteMedia(token, handle).catch(() => {});
    throw err;
  }
  requery();
  return handle;
}

/** Takes it back. The server deletes the overlay and removes it from the
 * place in one transaction. */
export async function removeCountyOutline(handle: string): Promise<void> {
  await deleteMedia(await getToken(), handle);
  requery();
}
