// How far in to zoom a map that shows one place, by its place type: a
// country fills the frame at about 4, a town at about 11, a building at
// about 16. Used wherever a map is centred on a single place without a
// bounding box to fit (Evidence Board's card pictures and sidebar map).
import { PLACE_TYPE_VALUES } from "./placeDisplay";

const T = PLACE_TYPE_VALUES;

const ZOOM_BY_TYPE: Readonly<Record<number, number>> = {
  [T.Country]: 4,
  [T.State]: 6,
  [T.Province]: 6,
  [T.Region]: 6,
  [T.Department]: 7,
  [T.County]: 8,
  [T.District]: 9,
  [T.Municipality]: 10,
  [T.Parish]: 11,
  [T.City]: 10,
  [T.Borough]: 12,
  [T.Town]: 11,
  [T.Locality]: 12,
  [T.Village]: 12,
  [T.Neighborhood]: 13,
  [T.Hamlet]: 13,
  [T.Farm]: 14,
  [T.Street]: 15,
  [T.Building]: 16,
  [T.Number]: 16,
};

/** Used for Unknown, Custom and missing types: a town-sized view. */
export const DEFAULT_PLACE_ZOOM = 10;

/** The zoom for a place's `place_type` -- the raw JSON value
 * ({ value, string }) or the bare number. */
export function placeZoom(placeType: unknown): number {
  const value = typeof placeType === "number" ? placeType : (placeType as { value?: unknown } | null | undefined)?.value;
  return typeof value === "number" ? (ZOOM_BY_TYPE[value] ?? DEFAULT_PLACE_ZOOM) : DEFAULT_PLACE_ZOOM;
}
