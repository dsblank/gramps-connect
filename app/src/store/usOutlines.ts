// Outlines of US counties, states and territories over time, from the
// Newberry Library's Atlas of Historical County Boundaries: finding the one
// a place is, and adding its outline as a map overlay. The data is one
// GeoJSON file for each, with every version of its boundary and their dates, on GitHub Pages
// (github.com/dsblank/historical-county-outlines); an overlay made from one
// shows the version for the map's year (the story package's shapeDates.ts).
import type { FeatureCollection, MultiPolygon } from "geojson";
import type { Timespan } from "@gramps-connect/story/map-edit";
import { getToken } from "../auth/auth";
import { deleteMedia } from "./jobsApi";
import { fetchOverlaySource } from "./kmlMedia";
import { attachOverlay, createOverlay, boundsOfOverlay, spotInOverlay, type PlaceCoords } from "./mapOverlays";
import { fetchPlainObject, updateObject } from "./objectsApi";
import { getViewStore } from "./registry";
import { PLACE_VIEW } from "./views";
import { geoshapeColorFor } from "./wikidataApi";

import { t } from "../i18n/i18n";

const DATA_URL = "https://dsblank.github.io/historical-county-outlines";

/** A county, or a state or territory: one line of the data's index.json or
 * states.json. */
export interface Area {
  id: string;
  /** "Bartow", "Norfolk (city)", "Baine (extinct)"; "Iowa", "Dakota
   * Territory". */
  name: string;
  /** The state a county is in. Absent for a state or territory, whose
   * earlier stages ("Iowa Territory") are in `otherNames`. */
  state?: string;
  begin: string;
  /** Absent for one that still existed when the Atlas's survey
   * stopped (the end of 2000). */
  end?: string;
  versions: number;
  /** [west, south, east, north], over every version. */
  bbox: [number, number, number, number];
  otherNames?: string[];
  otherStates?: string[];
}

export type Outline = FeatureCollection<MultiPolygon, {
  name: string;
  timespan: Timespan;
  /** Its name, and the state a county was part of, at the time. */
  nameThen: string;
  stateThen?: string;
  change: string;
  citation: string;
}>;

export function areaTitle(area: Area): string {
  return area.state ? `${area.name}, ${area.state}` : area.name;
}

/** The file's address, which is also recorded as the overlay's source: how
 * an outline already added is recognized. */
export function areaUrl(area: Area): string {
  return `${DATA_URL}/${area.state ? "counties" : "states"}/${area.id}.geojson`;
}

const fetched = new Map<string, Promise<unknown>>();

/** Fetched once a session; a failure is forgotten, so it can be tried again. */
function fetchOnce<T>(url: string): Promise<T> {
  let promise = fetched.get(url) as Promise<T> | undefined;
  if (!promise) {
    promise = fetch(url).then((res) => {
      if (!res.ok) throw new Error(t("The outlines can't be reached right now (error {status}).").replace("{status}", String(res.status)));
      return res.json() as Promise<T>;
    });
    promise.catch(() => fetched.delete(url));
    fetched.set(url, promise);
  }
  return promise;
}

export async function fetchAreas(): Promise<Area[]> {
  const [{ states }, { counties }] = await Promise.all([
    fetchOnce<{ states: Area[] }>(`${DATA_URL}/states.json`),
    fetchOnce<{ counties: Area[] }>(`${DATA_URL}/index.json`),
  ]);
  return [...states, ...counties];
}

export function fetchOutline(area: Area): Promise<Outline> {
  return fetchOnce<Outline>(areaUrl(area));
}

// ---- finding the county or state a place is

/** What's known about a place, for finding its county or state. */
export interface PlaceClues {
  /** Its names, the main one first. */
  names: string[];
  /** Names of the places it's in, and the rest of a name that is a whole
   * title ("Bartow, Georgia, USA"). */
  within: string[];
  /** [latitude, longitude]. */
  coords: [number, number] | null;
  /** What its place type says. "city" puts an independent city before a
   * county of the same name; undefined when it has no type. */
  type: "state" | "city" | "other" | undefined;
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
    .replace(/^(the )?(state|commonwealth|territory|province|colony|republic) of /, "")
    .replace(/ (state|colony|territory|republic)$/, "");
}

