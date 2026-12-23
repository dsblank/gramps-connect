// What a map overlay is, and making one. An overlay is always its own
// GeoJSON Media object tagged OVERLAY_TAG_NAME, written only by this app
// (map-edit's mapItemToGeoJson) -- a map file someone uploads (KML, KMZ, GPX, or GeoJSON
// from a mapping site) is never edited or converted itself: an overlay is
// made *from* it as a new file, and the original is attached to the same
// place(s) alongside it, so it stays the record of what was actually
// uploaded. One stored format means everything that draws or edits an
// overlay only ever deals with GeoJSON.
import type { Feature, Geometry } from "geojson";
import { getToken } from "../auth/auth";
import { fetchPage } from "./api";
import { deleteMedia, getOrCreateTagHandle, tagAndDescribeMedia, uploadMedia, uploadMediaFileDetailed } from "./jobsApi";
import { countLeftOutImages, fetchAllKmlFeatures, fetchAllKmlImageOverlays } from "./kmlMedia";
import { GEOJSON_MIME } from "./mapFileMime";
import { mapItemToGeoJson, shapesInYear, type ImageOverlay } from "@gramps-connect/story/map-edit";
import { fetchObjectExtended, getBacklinks } from "./objectDetail";
import { fetchPlainObject, updateObject } from "./objectsApi";
import { attachRefListEntry } from "./refListApi";
import { getViewStore } from "./registry";
import { MEDIA_VIEW, PLACE_VIEW, TAG_VIEW } from "./views";

export const OVERLAY_TAG_NAME = "Map overlay";

/** A where_expr matching overlays only, for a Media picker. */
export function overlayWhereExpr(): string {
  return `mime == "${GEOJSON_MIME}" and any(t.name == ${JSON.stringify(OVERLAY_TAG_NAME)} for t in tags)`;
}

let tagHandlePromise: Promise<string | null> | null = null;

/** The overlay tag's handle, looked up once per session -- null while no
 * overlay has ever been made (the tag is created with the first). For
 * telling overlays apart in a record's own media list, whose entries carry
 * tag handles, not names. */
export function findOverlayTagHandle(): Promise<string | null> {
  tagHandlePromise ??= (async () => {
    const token = await getToken();
    const { page } = await fetchPage(TAG_VIEW, token, null, false, `name == ${JSON.stringify(OVERLAY_TAG_NAME)}`, TAG_VIEW.orderBy, 1);
    return page.items[0]?.handle ?? null;
  })().catch(() => {
    tagHandlePromise = null;
    return null;
  });
  return tagHandlePromise;
}

/** True for an overlay, given a Media object (with `mime`/`tag_list`) and
 * the overlay tag's handle. */
export function isOverlay(media: object | undefined, tagHandle: string | null): boolean {
  const { mime, tag_list: tags } = (media ?? {}) as { mime?: unknown; tag_list?: unknown };
  return !!tagHandle && mime === GEOJSON_MIME && Array.isArray(tags) && tags.includes(tagHandle);
}

/** Parser bookkeeping that has no place in a saved overlay: @tmcw/
 * togeojson's GPX type tag and GroundOverlay marker, and a KML style
 * reference whose <Style> isn't carried over. A track's times
 * (coordinateProperties) are kept. */
function cleanFeature(feature: Feature): Feature {
  const { _gpxType, styleUrl, "@geometry-type": _type, ...properties } = (feature.properties ?? {}) as Record<string, unknown>;
  return { ...feature, properties };
}

/** Uploads a new overlay -- the GeoJSON, then its tag and description.
 * `source` is what it was made from: a Media handle, or for a Wikidata
 * or county outline its URL. */
export async function createOverlay(
  token: string, features: Feature[], overlays: ImageOverlay[], desc: string, source?: string,
): Promise<string> {
  const blob = new Blob([mapItemToGeoJson(features, overlays, source)], { type: GEOJSON_MIME });
  const handle = await uploadMedia(token, blob, GEOJSON_MIME);
  try {
    const tagHandle = await getOrCreateTagHandle(token, OVERLAY_TAG_NAME);
    tagHandlePromise = Promise.resolve(tagHandle);
    await tagAndDescribeMedia(token, handle, desc, tagHandle);
  } catch (err) {
    // Without its tag it isn't an overlay, just an unnamed file.
    await deleteMedia(token, handle).catch(() => {});
    throw err;
  }
  return handle;
}

export type Bounds = [west: number, south: number, east: number, north: number];

