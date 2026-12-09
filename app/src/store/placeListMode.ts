// The Places list's two modes: the usual table, the default, or a tree
// (PlacesTree.tsx) of places inside places. Remembered per browser, like
// the Media list's mode (mediaListMode.ts). The tree mode also remembers,
// per tree, which place was open and which places were expanded.
import { useSyncExternalStore } from "react";
import { getTreeId } from "../auth/auth";
import { STORAGE_KEYS } from "./storageKeys";

export type PlaceListMode = "list" | "tree";

const listeners = new Set<() => void>();

function readMode(): PlaceListMode {
  try {
    return localStorage.getItem(STORAGE_KEYS.placeListMode) === "tree" ? "tree" : "list";
  } catch {
    return "list";
  }
}

let mode: PlaceListMode = readMode();

export function getPlaceListMode(): PlaceListMode {
  return mode;
}

export function setPlaceListMode(next: PlaceListMode): void {
  if (next === mode) return;
  mode = next;
  try {
    if (next === "list") localStorage.removeItem(STORAGE_KEYS.placeListMode);
    else localStorage.setItem(STORAGE_KEYS.placeListMode, next);
  } catch {
    // Not remembered (private window, storage full): still switches.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePlaceListMode(): PlaceListMode {
  return useSyncExternalStore(subscribe, getPlaceListMode);
}

/** The tree mode's remembered state for one tree. */
export interface PlaceTreeState {
  /** The open place, as the path of handles it was reached by; [] is the
   * top level. */
  open: string[];
  /** Expanded rows in the left-hand tree, by their paths ("/h1/h2"). */
  expanded: string[];
  /** The date control's years (first and last; the same for one year),
   * or null for any date. */
  years: [number, number] | null;
}

type AllStates = Record<string, PlaceTreeState>;

function readAll(): AllStates {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.placeTreeState) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as AllStates) : {};
  } catch {
    return {};
  }
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

export function getPlaceTreeState(): PlaceTreeState {
  const saved = readAll()[getTreeId() ?? ""];
  const years = saved?.years;
  const validYears = Array.isArray(years) && years.length === 2 && years.every(Number.isInteger) && years[0] <= years[1];
  return { open: strings(saved?.open), expanded: strings(saved?.expanded), years: validYears ? [years[0], years[1]] : null };
}

export function setPlaceTreeState(state: PlaceTreeState): void {
  try {
    const all = readAll();
    all[getTreeId() ?? ""] = state;
    localStorage.setItem(STORAGE_KEYS.placeTreeState, JSON.stringify(all));
  } catch {
    // Not remembered: the next visit starts at the top.
  }
}
