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
// withRefs, as editing enclosing places one at a time does. Places below
// the moved ones whose stored title was the one built from the hierarchy
// (not blank, not just the name, not typed by hand) get it rebuilt too,
// in the same transaction, so their titles don't go stale and one Undo
// still takes everything back.
//
// With a date, a move is a boundary change (placeDatedMoves.ts): the old
// link ends the day before and the new one starts on that date.
//
// Loops and the places below are worked out from the whole tree's cached
// places (placeNodes.ts's placeChildren), not the hierarchy on screen,
// which a search cuts down to its matches.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { loadRecords, type GrampsRecord } from "./board/records";
import { withRefs, type RawPlaceRef } from "./placeHierarchy";
import { draftPlaceTitle } from "./placeIndex";
import { datedMovedRefs } from "./placeDatedMoves";
import { PLACE_NODE_COLUMNS, placeChildren, placeNodeFromRow } from "./placeNodes";
import { tagOfFolder } from "./placeTagFolders";
import { getViewStore } from "./registry";
import { postTransaction, type TransactionItem } from "./transactionsApi";

import { t } from "../i18n/i18n";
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

/** A place's enclosing places and tags after moving it from `from` to `to`
 * (either may be a tag folder, see placeTagFolders.ts; null: the top
 * level), or null when nothing changes. Into a tag folder adds the tag and
 * leaves its enclosing places as they are: a folder isn't geography, so
 * it doesn't take the place out of the place it's in (a move from another
 * tag folder takes that tag off). Out of a tag folder takes the tag off
 * and puts the place where it's dropped, as from the top level. */
export function movedRefsAndTags(
  refs: RawPlaceRef[], tags: string[], from: string | null, to: string | null, mode: MoveMode,
): { refs: RawPlaceRef[] | null; tags: string[] | null } | null {
  const toTag = tagOfFolder(to);
  const fromTag = tagOfFolder(from);
  if (toTag) {
    let next = tags.includes(toTag) ? tags : [...tags, toTag];
    if (mode === "move" && fromTag && fromTag !== toTag) next = next.filter((h) => h !== fromTag);
    return next === tags ? null : { refs: null, tags: next };
  }
  if (fromTag) {
    const nextTags = mode === "move" && tags.includes(fromTag) ? tags.filter((h) => h !== fromTag) : null;
    const nextRefs = movedRefs(refs, null, to, mode);
    return nextTags || nextRefs ? { refs: nextRefs, tags: nextTags } : null;
  }
  const nextRefs = movedRefs(refs, from, to, mode);
  return nextRefs ? { refs: nextRefs, tags: null } : null;
}

/** Each place's places directly inside it: a map, or a lookup. */
export type ChildrenOf = Map<string, string[]> | ((handle: string) => string[]);

function childrenOf(children: ChildrenOf, handle: string): string[] {
  return typeof children === "function" ? children(handle) : children.get(handle) ?? [];
}

/** Every place below `handles` (not themselves, unless one is below
 * another), each once; stops on a stored loop. */
export function placesBelow(children: ChildrenOf, handles: string[]): Set<string> {
  const below = new Set<string>();
  const stack = handles.flatMap((h) => childrenOf(children, h));
  while (stack.length) {
    const current = stack.pop()!;
    if (below.has(current)) continue;
    below.add(current);
    stack.push(...childrenOf(children, current));
  }
  return below;
}

/** Whether `target` is `handle` itself or somewhere inside it: putting
 * `handle` inside `target` would then close a loop. */
export function isInside(children: ChildrenOf, handle: string, target: string): boolean {
  return handle === target || placesBelow(children, [handle]).has(target);
}

/** The title a place below a move should get, or null to leave it: only
 * when its stored title is the one built from the hierarchy (not blank,
 * not just its name, not typed by hand) and the rebuilt one differs.
 * `oldTitle` and `newTitle` are what's built before and after the move. */
export function titleBelowMove(stored: unknown, name: string, oldTitle: string | null, newTitle: string | null): string | null {
  const title = typeof stored === "string" ? stored.trim() : "";
  if (!title || title === name.trim() || oldTitle == null || newTitle == null) return null;
  if (title !== oldTitle.trim() || newTitle.trim() === title) return null;
  return newTitle;
}

/** Title updates for the places below `pending` (handle -> place as it's
 * about to be saved, in either the stored or the editor's shape) whose
 * stored title was the one built from the hierarchy and is built
 * differently through `pending` (titleBelowMove). Read from the server
 * now, so each item's `old` is what's stored. Needs the Places cache
 * complete; without it, titles are left alone. Shared by moves and by
 * editing a place (placeTitlesBelow.ts). */
