// US land survey parcels: finding the outline of land described by
// township, range and section, and adding it to a place as a map overlay.
// The shapes come from the Bureau of Land Management's national survey map,
// asked directly by the browser. It has every section of most townships but
// quarter-quarters and lots only in places; a quarter it doesn't have is
// worked out by dividing the section (landDescription.ts), and is marked
// approximate. Plain fetch(), not apiFetch(): the service isn't Gramps' API.
import type { Feature, MultiPolygon, Polygon } from "geojson";
import { getToken } from "../auth/auth";
import { deleteMedia } from "./jobsApi";
import {
  acresOf, divideSection, isInside, joinShapes, middleOf, partLabel, polygonsOf, quarterQuarters, type SectionPart,
} from "./landDescription";
import { attachOverlay, createOverlay, type AddedOverlay } from "./mapOverlays";
import { getViewStore } from "./registry";
import { geoshapeColorFor } from "./wikidataApi";
import { t } from "../i18n/i18n";

/** Also a page about the survey map, for a person to read. */
export const SURVEY_URL = "https://gis.blm.gov/arcgis/rest/services/Cadastral/BLM_Natl_PLSS_CadNSDI/MapServer";
const TOWNSHIPS = 1;
const SECTIONS = 2;
const PARTS = 3;

type Shape = Polygon | MultiPolygon;
type SurveyFeature = Feature<Shape, Record<string, string | null>>;

const fetched = new Map<string, Promise<SurveyFeature[]>>();

/** Asked once a session; a failure is forgotten, so it can be tried again. */
function query(layer: number, where: string, fields: string): Promise<SurveyFeature[]> {
  const url = `${SURVEY_URL}/${layer}/query?${new URLSearchParams({
    where, outFields: fields, outSR: "4326", geometryPrecision: "6", f: "geojson",
  })}`;
  let promise = fetched.get(url);
  if (!promise) {
    promise = (async () => {
      const failed = () => new Error(t("The land survey service can't be reached right now. Try again in a little while."));
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => { throw failed(); });
      // Its own errors come with status 200 and an `error` instead of features.
      const body = (res.ok ? await res.json().catch(() => null) : null) as { features?: SurveyFeature[] } | null;
      if (!body?.features) throw failed();
      return body.features.filter((f) => f.geometry);
    })();
    promise.catch(() => fetched.delete(url));
    fetched.set(url, promise);
  }
  return promise;
}

export interface TownshipQuery {
  /** A key of SURVEY_STATES. */
  state: string;
  township: number;
  /** A half township, "T12½N". */
  townshipHalf: boolean;
  townshipDir: "N" | "S";
  range: number;
  rangeHalf: boolean;
  rangeDir: "E" | "W";
}

export interface Township {
  id: string;
  /** "3rd Meridian", or "" where the survey only has a number for it. */
  meridian: string;
  shape: Shape;
  /** From the place's coordinates to its middle, in miles; 0 when they're
   * in it, null without coordinates. */
  miles: number | null;
}

/** "5" or "12½" (also "12 1/2") as a number and whether it's a half one; null
 * when it's neither. */
export function readNumber(text: string): { n: number; half: boolean } | null {
  const m = /^\s*(\d{1,3})\s*(½|1\/2|\.5)?\s*$/.exec(text);
  return m && Number(m[1]) > 0 ? { n: Number(m[1]), half: !!m[2] } : null;
}

export function townshipLabel(q: TownshipQuery): string {
  return `T${q.township}${q.townshipHalf ? "½" : ""}${q.townshipDir} R${q.range}${q.rangeHalf ? "½" : ""}${q.rangeDir}`;
}

function milesBetween([ax, ay]: [number, number], [bx, by]: [number, number]): number {
  return Math.hypot((ax - bx) * Math.cos((ay * Math.PI) / 180), ay - by) * 69.1;
}

/** The townships with these numbers. A state surveyed from several starting
 * lines (meridians) can have several; nearest `coords` ([latitude,
 * longitude]) first. */
export async function findTownships(q: TownshipQuery, coords: [number, number] | null): Promise<Township[]> {
  const number = (n: number) => `'${String(n).padStart(3, "0")}'`;
  const half = (field: string, is: boolean) => (is ? `${field}='2'` : `(${field} IS NULL OR ${field}<>'2')`);
  const features = await query(TOWNSHIPS, [
    `STATEABBR='${q.state}'`,
    `TWNSHPNO=${number(q.township)}`, `TWNSHPDIR='${q.townshipDir}'`, half("TWNSHPFRAC", q.townshipHalf),
    `RANGENO=${number(q.range)}`, `RANGEDIR='${q.rangeDir}'`, half("RANGEFRAC", q.rangeHalf),
  ].join(" AND "), "PLSSID,PRINMER");
  const byId = new Map<string, SurveyFeature[]>();
  for (const f of features) {
    const id = f.properties.PLSSID;
    if (id) byId.set(id, [...(byId.get(id) ?? []), f]);
  }
  const at: [number, number] | null = coords && [coords[1], coords[0]];
  const townships = [...byId].map(([id, parts]): Township => {
    const shape = joinShapes(parts.map((f) => f.geometry));
    const name = parts[0].properties.PRINMER ?? "";
    return {
      id, shape, meridian: /^\d*$/.test(name) ? "" : name,
      miles: at && (isInside(shape, at) ? 0 : milesBetween(at, middleOf(shape))),
    };
  });
  return townships.sort((a, b) => (a.miles ?? 0) - (b.miles ?? 0) || a.meridian.localeCompare(b.meridian));
}

