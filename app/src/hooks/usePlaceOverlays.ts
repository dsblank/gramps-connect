import { useEffect } from "react";
import { placeOverlayHandles } from "../store/placeOverlays";
import { getViewStore } from "../store/registry";
import { parseHandleList } from "../store/views";
import { useViewStore } from "./useViewStore";

/** Whether any of these places has media attached, which could be overlays. */
function anyMedia(placeHandles: string[]): boolean {
  const places = getViewStore("place");
  return placeHandles.some((handle) => {
    const refs = places.readRowByHandle(handle, ["media_refs"], { unfiltered: true })?.[0];
    return typeof refs === "string" && parseHandleList(refs).length > 0;
  });
}

/** Loads the Media list when one of these places has media, and renders
 * again as it changes. Which files are overlays is read from that list, and
 * a page of places doesn't load it otherwise: opened directly, every place
 * looked as if it had no overlays. */
export function useOverlayMedia(placeHandles: string[]): void {
  useViewStore("media");
  const wanted = anyMedia(placeHandles);
  useEffect(() => {
    if (wanted) getViewStore("media").ensureLoaded().catch(() => {});
  }, [wanted]);
}

/** The map overlays attached to a place, once they're known. */
export function usePlaceOverlays(placeHandle: string): string[] {
  useOverlayMedia([placeHandle]);
  return placeOverlayHandles(placeHandle);
}
