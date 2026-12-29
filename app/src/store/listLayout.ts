// Whether Researcher mode's lists are tables or pages of cards
// (CardList.tsx), chosen in Preferences and remembered in this browser.
// Viewer mode always has cards.
import { useSyncExternalStore } from "react";
import { useMediaListMode } from "./mediaListMode";
import { usePlaceListMode } from "./placeListMode";
import { STORAGE_KEYS } from "./storageKeys";
import { useViewMode } from "./viewMode";

export type ListLayout = "table" | "cards";

const listeners = new Set<() => void>();

function read(): ListLayout {
  try {
    return localStorage.getItem(STORAGE_KEYS.listLayout) === "cards" ? "cards" : "table";
  } catch {
    return "table";
  }
}

let layout: ListLayout = read();

export function getListLayout(): ListLayout {
  return layout;
}

export function setListLayout(next: ListLayout): void {
  if (next === layout) return;
  layout = next;
  try {
    if (next === "table") localStorage.removeItem(STORAGE_KEYS.listLayout);
    else localStorage.setItem(STORAGE_KEYS.listLayout, next);
  } catch {
    // Not remembered (private window, storage full): still switches.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useListLayout(): ListLayout {
  return useSyncExternalStore(subscribe, getListLayout);
}

/** Whether the list `viewKey` shows cards now: not while Media shows its
 * folders or Places its hierarchy, which have a look of their own. */
export function useShowsCards(viewKey: string | undefined): boolean {
  const simple = useViewMode() === "simple";
  const cardsChosen = useListLayout() === "cards";
  const folders = useMediaListMode() === "folders";
  const hierarchy = usePlaceListMode() === "tree";
  if ((viewKey === "media" && folders) || (viewKey === "place" && hierarchy)) return false;
  return simple || cardsChosen;
}
