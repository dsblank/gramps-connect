// Restoring a deleted record from View > Trash (TrashView.tsx): undoing the
// change that deleted it (historyUndo.ts), possibly long afterwards.
//
// A plain undo is refused once any record it touched has changed since. For
// a delete that would be nearly always, in time: a family gains a child,
// and its deleted father can't come back. But a delete only takes links
// out of the records around it, so here those are put back into the records
// as they are now, keeping the later changes. When that can't be done
// cleanly (the family has another father by now), it's refused as before.
import { currentRecords, checkHistoryUndo, recordLabel, sameData, stillAsLeft, type HistoryUndo, type UndoBlock } from "./historyUndo";
import { assignGrampsIds } from "./grampsIds";
import { valuesInUse } from "./recordLinks";
import type { GrampsClass } from "./board/records";
import type { TransactionItem } from "./transactionsApi";

export interface RestorePlan {
  undo: HistoryUndo;
  block: UndoBlock | null;
  /** Records changed since the delete, whose changes are kept. */
  kept: string[];
  /** Restored records whose Gramps ID another record has by now. */
  newIds: string[];
}

class Conflict extends Error {}

/** `now` with what changed from `before` to `after` taken back, throwing
 * Conflict where `now` no longer holds what the change left. */
function takeBack(before: unknown, after: unknown, now: unknown): unknown {
  if (sameData(before, after)) return now;
  if (sameData(after, now)) return before;
  if (Array.isArray(before) && Array.isArray(after) && Array.isArray(now)) {
    if (before.length === after.length) {
      // A change inside an item (a citation taken off an event reference):
      // only when the list still has that same item in that place.
      if (now.length !== after.length) throw new Conflict();
      return now.map((item, i) => (sameData(before[i], after[i]) ? item : takeBackItem(before[i], after[i], item)));
    }
    // Items taken out: put them back where they were, as near as can be.
    const left = [...after];
    const removed: [number, unknown][] = [];
    before.forEach((item, i) => {
      const at = left.findIndex((other) => sameData(item, other));
      if (at >= 0) left.splice(at, 1);
      else removed.push([i, item]);
    });
    if (left.length) throw new Conflict();
    const result = [...now];
    for (const [i, item] of removed) {
      if (!result.some((other) => sameData(item, other))) result.splice(Math.min(i, result.length), 0, item);
    }
    return result;
  }
  if (isObject(before) && isObject(after) && isObject(now)) {
    const result = { ...now };
    for (const key of Object.keys(before)) {
      if (key !== "change" && key !== "_class") result[key] = takeBack(before[key], after[key], now[key]);
    }
    return result;
  }
  throw new Conflict();
}

function takeBackItem(before: unknown, after: unknown, now: unknown): unknown {
  if (!sameData(after, now)) throw new Conflict();
  return before;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** `item` made to take its change back out of `current`, or null when that
 * can't be done without losing something. */
export function rebase(item: TransactionItem, current: Record<string, unknown> | undefined): TransactionItem | null {
  if (item.type !== "update" || !current) return null;
  try {
    return { ...item, old: takeBack(item.old, item.new, current), new: current };
  } catch (err) {
    if (err instanceof Conflict) return null;
    throw err;
  }
}

/** `count` unused Gramps IDs for `cls`, none of them in `taken` (the other
 * records being restored, which the server doesn't have yet). */
async function freshIds(token: string, cls: string, count: number, taken: Set<string>): Promise<string[]> {
  const pick = async (n: number) => {
    const { objects } = await assignGrampsIds(token, Array.from({ length: n }, () => ({ _class: cls })), { builtInFallback: true });
    return objects.map((o) => String(o.gramps_id)).filter((id) => !taken.has(id));
  };
  const ids = await pick(count);
  return ids.length === count ? ids : (await pick(count + taken.size)).slice(0, count);
}

/** What restoring `undo`'s records comes to now. */
export async function planRestore(token: string, undo: HistoryUndo): Promise<RestorePlan> {
  const current = await currentRecords(token, undo.items);
  const kept: string[] = [];
  let items = undo.items.map((item) => {
    const now = current.get(`${item._class}:${item.handle}`);
    if (stillAsLeft(item, now)) return item;
    const rebased = rebase(item, now);
    if (!rebased) return item; // checkHistoryUndo() names it
    kept.push(recordLabel(item, now));
    return rebased;
  });
  const block = await checkHistoryUndo(token, { ...undo, items }, current);

  // Gramps gives a deleted record's ID to a new one sooner or later.
  const newIds: string[] = [];
  if (!block) {
    const ids = new Map<string, string[]>();
    const idOf = (item: TransactionItem) => (item.type === "delete" ? String((item.old as { gramps_id?: string } | null)?.gramps_id ?? "") : "");
    for (const item of items) if (idOf(item)) ids.set(item._class, [...(ids.get(item._class) ?? []), idOf(item)]);
    for (const [cls, values] of ids) {
      const used = await valuesInUse(token, cls as GrampsClass, "gramps_id", values);
      if (!used.size) continue;
      const clash = (item: TransactionItem) => item._class === cls && used.has(idOf(item));
      const fresh = await freshIds(token, cls, items.filter(clash).length, new Set(values));
      items = items.map((item) => {
        if (!clash(item)) return item;
        newIds.push(recordLabel(item, item.old));
        return { ...item, old: { ...(item.old as object), gramps_id: fresh.shift() } };
      });
    }
  }
  return { undo: { ...undo, items }, block, kept, newIds };
}
