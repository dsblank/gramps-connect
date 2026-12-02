// Moving places in the Places hierarchy (PlacesTree.tsx): dragging tiles
// onto a place, or "Move to…". A move edits each place's enclosing places
// (placeref_list):
// - "move": the link to the place it was shown in (`from`) is pointed at
//   the target instead, keeping that link's date; its other enclosing
//   places stay. From the top level (no `from`), the target is added.
//   To the top level (no target), the link to `from` is removed.
// - "also" (Ctrl/Cmd-drag): the target is added as another enclosing
//   place, like a link in a file manager.
//
// Every move is ONE transaction through POST /api/transactions/, however
// many places: one History entry, one Undo. Each place's `old` is the
// record as read just before, so the server refuses the whole move if
// someone changed one meanwhile (TransactionConflictError). Titles that
// were following the hierarchy are rebuilt with placeHierarchy.ts's
// withRefs, as editing enclosing places one at a time does; places below
// the moved ones keep their stored titles (the existing rule).
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { loadRecords } from "./board/records";
import { withRefs, type RawPlaceRef } from "./placeHierarchy";
import { postTransaction, type TransactionItem } from "./transactionsApi";

export type MoveMode = "move" | "also";

export interface PlaceMove {
  /** The place being moved. */
  handle: string;
  /** The place it's shown in, or null at the top level. */
  from: string | null;
}

/** `refs` after moving the place from `from` to `to` (null: the top level)
 * in `mode`, or null when nothing changes. */
export function movedRefs(refs: RawPlaceRef[], from: string | null, to: string | null, mode: MoveMode): RawPlaceRef[] | null {
  const hasTarget = to !== null && refs.some((r) => r.ref === to);
  if (mode === "also") {
    if (to === null || hasTarget) return null;
    return [...refs, { _class: "PlaceRef", ref: to }];
  }
  if (from === to) return null;
  if (from === null) {
    // From the top level: it gains an enclosing place.
    return to === null || hasTarget ? null : [...refs, { _class: "PlaceRef", ref: to }];
  }
  if (!refs.some((r) => r.ref === from)) return null; // no longer in `from`
  if (to === null || hasTarget) {
    // To the top level, or into a place it's already in: just leave `from`.
    return refs.filter((r) => r.ref !== from);
  }
  // Each link to `from` (two date ranges are two links) points at `to`,
  // keeping its date; a second one would be a duplicate, so it goes.
  let pointed = false;
  const next: RawPlaceRef[] = [];
  for (const r of refs) {
    if (r.ref !== from) next.push(r);
    else if (!pointed) {
      next.push({ ...r, ref: to });
      pointed = true;
    } else if (r.date) {
      next.push({ ...r, ref: to });
    }
  }
  return next;
}

/** Whether `target` is `handle` itself or somewhere inside it, by the
 * cached hierarchy (`children`: each place's places directly inside it):
 * putting `handle` inside `target` would then close a loop. */
export function isInside(children: Map<string, string[]>, handle: string, target: string): boolean {
  const stack = [handle];
  const seen = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    if (current === target) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(children.get(current) ?? []));
  }
  return false;
}

/** A move as the server recorded it: what Undo sends back. */
export interface PlacesMove {
  message: string;
  transaction: TransactionItem[];
  /** How many places actually changed. */
  moved: number;
}

/** Moves `moves` to `to` (null: the top level) as one transaction labelled
 * `message`. Resolves to null when nothing changes. Rejects when a move
 * would close a loop (`children`, as for isInside), or with
 * TransactionConflictError when a place was changed meanwhile; nothing is
 * written then. */
export async function movePlaces(
  moves: PlaceMove[], to: string | null, mode: MoveMode, children: Map<string, string[]>, message: string,
): Promise<PlacesMove | null> {
  if (!canChangeData()) throw new Error("Moving places needs Editor rights or above.");
  if (to !== null && moves.some((m) => isInside(children, m.handle, to))) {
    throw new Error("A place can't go inside itself, or inside a place that's inside it.");
  }
  const records = await loadRecords("Place", moves.map((m) => m.handle));
  const items: TransactionItem[] = [];
  for (const { handle, from } of moves) {
    const old = records[handle];
    if (!old) continue; // deleted meanwhile
    const refs = ((old.placeref_list as RawPlaceRef[] | undefined) ?? []).filter((r) => r && typeof r.ref === "string");
    const next = movedRefs(refs, from, to, mode);
    if (!next) continue;
    items.push({ type: "update", _class: "Place", handle, old, new: withRefs(old, next) });
  }
  if (!items.length) return null;
  const transaction = await postTransaction(items, { message });
  return { message, transaction, moved: items.length };
}

/** Takes a whole move back as one transaction ("Undo: <message>"). */
export async function undoPlacesMove(move: PlacesMove): Promise<void> {
  await postTransaction(move.transaction, { undo: true, message: `Undo: ${move.message}` });
}