/** The box around an overlay, for putting a place in the middle of it.
 * Only the last version of a boundary that changed counts: Iowa's place
 * belongs in Iowa, not in the middle of the territory it was. A box across
 * the 180th meridian (Alaska) has an east beyond 180. Null when there's
 * nothing drawn. */
export function boundsOfOverlay(features: Feature[], overlays: Pick<ImageOverlay, "corners">[]): Bounds | null {
  const points: number[][] = overlays.flatMap((o) => o.corners as number[][]);
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number") points.push(coords as number[]);
    else coords.forEach(visit);
  };
  const visitGeometry = (geometry: Geometry | null): void => {
    if (!geometry) return;
    if (geometry.type === "GeometryCollection") geometry.geometries.forEach(visitGeometry);
    else visit(geometry.coordinates);
  };
  const shown = shapesInYear(features, null);
  features.forEach((f, i) => { if (shown[i]) visitGeometry(f.geometry); });
  if (points.length === 0) return null;

  const box = (longOf: (long: number) => number): Bounds => {
    const b: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [rawLong, lat] of points) {
      const long = longOf(rawLong);
      b[0] = Math.min(b[0], long);
      b[1] = Math.min(b[1], lat);
      b[2] = Math.max(b[2], long);
      b[3] = Math.max(b[3], lat);
    }
    return b;
  };
  const plain = box((long) => long);
  if (plain[2] - plain[0] <= 180) return plain;
  const across = box((long) => (long < 0 ? long + 360 : long));
  return across[2] - across[0] < plain[2] - plain[0] ? across : plain;
}

export interface PlaceCoords {
  lat: string;
  long: string;
}

/** Where the `index`th of `count` places sharing an overlay goes: in the
 * middle when it's the only one, otherwise around it. Places on the very
 * same spot could never be told apart on the map, at any zoom. */
export function spotInOverlay([west, south, east, north]: Bounds, index: number, count: number): PlaceCoords {
  const MIN_SPREAD_DEGREES = 0.0005;
  let lat = (south + north) / 2;
  let long = (west + east) / 2;
  if (count > 1) {
    const angle = (2 * Math.PI * index) / count;
    lat += Math.sin(angle) * Math.max((north - south) * 0.15, MIN_SPREAD_DEGREES);
    long += Math.cos(angle) * Math.max((east - west) * 0.15, MIN_SPREAD_DEGREES);
  }
  if (long > 180) long -= 360;
  const text = (value: number) => String(Number(value.toFixed(6)));
  return { lat: text(lat), long: text(long) };
}

const isBlank = (value: unknown) => typeof value !== "string" || value.trim() === "";

/** Puts an overlay on a place, and gives the place `spot` as its
 * coordinates if it has none. One write, so one undoable change. Returns
 * the coordinates it was given, or null if it kept its own. */
export async function attachOverlay(
  token: string, placeHandle: string, overlay: string, spot: PlaceCoords | null,
): Promise<PlaceCoords | null> {
  const place = await fetchPlainObject(token, PLACE_VIEW, placeHandle);
  const coords = spot && isBlank(place.lat) && isBlank(place.long) ? spot : null;
  const media = (place.media_list as unknown[] | undefined) ?? [];
  await updateObject(token, PLACE_VIEW, placeHandle, {
    ...place, ...(coords ?? {}), media_list: [...media, { _class: "MediaRef", ref: overlay }],
  });
  return coords;
}

/** An overlay made for a place, as its Undo needs it. */
export interface AddedOverlay {
  overlay: string;
  /** The coordinates the place was given, if it had none. */
  coords: PlaceCoords | null;
}

/** Takes it back: off the place, with the coordinates it was given (unless
 * they've been changed since), then the overlay itself. */
export async function removeAddedOverlay(placeHandle: string, { overlay, coords }: AddedOverlay): Promise<void> {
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
  getViewStore("media").requeryDebounced();
  getViewStore("place").requeryDebounced();
}

/** Puts an overlay that's already in the tree on one more place. Returns
 * whether the place was given coordinates, or null if it already had the
 * overlay and nothing was done. */
