// Where the save functions (objectsApi.ts, transactionsApi.ts) say what
// they saved. The work is in onSave.ts, loaded only when it's needed.
import type { TransactionItem } from "../transactionsApi";

/** Records whose changes can move someone's estimate. */
const RELEVANT = new Set(["Person", "Family", "Event", "Citation"]);

export function noteSaved(items: TransactionItem[]): void {
  if (!Array.isArray(items) || !items.some((i) => RELEVANT.has(i._class))) return;
  void import("./onSave").then(({ updateAfterSave }) => updateAfterSave(items)).catch(() => {});
}
