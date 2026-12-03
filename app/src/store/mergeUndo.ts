// Undo for a merge (MergeDialog.tsx). gramps-web-api's merge routes answer
// with nothing, but Gramps records the merge as one transaction in the
// tree's History: the kept record updated, everything that pointed at the
// removed one repointed, the removed one deleted. After a merge, that
// entry is found (by the removed record's delete) and read back with its
// before and after data, so the Undo notice can send it back reversed
// through POST /api/transactions/ (postTransaction), as Delete's Undo
// does -- together with any follow-up change (a place's other name taken
// back out), so one Undo puts everything back.
//
// A merge can change one record more than once (Merge Places updates the
// kept place, then again while repointing). gramps-web-api checks an undo
// against each change's own after-state, so a record changed twice would
// look as if someone else had changed it since. collapseChanges() turns
// each record's changes into one, from its first before-state to its last
// after-state, which is what an undo needs anyway.
import { API_BASE } from "../config";
import { apiFetch } from "./apiFetch";
import type { TransactionItem } from "./transactionsApi";

/** gramps.gen.db.dbconst: TXNADD, TXNUPD, TXNDEL. */
const TRANS_TYPES: Record<number, TransactionItem["type"]> = { 0: "add", 1: "update", 2: "delete" };
/** gramps.gen.db.REFERENCE_KEY: backlink bookkeeping, not a record. */
const REFERENCE_CLASS = "7";

export interface HistoryChange {
  obj_class: string | number;
  obj_handle: string;
  trans_type: number;
  old_data?: unknown;
  new_data?: unknown;
}

export interface HistoryTransaction {
  id: number;
  changes: HistoryChange[];
}

/** One item per record, in the order each record was first changed: from
 * its state before its first change to its state after its last. A record
 * added and then deleted in the same changes leaves nothing. */
export function collapseChanges(items: TransactionItem[]): TransactionItem[] {
  const byRecord = new Map<string, { first: TransactionItem; last: TransactionItem }>();
  for (const item of items) {
    const key = `${item._class}:${item.handle}`;
    const seen = byRecord.get(key);
    if (seen) seen.last = item;
    else byRecord.set(key, { first: item, last: item });
  }
  const out: TransactionItem[] = [];
  for (const { first, last } of byRecord.values()) {
    const added = first.type === "add";
    const deleted = last.type === "delete";
    if (added && deleted) continue;
    out.push({
      type: added ? "add" : deleted ? "delete" : "update",
      _class: first._class,
      handle: first.handle,
      old: added ? null : first.old,
      new: deleted ? null : last.new,
    });
  }
  return out;
}

/** A History entry's changes as transaction items (references left out). */
export function historyToItems(transaction: HistoryTransaction): TransactionItem[] {
  return transaction.changes
    .filter((c) => String(c.obj_class) !== REFERENCE_CLASS && c.trans_type in TRANS_TYPES)
    .map((c) => ({
      type: TRANS_TYPES[c.trans_type],
      _class: String(c.obj_class),
      handle: c.obj_handle,
      old: c.old_data ?? null,
      new: c.new_data ?? null,
    }));
}

/** The merge that just deleted `removedHandle` (a `className` record, e.g.
 * "Place"), read back from History as transaction items, or null when it
 * can't be found (History off, or too many changes since). */
export async function fetchMergeTransaction(token: string, className: string, removedHandle: string): Promise<TransactionItem[] | null> {
  const headers = { Authorization: `Bearer ${token}` };
  const list = await apiFetch(`${API_BASE}/api/transactions/history/?sort=-id&page=1&pagesize=20`, { headers });
  if (!list.ok) return null;
  const recent = (await list.json()) as HistoryTransaction[];
  const merge = recent.find((tx) => tx.changes.some(
    (c) => String(c.obj_class) === className && c.obj_handle === removedHandle && TRANS_TYPES[c.trans_type] === "delete",
  ));
  if (!merge) return null;
  const full = await apiFetch(`${API_BASE}/api/transactions/history/${merge.id}?old=1&new=1`, { headers });
  if (!full.ok) return null;
  return historyToItems((await full.json()) as HistoryTransaction);
}