/** Clues from a place record and the places above it. */
export function placeClues(place: Record<string, unknown>, above: Record<string, unknown>[]): PlaceClues {
  const namesOf = (record: Record<string, unknown>) =>
    ([record.name, ...((record.alt_names as unknown[] | undefined) ?? [])] as ({ value?: string } | undefined)[])
      .map((n) => (n?.value ?? "").trim()).filter(Boolean);
  const own = namesOf(place);
  if (own.length === 0 && typeof place.title === "string") own.push(place.title);
  const rest = own.flatMap((n) => n.split(",").slice(1));
  const lat = parseFloat(String(place.lat ?? ""));
  const long = parseFloat(String(place.long ?? ""));
  const raw = place.place_type as { string?: string } | string | undefined;
  const type = (typeof raw === "string" ? raw : raw?.string) ?? "";
  return {
    names: own.map((n) => n.split(",")[0].trim()).filter(Boolean),
    within: [...rest, ...above.flatMap(namesOf).flatMap((n) => n.split(","))].map((n) => n.trim()).filter(Boolean),
    coords: Number.isFinite(lat) && Number.isFinite(long) ? [lat, long] : null,
    type: type === "" || type === "Unknown" ? undefined : type === "City" ? "city"
      : /state|territory|colony|province|republic/i.test(type) ? "state" : "other",
  };
}

/** Whether coordinates are in the box round an area, or just outside it. */
export function nearArea(area: Area, coords: [number, number]): boolean {
  const [west, south, east, north] = area.bbox;
  const margin = 0.05;
  return coords[0] >= south - margin && coords[0] <= north + margin && coords[1] >= west - margin && coords[1] <= east + margin;
}

interface Ranked {
  area: Area;
  /** More than its name agrees: a county's state or coordinates, or a
   * state's place type or coordinates. */
  sure: boolean;
}

const UNITED_STATES = /^(the )?(united states( of america)?|u\.? ?s\.?( ?a\.?)?)$/i;

/** All the names an area has had. */
function namesOfArea(area: Area): string[] {
  return [area.name, ...(area.otherNames ?? [])];
}

/** Whether an area is, or was, called `name`. */
function hasName(area: Area, name: string): boolean {
  const key = area.state ? countyKey : stateKey;
  const wanted = key(name);
  return wanted !== "" && namesOfArea(area).some((n) => key(n) === wanted);
}

/** Whether that's its name now. */
function isCalled(area: Area, name: string): boolean {
  return hasName({ ...area, otherNames: undefined }, name);
}

/** `areas`, likeliest first: the kind the place's type says, in the place's
 * state, then where its coordinates are, then by its name now rather than a
 * former one. */
function rank(areas: Area[], clues: PlaceClues): Ranked[] {
  const within = new Set(clues.within.map(stateKey));
  const inState = areas.some((a) => within.has(stateKey(a.state ?? a.name)));
  const inCountry = clues.within.some((n) => UNITED_STATES.test(n));
  return areas.map((area) => {
    const isState = !area.state;
    const kind = clues.type === undefined || isState === (clues.type === "state") ? 1 : 0;
    const state = isState ? 0 : within.has(stateKey(area.state!)) ? 2 : (area.otherStates ?? []).some((s) => within.has(stateKey(s))) ? 1 : 0;
    const near = clues.coords && nearArea(area, clues.coords) ? 1 : 0;
    // With no type to go by, a place that's in no state is one sooner than
    // it's a county of the same name.
    const likelyState = isState && !inState ? 1 : 0;
    const name = clues.names.some((n) => isCalled(area, n)) ? 1 : 0;
    const city = area.name.endsWith("(city)") === (clues.type === "city") ? 1 : 0;
    const score = [kind, Math.min(state, 1), near, likelyState, state, name, city, area.end ? 0 : 1];
    const sure = kind === 1 && (isState
      ? (clues.type === "state" || !inState) && (clues.coords ? near > 0 : clues.type === "state" || inCountry)
      : state > 0 || near > 0);
    return { area, score, sure };
  }).sort((a, b) => {
    const i = a.score.findIndex((s, j) => s !== b.score[j]);
    return i >= 0 ? b.score[i] - a.score[i] : areaTitle(a.area).localeCompare(areaTitle(b.area));
  });
}

