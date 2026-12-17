// Saving a real run's changes, and undoing them -- the main-thread half of
// changesBootstrap.ts's commits (see GRAMPLET_WRITES_PLAN.md). Each group of
// changes a Gramplet closes is one POST /api/transactions/: atomic, and with
// force=false (the default) the server refuses the whole group if any
// record's `old` no longer matches what's stored -- i.e. someone changed it
// since the Gramplet read it -- instead of overwriting their edit. The
// endpoint doesn't validate objects, which is why the worker checks each one
// against its Gramps schema before it gets here.
import { getToken, hasPermissions } from "../auth/auth";
import { assignGrampsIds } from "../store/grampsIds";
import { postTransaction } from "../store/transactionsApi";
import type { TransactionItem } from "./types";

import { t } from "../i18n/i18n";
/** /api/transactions/ needs all three, i.e. Editor and above. */
export const CHANGE_DATA_PERMISSIONS = ["AddObject", "EditObject", "DeleteObject"];

export function canChangeData(): boolean {
  return hasPermissions(...CHANGE_DATA_PERMISSIONS);
}

/** A saved group: the transaction exactly as the server recorded it, which
 * is what ?undo=true takes back. */
export interface CommittedGroup {
  message: string;
  transaction: TransactionItem[];
}

/** Saves one group. Records the Gramplet made with new() arrive without a
 * Gramps ID (the worker can't see the tree's ID formats or the caches
 * assignGrampsIds() reads), so they get one here, from the tree's own
 * format or Gramps' built-in one -- /api/transactions/ stores records as
 * sent and refuses a new one without. `ids` says which ID each got, by
 * handle, so the run's own copies match what was saved. */
export async function commitChangeGroup(
  message: string,
  items: TransactionItem[],
): Promise<CommittedGroup & { ids: Record<string, string> }> {
  if (!canChangeData()) throw new Error(t("Saving changes needs Editor rights or above."));
  const ids: Record<string, string> = {};
  const needIds = items.filter((item) => item.type === "add" && needsGrampsId(item.new));
  if (needIds.length) {
    const { objects } = await assignGrampsIds(
      await getToken(),
      needIds.map((item) => item.new as Record<string, unknown>),
      { builtInFallback: true },
    );
    const withId = new Map(needIds.map((item, i) => [item, objects[i]]));
    items = items.map((item) => {
      const object = withId.get(item);
      if (!object) return item;
      if (typeof object.gramps_id === "string" && object.gramps_id) ids[item.handle] = object.gramps_id;
      return { ...item, new: object };
    });
  }
  const transaction = await postTransaction(items, { message });
  return { message, transaction, ids };
}

function needsGrampsId(object: unknown): boolean {
  // Tags have no gramps_id at all; assignGrampsIds() passes those through.
  return typeof object === "object" && object !== null && "gramps_id" in object && !(object as { gramps_id: unknown }).gramps_id;
}

/** Undoes `groups`, last first, each as its own transaction. Stops at the
 * first one the server refuses (most likely: one of its records has been
 * changed again since), saying how many were already undone. */
export async function undoCommittedGroups(groups: CommittedGroup[]): Promise<void> {
  const reversed = [...groups].reverse();
  for (const [i, group] of reversed.entries()) {
    try {
      await postTransaction(group.transaction, { undo: true, message: `Undo: ${group.message}` });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(i === 0 ? reason : `Undid ${i} of ${reversed.length} groups, then: ${reason}`);
    }
  }
}
