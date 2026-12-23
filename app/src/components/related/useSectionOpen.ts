import { useState } from "react";

function read(key: string, defaultOpen: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? defaultOpen : stored === "1";
  } catch {
    return defaultOpen;
  }
}

/** Open/closed state for a collapsible section (SectionShell's `open` and
 * `onToggle`), remembered per browser under `key` (a STORAGE_KEYS entry)
 * for every record, not per record. */
export function useSectionOpen(key: string, defaultOpen: boolean): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => read(key, defaultOpen));
  return [
    open,
    (next) => {
      setOpen(next);
      try {
        localStorage.setItem(key, next ? "1" : "0");
      } catch {
        // Private window or blocked storage: back to the default next time.
      }
    },
  ];
}