/** Counties and states with one of the place's names, likeliest first, and
 * the one to pick for it: only when something else agrees too, since most
 * county names are used in several states. */
export function suggestAreas(areas: Area[], clues: PlaceClues): { found: Area[]; pick: Area | null } {
  const ranked = rank(areas.filter((a) => clues.names.some((n) => hasName(a, n))), clues);
  return { found: ranked.map((r) => r.area), pick: ranked[0]?.sure ? ranked[0].area : null };
}

const codeOfState = new Map(Object.entries(STATE_CODES).map(([code, state]) => [plain(state), code]));

/** Counties and states matching typed words, each the start of a word of a
 * name it has had or of its state ("bart geo", "cass ga", "dakota terr"). */
export function searchAreas(areas: Area[], text: string, clues: PlaceClues): Area[] {
  const split = (s: string) => plain(s).replace(/['’.]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const wanted = split(text).filter((w) => w !== "county" && w !== "parish" && w !== "state");
  if (wanted.length === 0) return [];
  const found = areas.filter((a) => {
    const states = a.state ? [a.state, ...(a.otherStates ?? [])] : [a.name];
    const words = [...namesOfArea(a), ...states].flatMap(split);
    const codes = states.map((s) => codeOfState.get(stateKey(s)));
    return wanted.every((w) => codes.includes(w) || words.some((word) => word.startsWith(w)));
  });
  // What's called exactly what was typed goes before longer names: first a
  // state, by any name it has had, then a county by its name now.
  const exact = (a: Area) => (!a.state ? (hasName(a, text) ? 0 : 2) : isCalled(a, text) ? 1 : 2);
  return rank(found, clues).map((r) => r.area).sort((a, b) => exact(a) - exact(b));
}

// ---- adding one

/** Its colour on the map. */
export function areaColor(area: Area): string {
  return geoshapeColorFor(area.state ? "County" : "State", area.id);
}

/** The addresses the overlays among `handles` were made from. */
export async function overlaySources(handles: string[]): Promise<Set<string>> {
  const sources = await Promise.all(handles.map((h) => fetchOverlaySource(h).catch(() => undefined)));
  return new Set(sources.filter((s): s is string => !!s));
}

function requery(): void {
  getViewStore("media").requeryDebounced();
  getViewStore("place").requeryDebounced();
}

export interface AddedOutline {
  overlay: string;
  /** The coordinates the place was given, if it had none. */
  coords: PlaceCoords | null;
}

/** Adds an outline to a place as a map overlay, and puts a place without
 * coordinates in the middle of it. All or nothing: if it can't be put on the place, the overlay
 * already uploaded is deleted again. */
export async function addOutline(placeHandle: string, area: Area): Promise<AddedOutline> {
  const outline = await fetchOutline(area);
  const color = areaColor(area);
  const features = outline.features.map((f) => ({ ...f, properties: { ...f.properties, color } }));
  const token = await getToken();
  const handle = await createOverlay(token, features, [], areaTitle(area), areaUrl(area));
  let coords: PlaceCoords | null;
  try {
    const bounds = boundsOfOverlay(features, []);
    coords = await attachOverlay(token, placeHandle, handle, bounds && spotInOverlay(bounds, 0, 1));
  } catch (err) {
    await deleteMedia(token, handle).catch(() => {});
    throw err;
  }
  requery();
  return { overlay: handle, coords };
}

/** Takes it back: off the place, with the coordinates it was given (unless
 * they've been changed since), then the overlay itself. */
export async function removeOutline(placeHandle: string, { overlay, coords }: AddedOutline): Promise<void> {
  const token = await getToken();
  if (coords) {
    const place = await fetchPlainObject(token, PLACE_VIEW, placeHandle);
    if (place.lat === coords.lat && place.long === coords.long) {
      const media = (place.media_list as { ref?: string }[] | undefined) ?? [];
      await updateObject(token, PLACE_VIEW, placeHandle, {
        ...place, lat: "", long: "", media_list: media.filter((m) => m.ref !== overlay),
      });
    }
  }
  // The server also takes it off any place that still has it.
  await deleteMedia(token, overlay);
  requery();
}
