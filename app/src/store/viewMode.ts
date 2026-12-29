// Viewer mode or Researcher mode: how much of the app is on screen. Viewer mode
// is for relatives who came to look, read and add what they know; Researcher mode
// is the whole app. The one place that says what Viewer mode leaves out.
//
// It only tidies up. What someone may do or see is still up to their role
// and the server, and a link to something left out still opens it.
//
// The role picks where someone starts; what they choose themselves is
// remembered in this browser and wins from then on.
import { useSyncExternalStore } from "react";
import { N_ } from "../i18n/i18n";
import type { RelatedSection } from "../components/related/config";
import { STORAGE_KEYS } from "./storageKeys";

export type ViewMode = "simple" | "full";

const listeners = new Set<() => void>();
// For this session, where storage is blocked.
let session: ViewMode | null = null;

function stored(): ViewMode | null {
  try {
    const value = localStorage.getItem(STORAGE_KEYS.viewMode);
    return value === "simple" || value === "full" ? value : null;
  } catch {
    return session;
  }
}

let starting: ViewMode = "full";

/** Where someone starts, by what their role allows (App.tsx, once they're
 * signed in): Guests and Members, who can't add anything, in Viewer mode. */
export function setStartingViewMode(canAdd: boolean): void {
  const mode = canAdd ? "full" : "simple";
  if (mode === starting) return;
  starting = mode;
  listeners.forEach((l) => l());
}

export function getViewMode(): ViewMode {
  return stored() ?? starting;
}

export function isSimpleView(): boolean {
  return getViewMode() === "simple";
}

export function setViewMode(mode: ViewMode): void {
  session = mode;
  try {
    localStorage.setItem(STORAGE_KEYS.viewMode, mode);
  } catch {
    // Storage blocked: for this session only.
  }
  listeners.forEach((l) => l());
}

export function subscribeViewMode(listener: () => void): () => void {
  listeners.add(listener);
  // registry.ts subscribes on import, which tests do without a window.
  const target = typeof window === "undefined" ? null : window;
  target?.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    target?.removeEventListener("storage", listener);
  };
}

export function useViewMode(): ViewMode {
  return useSyncExternalStore(subscribeViewMode, getViewMode);
}

/** The lists Viewer mode offers in the sidebar and the View menu. */
const SIMPLE_VIEWS = ["person", "family", "media", "topics", "story", "blog"];

export function inViewMode<V extends { key: string }>(views: V[]): V[] {
  return isSimpleView() ? views.filter((v) => SIMPLE_VIEWS.includes(v.key)) : views;
}

/** A list's name (untranslated): Viewer mode's Media is Photos. */
export function viewLabel(view: { key: string; label: string }): string {
  return isSimpleView() && view.key === "media" ? N_("Photos") : view.label;
}

/** The parts of a record's page that Viewer mode shows before "Show more". */
const SIMPLE_SECTIONS: Record<string, RelatedSection[]> = {
  person: ["parents", "families", "events", "media", "notes"],
  family: ["parents", "children", "events", "media", "notes"],
  event: ["place", "participants", "media", "notes"],
  place: ["media", "notes", "backlinks"],
  media: ["imageFacts", "comparisons", "notes", "backlinks"],
  story: [],
  blog: ["postText"],
};

export function simpleSections(type: string): RelatedSection[] | undefined {
  return SIMPLE_SECTIONS[type];
}