export async function attachExistingOverlay(placeHandle: string, overlay: string): Promise<{ located: boolean } | null> {
  const token = await getToken();
  const obj = await fetchObjectExtended(token, MEDIA_VIEW, overlay);
  const others = (getBacklinks(obj).place as { handle: string }[] | undefined) ?? [];
  if (others.some((p) => p.handle === placeHandle)) return null;
  const [features, images] = await Promise.all([fetchAllKmlFeatures([overlay]), fetchAllKmlImageOverlays([overlay])]);
  const bounds = boundsOfOverlay(features, images);
  const spot = bounds && spotInOverlay(bounds, others.length, others.length + 1);
  const located = !!(await attachOverlay(token, placeHandle, overlay, spot));
  if (located) getViewStore("place").requeryDebounced();
  return { located };
}

/** "walk.gpx" -> "walk": an overlay's description, from its original's. */
function descFromSource(desc: string): string {
  return desc.replace(/\.(kml|kmz|geojson|gpx)$/i, "") || desc;
}

export interface MadeOverlay {
  /** The new overlay, or null if the file held nothing to draw. */
  handle: string | null;
  /** The file also had pictures, which the overlay doesn't. */
  picturesLeftOut: boolean;
  /** A place without coordinates was given some from it. */
  located: boolean;
}

/** Makes a new overlay from a map file (KML/KMZ/GPX/GeoJSON Media), leaving
 * the file itself untouched, and attaches it to every place `placeHandles`
 * names. */
export async function makeOverlayFromMedia(
  token: string, sourceHandle: string, sourceDesc: string, placeHandles: string[],
): Promise<MadeOverlay> {
  const [features, imageOverlays, leftOut] = await Promise.all([
    fetchAllKmlFeatures([sourceHandle]),
    fetchAllKmlImageOverlays([sourceHandle]),
    countLeftOutImages(sourceHandle),
  ]);
  if (features.length === 0 && imageOverlays.length === 0) return { handle: null, picturesLeftOut: leftOut > 0, located: false };
  const overlays: ImageOverlay[] = imageOverlays.map(({ imageHandle, corners, name, opacity, order }) => ({
    handle: imageHandle, corners, name, opacity, order,
  }));
  const handle = await createOverlay(token, features.map(cleanFeature), overlays, descFromSource(sourceDesc), sourceHandle);
  const bounds = boundsOfOverlay(features, overlays);
  let located = false;
  // Sequential: attachOverlay is a GET-then-PUT of each place.
  for (const [i, placeHandle] of placeHandles.entries()) {
    if (await attachOverlay(token, placeHandle, handle, bounds && spotInOverlay(bounds, i, placeHandles.length))) located = true;
  }
  getViewStore("media").requeryDebounced();
  getViewStore("place").requeryDebounced();
  return { handle, picturesLeftOut: leftOut > 0, located };
}

/** "Make map overlay" on a map file's own detail: the new overlay goes on
 * every place the file is attached to. */
export async function makeOverlayForMediaDetail(sourceHandle: string): Promise<MadeOverlay> {
  const token = await getToken();
  const source = await fetchObjectExtended(token, MEDIA_VIEW, sourceHandle);
  const places = (getBacklinks(source).place as { handle: string }[] | undefined) ?? [];
  return makeOverlayFromMedia(token, sourceHandle, (source.desc as string | undefined) ?? "", places.map((p) => p.handle));
}

export interface MapFileUploadResult {
  overlays: number;
  /** Files that uploaded but held nothing to draw (still attached). */
  empty: string[];
  /** Files whose overlay was made without the pictures they had. */
  picturesLeftOut: string[];
  failed: { name: string; message: string }[];
  /** The place had no coordinates and was given some from an overlay. */
  located: boolean;
}

/** A place's "Upload map file": each file is uploaded as itself and
 * attached to the place, and an overlay is made from it and attached too. */
export async function addMapFilesToPlace(placeHandle: string, files: File[]): Promise<MapFileUploadResult> {
  const token = await getToken();
  const result: MapFileUploadResult = { overlays: 0, empty: [], picturesLeftOut: [], failed: [], located: false };
  for (const file of files) {
    try {
      const { handle } = await uploadMediaFileDetailed(token, file);
      await attachRefListEntry(token, PLACE_VIEW, placeHandle, "media_list", { _class: "MediaRef", ref: handle });
      const made = await makeOverlayFromMedia(token, handle, file.name, [placeHandle]);
      if (made.handle) result.overlays++;
      else result.empty.push(file.name);
      if (made.located) result.located = true;
      if (made.handle && made.picturesLeftOut) result.picturesLeftOut.push(file.name);
    } catch (err: any) {
      result.failed.push({ name: file.name, message: err.message ?? String(err) });
    }
  }
  getViewStore("media").requeryDebounced();
  return result;
}
