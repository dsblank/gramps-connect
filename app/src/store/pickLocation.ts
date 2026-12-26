// Choosing a place's location on a map: the coordinates a picked point is
// stored as, and where the map to pick on should open. Used by
// LocationPickerDialog.tsx (the Place editor's "Pick on map...") and the
// Map view's right-click menu.
import { getToken } from "../auth/auth";
import type { Viewport } from "./mapViewport";
import { fetchPlainObject } from "./objectsApi";
import { placeZoom } from "./placeZoom";
import { PLACE_VIEW } from "./views";
import { parseCoords } from "./visualData";

/** Place.lat and Place.long, as the strings Gramps stores. */
export interface PickedLocation {
  lat: string;
  long: string;
}

/** A point on the map as decimal degrees. Six decimals is about 10 cm,
 * finer than anyone can click. A map panned past the date line reports
 * longitudes beyond 180, which Gramps can't use, so those are wrapped. */
export function pickedLocation(lat: number, lng: number): PickedLocation {
  const wrapped = lng >= -180 && lng <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180;
  return { lat: lat.toFixed(6), long: wrapped.toFixed(6) };
}

export interface PickerView {
  center: [lat: number, long: number];
  zoom: number;
}

const WORLD: PickerView = { center: [20, 0], zoom: 1.5 };

/** How near (in degrees) the Map view's last spot must be to a place for
 * its closer zoom to be kept: about the size of a town. */
const NEARBY = 0.05;

/** How far up the enclosing places to look for one with coordinates. */
const MAX_LEVELS = 10;

/** Where the map opens for a place that has coordinates: on them, zoomed
 * for its type, or closer if the Map view was last left closer in right
 * there (it's where a place added from that map comes from). */
export function viewAt(coords: [number, number], placeType: unknown, last: Viewport | null): PickerView {
  const zoom = placeZoom(placeType);
  const near = last !== null && Math.abs(last.lat - coords[0]) < NEARBY && Math.abs(last.lng - coords[1]) < NEARBY;
  return { center: coords, zoom: near ? Math.max(zoom, last.zoom) : zoom };
}

/** Where it opens for a place without any: on the nearest enclosing place
 * that has coordinates, one step closer in than that place's own zoom,
 * else wherever the Map view was last left, else the world. An enclosing
 * place that can't be fetched is skipped. */
export async function viewWithoutCoords(parentHandles: string[], last: Viewport | null): Promise<PickerView> {
  const seen = new Set<string>();
  let level = parentHandles;
  if (level.length > 0) {
    const token = await getToken();
    for (let depth = 0; depth < MAX_LEVELS && level.length > 0; depth++) {
      const next: string[] = [];
      for (const handle of level) {
        if (seen.has(handle)) continue;
        seen.add(handle);
        const place = await fetchPlainObject(token, PLACE_VIEW, handle).catch(() => null);
        if (!place) continue;
        const coords = parseCoords(String(place.lat ?? ""), String(place.long ?? ""));
        if (coords) return { center: coords, zoom: placeZoom(place.place_type) + 1 };
        for (const ref of (place.placeref_list as { ref?: string }[] | undefined) ?? []) if (ref.ref) next.push(ref.ref);
      }
      level = next;
    }
  }
  return last ? { center: [last.lat, last.lng], zoom: last.zoom } : WORLD;
}
