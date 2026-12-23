// A place's map overlays, for the still pictures of the map (components/
// placeMapSnapshot.ts): which KML/GeoJSON files are attached to it, and the
// area they cover, so a picture can be framed around them at whatever zoom
// fits, not at a preset one.
import { kmlBounds, kmlOverlayBounds, unionBounds } from "@gramps-connect/story/map-edit";
import { fetchShapesInYear, fetchAllKmlImageOverlays } from "./kmlMedia";
import { GEOJSON_MIME } from "./mapFileMime";
import { selectForHandles } from "./citationTemplate";
import { boundsOfOverlay, OVERLAY_TAG_NAME, spotInOverlay } from "./mapOverlays";
import { getViewStore } from "./registry";
import { MEDIA_VIEW, parseHandleList } from "./views";

export type Bounds = [west: number, south: number, east: number, north: number];

/** The overlay files among `mediaHandles`, asked of the server -- for a
 * place that isn't in the cached lists (a map in a blog post can be seen
 * before any list has loaded). */
export async function overlaysAmongRemote(mediaHandles: string[]): Promise<string[]> {
  const found: string[] = [];
  for (let i = 0; i < mediaHandles.length; i += 200) {
    const chunk = mediaHandles.slice(i, i + 200);
    const rows = await selectForHandles(MEDIA_VIEW.endpoint, chunk, [
      "mime",
      `len([t for t in tags if t.name == ${JSON.stringify(OVERLAY_TAG_NAME)}])`,
    ]);
    for (const handle of chunk) {
      const row = [...(rows.get(handle)?.values() ?? [])];
      if (row[0] === GEOJSON_MIME && Number(row[1]) > 0) found.push(handle);
    }
  }
  return found;
}

/** The overlay files among `mediaHandles`, read from the cached Media list
 * (the same test the Maps view uses). Only what's cached: a Media list
 * still loading answers "none yet". */
export function overlaysAmong(mediaHandles: string[]): string[] {
  const media = getViewStore("media");
  return mediaHandles.filter((handle) => {
    const row = media.readRowByHandle(handle, ["mime", "is_map_overlay"], { unfiltered: true });
    return !!row && row[0] === GEOJSON_MIME && Number(row[1]) > 0;
  });
}

/** The map overlays attached to a place, as the Maps view finds them. */
export function placeOverlayHandles(placeHandle: string): string[] {
  const row = getViewStore("place").readRowByHandle(placeHandle, ["media_refs"], { unfiltered: true });
  const refs = typeof row?.[0] === "string" ? parseHandleList(row[0]) : [];
  return refs.length ? overlaysAmong(refs) : [];
}

/** Where a place without coordinates is, going by its overlays: [latitude,
 * longitude] of their middle, the same spot it would be given if they were
 * attached now. Null when they hold nothing with a position. */
export async function overlaysMiddle(handles: string[]): Promise<[number, number] | null> {
  if (handles.length === 0) return null;
  const [features, images] = await Promise.all([fetchShapesInYear(handles, null), fetchAllKmlImageOverlays(handles)]);
  const bounds = boundsOfOverlay(features, images);
  if (!bounds) return null;
  const { lat, long } = spotInOverlay(bounds, 0, 1);
  return [Number(lat), Number(long)];
}

/** The box (west, south, east, north) covering every shape (as on a map of
 * no particular year) and image in these overlay files, or null when they hold nothing with a position. */
export async function overlayBounds(kmlHandles: string[]): Promise<Bounds | null> {
  if (kmlHandles.length === 0) return null;
  try {
    const [features, images] = await Promise.all([fetchShapesInYear(kmlHandles, null), fetchAllKmlImageOverlays(kmlHandles)]);
    return unionBounds(kmlBounds(features), kmlOverlayBounds(images));
  } catch {
    return null;
  }
}
