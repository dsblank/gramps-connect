// The Places tree (PlacesTree.tsx): which places are inside which, built
// from the Places cache's enclosing places (each place's placeref_list).
// Pure, so it can be tested without a store.
//
// Gramps' hierarchy isn't a strict tree:
// - A place can be inside more than one place, often with dates (a town in
//   county A until 1850, then county B). It's listed under each, as in
//   Gramps' own Place Tree view, and each listing carries that link's dates.
// - The same enclosing place can appear twice in one list (two date
//   ranges); it's listed once under that place, with both dates.
// - A loop (A inside B inside A) can be stored even though the app refuses
//   to make one. Its places have no top, so they'd never be reached from
//   the top level; one place on each loop is put at the top level, marked,
//   so it can be found and fixed.
// - An enclosing place that isn't in the cache: once everything has
//   loaded, the link points at nothing (a deleted place) and is ignored.
//   While the cache is still loading, the place waits for it rather than
//   briefly showing at the top level.
import type { GrampsDate } from "@gramps-connect/gramps-date";

export interface PlaceLink {
  ref: string;
  date?: GrampsDate;
  /** A link to a tag folder (placeTagFolders.ts), not to a real place. */
  folder?: boolean;
}

export interface PlaceNode {
  /** Row index in the list's cache: what selection is keyed by. */
  index: number;
  handle: string;
  /** What the tile and tree show: the name, else the title, else the
   * Gramps ID. */
  label: string;
  /** The PlaceType value, or null. */
  type: number | null;
  coords: [number, number] | null;
  parents: PlaceLink[];
  /** Its tags' handles, when it has any. */
  tags?: string[];
}

export interface PlaceTree {
  byHandle: Map<string, PlaceNode>;
  /** Each place's places directly inside it: those that have places inside
   * them first, then the rest, each by name. */
  children: Map<string, string[]>;
  /** The top level, in the same order. */
  top: string[];
  /** Places at the top level only because they're on a loop. */
  loops: Set<string>;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** Builds the tree from the cached places. `complete` is whether the cache
 * holds every place (see the header on missing enclosing places). */
export function buildPlaceTree(nodes: PlaceNode[], complete: boolean): PlaceTree {
  const byHandle = new Map(nodes.map((n) => [n.handle, n]));
  const children = new Map<string, string[]>();
  const top: string[] = [];
  for (const node of nodes) {
    let known = 0;
    let waiting = false;
    const seen = new Set<string>();
    for (const { ref } of node.parents) {
      if (byHandle.has(ref)) {
        known++;
        if (seen.has(ref) || ref === node.handle) continue;
        seen.add(ref);
        const list = children.get(ref);
        if (list) list.push(node.handle);
        else children.set(ref, [node.handle]);
      } else if (!complete) {
        waiting = true;
      }
    }
    if (!known && !waiting) top.push(node.handle);
  }

  // Loops: anything not reachable from the top level, once all is loaded.
  const loops = new Set<string>();
  if (complete) {
    const reached = new Set<string>();
    const reach = (start: string) => {
      const stack = [start];
      while (stack.length) {
        const handle = stack.pop()!;
        if (reached.has(handle)) continue;
        reached.add(handle);
        for (const child of children.get(handle) ?? []) if (!reached.has(child)) stack.push(child);
      }
    };
    for (const handle of top) reach(handle);
    const byLabel = [...nodes].sort((a, b) => collator.compare(a.label, b.label));
    for (const node of byLabel) {
      if (reached.has(node.handle)) continue;
      // Every enclosing place of an unreached place is unreached too, so
      // walking up always comes back round: the place it comes back to is
      // on the loop, not merely below one.
      const walked = new Set<string>();
      let handle = node.handle;
      while (!walked.has(handle)) {
        walked.add(handle);
        const up = byHandle.get(handle)!.parents.find((p) => byHandle.has(p.ref));
        if (!up) break;
        handle = up.ref;
      }
      loops.add(handle);
      top.push(handle);
      reach(handle);
    }
  }

  const order = (a: string, b: string) => {
    const aInside = children.has(a) ? 0 : 1;
    const bInside = children.has(b) ? 0 : 1;
    return aInside - bInside || collator.compare(byHandle.get(a)!.label, byHandle.get(b)!.label);
  };
  for (const list of children.values()) list.sort(order);
  top.sort(order);
  return { byHandle, children, top, loops };
}

/** The dates on `node`'s links to `parent` (none when undated). */
export function linkDates(node: PlaceNode, parent: string): GrampsDate[] {
  return node.parents.filter((p) => p.ref === parent && p.date).map((p) => p.date!);
}

/** A path from the top level down to `handle`, following each place's
 * first enclosing place that's in the tree: where "show this place" opens.
 * Stops at a loop rather than going round it. */
export function pathTo(tree: PlaceTree, handle: string): string[] {
  const top = new Set(tree.top);
  const path = [handle];
  const seen = new Set(path);
  let current = handle;
  while (!top.has(current)) {
    const up = tree.byHandle.get(current)?.parents.find((p) => tree.byHandle.has(p.ref) && !seen.has(p.ref));
    if (!up) break;
    current = up.ref;
    seen.add(current);
    path.unshift(current);
  }
  return path;
}
