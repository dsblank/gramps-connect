// The list rows' "Ctrl/Cmd+click selects another row..." hint (DataTable.tsx):
// how often it has been shown in this browser, so it teaches the trick a few
// times and then stops covering the list. Once someone has used Ctrl/Cmd or
// Shift to select, they know it, and it isn't shown again.
import { STORAGE_KEYS } from "./storageKeys";

const KEY = STORAGE_KEYS.rowHint;
/** How many times the hint is shown before it stops by itself. */
export const ROW_HINT_TIMES = 3;

function shownCount(): number {
  try {
    const n = Number(localStorage.getItem(KEY) ?? "0");
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function setCount(n: number): void {
  try {
    localStorage.setItem(KEY, String(n));
  } catch {
    // Storage blocked: the hint just keeps showing.
  }
}

/** Whether the hint should still be shown. */
export function rowHintWanted(): boolean {
  return shownCount() < ROW_HINT_TIMES;
}

/** The hint was just shown once more. */
export function noteRowHintShown(): void {
  setCount(shownCount() + 1);
}

/** Ctrl/Cmd or Shift was used to select: no more hints. */
export function noteMultiSelectUsed(): void {
  setCount(ROW_HINT_TIMES);
}
