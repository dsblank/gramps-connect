// The left-hand icon rail's order and hidden icons (Preferences > General >
// Sidebar), remembered in this browser for every tree: a per-person
// choice, since what one relative reaches for first (Stories, Discussions)
// isn't what a researcher does (Case Files, People). Home isn't in it -- it
// always stays first, above the rest (Sidebar.tsx).
//
// Stored as the keys in the chosen order plus the hidden ones. A view the
// app gains later, missing from a stored order, goes back in after the one
// it follows by default, so it shows up rather than staying out of sight.
import { STORAGE_KEYS } from "./storageKeys";
import { isSimpleView } from "./viewMode";

/** Viewer mode keeps an arrangement of its own. */
function storageKey(): string {
  return isSimpleView() ? STORAGE_KEYS.simpleSidebarLayout : STORAGE_KEYS.sidebarLayout;
}

export interface SidebarLayout {
  /** View keys, in rail order; empty for the default order. */
  order: string[];
  hidden: string[];
}

export const DEFAULT_SIDEBAR_LAYOUT: SidebarLayout = { order: [], hidden: [] };

const listeners = new Set<() => void>();
let cached: { raw: string | null; layout: SidebarLayout } | null = null;

function readRaw(): string | null {
  try {
    return localStorage.getItem(storageKey());
  } catch {
    return null;
  }
}

function parse(raw: string | null): SidebarLayout {
  if (!raw) return DEFAULT_SIDEBAR_LAYOUT;
  try {
    const parsed = JSON.parse(raw) as Partial<SidebarLayout> | null;
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
    return { order: strings(parsed?.order), hidden: strings(parsed?.hidden) };
  } catch {
    return DEFAULT_SIDEBAR_LAYOUT;
  }
}

/** The stored layout; the same object until it changes (for
 * useSyncExternalStore). */
export function loadSidebarLayout(): SidebarLayout {
  const raw = readRaw();
  if (!cached || cached.raw !== raw) cached = { raw, layout: parse(raw) };
  return cached.layout;
}

export function saveSidebarLayout(layout: SidebarLayout): void {
  try {
    if (layout.order.length === 0 && layout.hidden.length === 0) localStorage.removeItem(storageKey());
    else localStorage.setItem(storageKey(), JSON.stringify(layout));
  } catch {
    // Private window or storage blocked: the choice just isn't remembered.
  }
  listeners.forEach((l) => l());
}

/** For useSyncExternalStore: this tab's changes, and another tab's. */
export function subscribeSidebarLayout(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === storageKey()) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Every key of `defaults`, in the layout's order: stored keys the app no
 * longer has are dropped, and a key the stored order lacks goes in right
 * after the key it follows in `defaults` (first, if none). */
export function orderedKeys(defaults: string[], layout: SidebarLayout): string[] {
  const known = new Set(defaults);
  const result = layout.order.filter((k, i) => known.has(k) && layout.order.indexOf(k) === i);
  if (result.length === 0) return [...defaults];
  defaults.forEach((key, i) => {
    if (result.includes(key)) return;
    const after = i === 0 ? -1 : result.indexOf(defaults[i - 1]);
    result.splice(after + 1, 0, key);
  });
  return result;
}

/** True when the order is the app's own (so its group dividers still make
 * sense). */
export function isDefaultOrder(defaults: string[], layout: SidebarLayout): boolean {
  return orderedKeys(defaults, layout).every((k, i) => k === defaults[i]);
}
