// Making a map overlay from shapes found somewhere (an outline from the
// Atlas or Wikidata) and putting it on a place.
import type { Feature } from "geojson";
import { getToken } from "../auth/auth";
import { deleteMedia } from "./jobsApi";
import { attachOverlay, boundsOfOverlay, createOverlay, spotInOverlay, type AddedOverlay } from "./mapOverlays";
import { getViewStore } from "./registry";

/** Adds shapes to a place as a map overlay, and puts a place without
 * coordinates in the middle of it. `source` is the address they came from,
 * by which an outline already added is recognized. All or nothing: if it
 * can't be put on the place, the overlay already uploaded is deleted again. */
export async function addOverlayToPlace(placeHandle: string, features: Feature[], name: string, source: string): Promise<AddedOverlay> {
  const token = await getToken();
  const overlay = await createOverlay(token, features, [], name, source);
  try {
    const bounds = boundsOfOverlay(features, []);
    const coords = await attachOverlay(token, placeHandle, overlay, bounds && spotInOverlay(bounds, 0, 1));
    getViewStore("media").requeryDebounced();
    getViewStore("place").requeryDebounced();
    return { overlay, coords };
  } catch (err) {
    await deleteMedia(token, overlay).catch(() => {});
    throw err;
  }
}
