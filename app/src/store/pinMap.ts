// What the pin map of a place's places shows (PinMapPicture.tsx): which
// places get a pin, how far it may zoom in, and what the line under it
// says. Pure, so it can be tested without a map.
import { placeZoom } from "./placeZoom";

export interface PinPlace {
  handle: string;
  label: string;
  /** [lat, long], or null when the place has no coordinates. */
  coords: [number, number] | null;
  /** The PlaceType value, or null. */
  type: number | null;
}

/** Past this many pins the map still shows where the places are, without
 * drawing each one. */
export const MAX_PINS = 300;

export interface PinMapPlan {
  /** The places with coordinates, which the map is fitted to. */
  pinned: PinPlace[];
  /** How many places have none. */
  missing: number;
  /** The furthest zoom: the broadest of the places' own zooms, so a county
   * with one town that has coordinates doesn't zoom in to a building. */
  maxZoom: number;
  /** Places far from all the others (often a sign flipped by mistake),
   * which stretch the map; named under it so they can be checked. */
  far: PinPlace[];
  /** More than MAX_PINS: the pins aren't drawn. */
  tooMany: boolean;
}

/** The biggest of the width and height of the box round `points`, in
 * degrees. */
function span(points: [number, number][]): number {
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
  for (const [lat, long] of points) {
    south = Math.min(south, lat); north = Math.max(north, lat);
    west = Math.min(west, long); east = Math.max(east, long);
  }
  return Math.max(north - south, east - west);
}

/** Places that, left out, would shrink the map to under a quarter of its
 * size (and more than a few degrees): at most 3, and only when at least
 * 3 others agree on where the rest are. */
function farPlaces(pinned: PinPlace[]): PinPlace[] {
  if (pinned.length < 4) return [];
  const all = pinned.map((p) => p.coords!);
  const whole = span(all);
  if (whole < 5) return [];
  const far: PinPlace[] = [];
  let rest = pinned;
  while (far.length < 3 && rest.length >= 4) {
    let best: { place: PinPlace; span: number } | null = null;
    for (const place of rest) {
      const without = span(rest.filter((p) => p !== place).map((p) => p.coords!));
      if (!best || without < best.span) best = { place, span: without };
    }
    const current = span(rest.map((p) => p.coords!));
    if (!best || best.span * 4 > current) break;
    far.push(best.place);
    rest = rest.filter((p) => p !== best!.place);
  }
  return far;
}

export function planPinMap(places: PinPlace[]): PinMapPlan {
  const pinned = places.filter((p) => p.coords);
  const maxZoom = pinned.length ? Math.min(...pinned.map((p) => placeZoom(p.type))) : 0;
  return {
    pinned,
    missing: places.length - pinned.length,
    maxZoom,
    // Checking each place against the rest is quadratic: past the pin
    // limit it isn't worth it.
    far: pinned.length <= MAX_PINS ? farPlaces(pinned) : [],
    tooMany: pinned.length > MAX_PINS,
  };
}
