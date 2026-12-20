/** Marks an area whose arrow keys are its own: a list's ↑/↓ (DataTable.tsx)
 * leave the list selection alone while you're working there, so they
 * scroll what's in front of you instead (#254). Dialogs and floating
 * windows (role="dialog") count without it. Spread onto the element:
 * `<Box {...OWN_ARROW_KEYS}>`. */
export const OWN_ARROW_KEYS = { "data-own-arrow-keys": "" } as const;

/** Whether `target` is inside a dialog, a floating window or an area marked
 * OWN_ARROW_KEYS. */
export function ownsArrowKeys(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[role='dialog'], [data-own-arrow-keys]") !== null;
}
