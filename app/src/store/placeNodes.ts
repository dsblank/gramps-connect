// The Places cache's rows as PlaceNodes (placeTree.ts): what the Places
// hierarchy (PlacesTree.tsx) is built from, and the places directly inside
// a place for its pin map in the side panel (related/PlaceMapPicture.tsx).
import { t } from "../i18n/i18n";
import type { PlaceLink, PlaceNode } from "./placeTree";
import type { ViewStore } from "./viewStore";
import { parseCoords } from "./visualData";

/** The Places cache columns a PlaceNode is read from, in this order. */
export const PLACE_NODE_COLUMNS = ["handle", "name_value", "title", "gramps_id", "place_type", "lat", "long", "placerefs", "tag_handles"];

/** One row of PLACE_NODE_COLUMNS as a node; `index` is its row in the
 * list's cache (-1 when it isn't one). */
export function placeNodeFromRow(r: unknown[], index: number): PlaceNode {
  let parents: PlaceLink[] = [];
  if (typeof r[7] === "string") {
    try {
      const parsed: unknown = JSON.parse(r[7]);
      if (Array.isArray(parsed)) parents = parsed.filter((p): p is PlaceLink => !!p && typeof (p as PlaceLink).ref === "string");
    } catch {
      // Unreadable: treated as having no enclosing places.
    }
  }
  let tags: string[] = [];
  if (typeof r[8] === "string") {
    try {
      const parsed: unknown = JSON.parse(r[8]);
      if (Array.isArray(parsed)) tags = parsed.filter((h): h is string => typeof h === "string");
    } catch {
      // Unreadable: treated as having no tags.
    }
  }
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    handle: String(r[0]),
    label: text(r[1]) || text(r[2]) || (text(r[3]) ? `[${text(r[3])}]` : t("(no name)")),
    type: typeof r[4] === "number" ? r[4] : null,
    coords: parseCoords(text(r[5]) || null, text(r[6]) || null),
    index,
    parents,
    ...(tags.length ? { tags } : {}),
  };
}

/** What the Places hierarchy calls `handle` (its name, else title, else
 * ID), from the whole tree's cached places, or null when it isn't there. */
export function placeLabel(store: ViewStore, handle: string): string | null {
  const row = store.readRowByHandle(handle, PLACE_NODE_COLUMNS, { unfiltered: true });
  return row ? placeNodeFromRow(row, -1).label : null;
}

// Built once per change to the cache and shared by every caller.
let childIndex: { store: ViewStore; revision: number; loadedCount: number; children: Map<string, PlaceNode[]> } | null = null;

/** The places directly inside `handle`, from the whole tree's cached
 * places (also while the list is searched), each once. Empty while the
 * cache has none yet. */
export function placeChildren(store: ViewStore, handle: string): PlaceNode[] {
  const snapshot = store.getSnapshot();
  if (!childIndex || childIndex.store !== store || childIndex.revision !== snapshot.revision || childIndex.loadedCount !== snapshot.loadedCount) {
    const children = new Map<string, PlaceNode[]>();
    for (const row of store.readColumns(PLACE_NODE_COLUMNS, { unfiltered: true })) {
      const node = placeNodeFromRow(row, -1);
      const seen = new Set<string>();
      for (const { ref } of node.parents) {
        if (seen.has(ref) || ref === node.handle) continue;
        seen.add(ref);
        const list = children.get(ref);
        if (list) list.push(node);
        else children.set(ref, [node]);
      }
    }
    childIndex = { store, revision: snapshot.revision, loadedCount: snapshot.loadedCount, children };
  }
  return childIndex.children.get(handle) ?? [];
}