export interface Parcel {
  /** The same land gives the same id: how one already added is recognized. */
  id: string;
  /** "NW¼ SW¼, Section 14, T5N R5E, 3rd Meridian": the survey's own way of
   * writing it, so the same in every language. */
  label: string;
  kind: "township" | "section" | "lot" | "part";
  shape: Shape;
  /** Its section, or the township itself: what it's drawn inside. */
  within: Shape;
  /** Worked out by dividing the section. */
  approximate: boolean;
  /** Its section isn't close to square, so dividing it evenly may be well
   * off. */
  irregular: boolean;
  acres: number;
}

export type ParcelResult =
  | { found: Parcel; noLot?: number }
  | { found: null };

/** A section, part of one, or a whole township (`section` null). `noLot` is
 * a lot the survey doesn't have: the whole section comes back instead.
 * Nothing is found when it doesn't have the section. */
export async function findParcel(
  township: Township, name: string, section: number | null, part: SectionPart,
): Promise<ParcelResult> {
  const place = [name, township.meridian].filter(Boolean).join(", ");
  const parcel = (kind: Parcel["kind"], shape: Shape, within: Shape, extra: Partial<Parcel> = {}): Parcel => {
    const wanted = kind === "part" || kind === "lot" ? partLabel(part) : "";
    return {
      kind, shape, within, approximate: false, irregular: false, acres: acresOf(shape),
      id: [township.id, ...(section ? [section] : []), ...(wanted ? [wanted.replace(/[¼½ ]/g, (c) => (c === " " ? "-" : ""))] : [])].join("/"),
      label: [wanted, section ? `Section ${section}` : "", place].filter(Boolean).join(", "),
      ...extra,
    };
  };
  if (section === null) return { found: parcel("township", township.shape, township.shape) };

  const where = `PLSSID='${township.id}' AND FRSTDIVNO='${String(section).padStart(2, "0")}'`;
  const sections = await query(SECTIONS, `${where} AND FRSTDIVTYP='SN'`, "FRSTDIVNO");
  if (sections.length === 0) return { found: null };
  const whole = joinShapes(sections.map((f) => f.geometry));
  if (!("lot" in part) && part.steps.length === 0) return { found: parcel("section", whole, whole) };

  const parts = await query(PARTS, where, "SECDIVTYP,SECDIVNO");
  const shapesOf = (type: string, no: string) => parts
    .filter((f) => f.properties.SECDIVTYP === type && (f.properties.SECDIVNO ?? "").replace(/^0+/, "") === no)
    .map((f) => f.geometry);
  if ("lot" in part) {
    const lot = shapesOf("L", String(part.lot));
    return lot.length > 0
      ? { found: parcel("lot", joinShapes(lot), whole) }
      : { found: parcel("section", whole, whole), noLot: part.lot };
  }
  const pieces = quarterQuarters(part.steps)?.map((no) => shapesOf("A", no));
  if (pieces?.every((p) => p.length > 0)) return { found: parcel("part", joinShapes(pieces.flat()), whole) };
  const acres = acresOf(whole);
  const cornersOnly = acresOf(divideSection(whole, []));
  return { found: parcel("part", divideSection(whole, part.steps), whole, {
    approximate: true,
    irregular: acres < 560 || acres > 720 || Math.abs(cornersOnly / acres - 1) > 0.03,
  }) };
}

// ---- adding them

/** A parcel to add, with the words it was described in, if any were pasted. */
export interface ChosenParcel extends Parcel {
  words: string;
}

export function parcelColor(parcel: Parcel): string {
  return geoshapeColorFor("Farm", parcel.id);
}

/** Recorded as the overlay's source: the survey, and the parcels' ids. */
export function parcelsSource(parcels: Parcel[]): string {
  return `${SURVEY_URL}#${parcels.map((p) => p.id).join(";")}`;
}

/** The ids of the parcels in overlays with these sources. */
export function parcelsIn(sources: Iterable<string>): Set<string> {
  return new Set([...sources].flatMap((s) => (s.startsWith(`${SURVEY_URL}#`) ? s.slice(SURVEY_URL.length + 1).split(";") : [])));
}

/** Adds parcels to a place as one map overlay and, with `setCoords`, puts
 * the place in the middle of the first, unless it has coordinates by now.
 * Both are one change to the place. All or nothing: if it can't be saved,
 * the overlay already uploaded is deleted again. */
export async function addParcels(placeHandle: string, name: string, parcels: ChosenParcel[], setCoords: boolean): Promise<AddedOverlay> {
  const token = await getToken();
  const features = parcels.map((p): Feature => ({
    type: "Feature",
    geometry: polygonsOf(p.shape).length === 1 ? { type: "Polygon", coordinates: polygonsOf(p.shape)[0] } : p.shape,
    properties: {
      name: p.label,
      color: parcelColor(p),
      ...(p.words ? { landDescription: p.words } : {}),
      ...(p.approximate ? { approximate: true } : {}),
      citation: "Bureau of Land Management, National Public Land Survey System",
    },
  }));
  const overlay = await createOverlay(token, features, [], name, parcelsSource(parcels));
  try {
    const [long, lat] = middleOf(parcels[0].shape).map((v) => String(Number(v.toFixed(6))));
    const coords = await attachOverlay(token, placeHandle, overlay, setCoords ? { lat, long } : null);
    getViewStore("media").requeryDebounced();
    getViewStore("place").requeryDebounced();
    return { overlay, coords };
  } catch (err) {
    await deleteMedia(token, overlay).catch(() => {});
    throw err;
  }
}
