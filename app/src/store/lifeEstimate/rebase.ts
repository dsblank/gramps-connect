// A transaction refused only because someone's estimated dates were worked
// out again since: the same transaction, with the estimates as they are now.
import { loadRecords, type GrampsRecord } from "../board/records";
import { sameData } from "../historyUndo";
import type { TransactionItem } from "../transactionsApi";
import { storedOn, withEstimates, withoutEstimates } from "./attributes";

/** Null when that isn't why (the caller's refusal stands). With `undo`,
 * each item's `new` is what's expected to be stored; otherwise its `old`. */
export async function withCurrentEstimates(items: TransactionItem[], undo: boolean): Promise<TransactionItem[] | null> {
  const expected = (i: TransactionItem) => (undo ? i.new : i.old) as GrampsRecord | null;
  const people = items.filter((i) => i._class === "Person" && expected(i));
  if (!people.length) return null;
  const current = await loadRecords("Person", people.map((i) => i.handle));
  let moved = false;
  const out: TransactionItem[] = [];
  for (const item of items) {
    const was = item._class === "Person" ? expected(item) : null;
    const now = current[item.handle];
    if (!was || !now || sameData(was, now)) {
      out.push(item);
      continue;
    }
    if (!sameData(withoutEstimates(was), withoutEstimates(now))) return null;
    moved = true;
    const estimates = storedOn(now.attribute_list);
    const keep = (record: unknown) => {
      const r = record as GrampsRecord | null;
      return r && { ...r, attribute_list: withEstimates(r.attribute_list, estimates) };
    };
    out.push({ ...item, old: undo ? keep(item.old) : now, new: undo ? now : keep(item.new) });
  }
  return moved ? out : null;
}
