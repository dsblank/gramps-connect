import { useSyncExternalStore } from "react";
import { sectionOpenKey, STORAGE_KEYS } from "../../store/storageKeys";

// Where these sections were remembered when it was once for every list
// together: still read, so what someone had chosen carries over.
const EARLIER_KEYS: Record<string, string | undefined> = {
  citations: STORAGE_KEYS.citationsSectionOpen,
  events: STORAGE_KEYS.eventsSectionOpen,
  imageDetails: STORAGE_KEYS.imageDetailsSectionOpen,
};

// Choices that couldn't be stored (a private window, blocked storage): they
// last until the page is reloaded.
const unstored = new Map<string, boolean>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function read(viewKey: string, name: string, defaultOpen: boolean): boolean {
  const key = sectionOpenKey(viewKey, name);
  const kept = unstored.get(key);
  if (kept !== undefined) return kept;
  try {
    const earlier = EARLIER_KEYS[name];
    const stored = localStorage.getItem(key) ?? (earlier ? localStorage.getItem(earlier) : null);
    return stored === null ? defaultOpen : stored === "1";
  } catch {
    return defaultOpen;
  }
}

function write(viewKey: string, name: string, open: boolean) {
  const key = sectionOpenKey(viewKey, name);
  try {
    localStorage.setItem(key, open ? "1" : "0");
    unstored.delete(key);
  } catch {
    unstored.set(key, open);
  }
  listeners.forEach((listener) => listener());
}

export interface Section {
  open: boolean;
  /** Opens it: after adding something to it, which would otherwise land out
   * of sight. */
  show: () => void;
  /** SectionShell's props for a section with this many items (shown after
   * the label), or just with something in it or not. With nothing in it
   * there's nothing to open or close, so it's a plain label. */
  shell: (items: number | boolean) => { open: boolean; onToggle?: () => void; count?: number };
}

/** A collapsible section of the pane beside a list. Open or closed is
 * remembered per browser for each list (`viewKey`), for all its records
 * rather than per record. */
export function useSection(viewKey: string, name: string, defaultOpen = true): Section {
  const open = useSyncExternalStore(subscribe, () => read(viewKey, name, defaultOpen));
  return {
    open,
    show: () => {
      if (!read(viewKey, name, defaultOpen)) write(viewKey, name, true);
    },
    shell: (items) => ({
      open,
      onToggle: items ? () => write(viewKey, name, !open) : undefined,
      count: typeof items === "number" ? items : undefined,
    }),
  };
}