export async function titleUpdatesBelow(
  pending: Map<string, Record<string, unknown>>, children: ChildrenOf = wholeTreeChildren(),
): Promise<TransactionItem[]> {
  const below = [...placesBelow(children, [...pending.keys()])].filter((h) => !pending.has(h));
  if (!below.length) return [];
  const records = await loadRecords("Place", below);
  const items: TransactionItem[] = [];
  for (const old of Object.values(records)) {
    const name = ((old.name ?? {}) as { value?: string }).value ?? "";
    const title = titleBelowMove(old.title, name, draftPlaceTitle(old), draftPlaceTitle(old, pending));
    if (title != null) items.push({ type: "update", _class: "Place", handle: old.handle, old, new: { ...old, title } });
  }
  return items;
}

/** The whole tree's cached hierarchy, as a lookup. */
function wholeTreeChildren(): ChildrenOf {
  const store = getViewStore("place");
  return (handle) => placeChildren(store, handle).map((n) => n.handle);
}

/** A place's type, from the whole tree's cached places. */
function wholeTreeTypes(): (handle: string) => number | null {
  const store = getViewStore("place");
  const known = new Map<string, number | null>();
  return (handle) => {
    if (!known.has(handle)) {
      const row = store.readRowByHandle(handle, PLACE_NODE_COLUMNS, { unfiltered: true });
      known.set(handle, row ? placeNodeFromRow(row, -1).type : null);
    }
    return known.get(handle)!;
  };
}

/** A move as the server recorded it: what Undo sends back. */
export interface PlacesMove {
  message: string;
  /** Empty when nothing was written (every place was left to check). */
  transaction: TransactionItem[];
  /** How many places actually moved. */
  moved: number;
  /** How many places below them had their titles rebuilt. */
  retitled: number;
  /** Dated moves: places left as they were, a date to check by hand. */
  toCheck: string[];
  /** Dated moves: places given the new link with no old one ended. */
  onlyAdded: number;
}

/** Moves `moves` to `to` (null: the top level) as one transaction labelled
 * `message`. Resolves to null when nothing changes. Rejects when a move
 * would close a loop, or with TransactionConflictError when a place was
 * changed meanwhile; nothing is written then. */
export async function movePlaces(
  moves: PlaceMove[], to: string | null, mode: MoveMode, message: string, date?: GrampsDate | null,
): Promise<PlacesMove | null> {
  if (!canChangeData()) throw new Error(t("Moving places needs Editor rights or above."));
  const children = wholeTreeChildren();
  if (to !== null && moves.some((m) => isInside(children, m.handle, to))) {
    throw new Error(t("A place can't go inside itself, or inside a place that's inside it."));
  }
  const records = await loadRecords("Place", moves.map((m) => m.handle));
  const items: TransactionItem[] = [];
  const relinked = new Set<string>();
  const toCheck: string[] = [];
  let onlyAdded = 0;
  // Into a tag folder is never dated: a tag has no dates.
  const dated = date && !tagOfFolder(to) ? date : null;
  const typeOf = dated ? wholeTreeTypes() : () => null;
  for (const { handle, from } of moves) {
    const old = records[handle];
    if (!old) continue; // deleted meanwhile
    const refs = ((old.placeref_list as RawPlaceRef[] | undefined) ?? []).filter((r) => r && typeof r.ref === "string");
    const tags = (old.tag_list as string[] | undefined) ?? [];
    let change: { refs: RawPlaceRef[] | null; tags: string[] | null } | null;
    if (dated) {
      const fromTag = tagOfFolder(from);
      const result = datedMovedRefs(refs, typeOf, fromTag ? null : from, to, dated, mode);
      if (result.check) {
        toCheck.push(handle);
        continue;
      }
      if (result.refs && to !== null && mode === "move" && !result.ended) onlyAdded++;
      const nextTags = mode === "move" && fromTag && tags.includes(fromTag) ? tags.filter((h) => h !== fromTag) : null;
      change = result.refs || nextTags ? { refs: result.refs, tags: nextTags } : null;
    } else {
      change = movedRefsAndTags(refs, tags, from, to, mode);
    }
    if (!change) continue;
    let record: Record<string, unknown> = change.refs ? withRefs(old, change.refs) : { ...old };
    if (change.tags) record = { ...record, tag_list: change.tags };
    if (change.refs) relinked.add(handle);
    items.push({ type: "update", _class: "Place", handle, old, new: record });
  }
  if (!items.length) return toCheck.length ? { message, transaction: [], moved: 0, retitled: 0, toCheck, onlyAdded } : null;
  const moved = items.length;

  // The places below: their titles are built through the moved ones.
  const pending = new Map(items.filter((i) => relinked.has(i.handle)).map((i) => [i.handle, i.new as GrampsRecord]));
  items.push(...(await titleUpdatesBelow(pending, children)));

  const transaction = await postTransaction(items, { message });
  return { message, transaction, moved, retitled: items.length - moved, toCheck, onlyAdded };
}

/** Takes a whole move back as one transaction ("Undo: <message>"). */
export async function undoPlacesMove(move: PlacesMove): Promise<void> {
  await postTransaction(move.transaction, { undo: true, message: `Undo: ${move.message}` });
}
