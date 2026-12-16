// The Places selection pane's "Titles" button: give each selected place
// the stored title the active place format builds from its name and
// enclosing places -- what the place editor's "From the name and
// enclosing places" choice does for one place, for hundreds at once.
//
// Unlike the titles rebuilt below a move (placeMoves.ts), this replaces
// hand-typed titles too: that's what it's for (issue #201). The preview
// lists every change before anything is saved.
//
// Saving is ONE transaction through POST /api/transactions/, however many
// places: one History entry, one Undo. Each place's `old` is the record as
// read just before, so the server refuses the whole batch if someone
// changed one meanwhile (TransactionConflictError).
import { loadRecords } from "./board/records";
import { getDisplaySettings } from "./displaySettings";
import { formatPlace } from "./placeDisplay";
import { completePlaceIndex } from "./placeIndex";
import { postTransaction, type TransactionItem } from "./transactionsApi";

export interface PlaceTitleRebuild {
  handle: string;
  grampsId: string;
  /** The stored title now ("" when blank). */
  from: string;
  /** The title the place format builds. */
  to: string;
}

/** The selected places whose stored title differs from the one the active
 * place format builds, sorted by Gramps ID; null while the Places cache
 * isn't complete yet. Places with no name are left out (nothing to build
 * from). */
export function findPlaceTitleRebuilds(handles: string[]): PlaceTitleRebuild[] | null {
  const idx = completePlaceIndex();
  if (!idx) return null;
  const settings = getDisplaySettings();
  const fmt = settings.place.formats[settings.place.active] ?? settings.place.formats[0];
  const lookup = (h: string) => idx.places.get(h);
  const out: PlaceTitleRebuild[] = [];
  for (const handle of new Set(handles)) {
    if (!idx.places.get(handle)?.name?.value?.trim()) continue;
    const to = formatPlace(lookup, handle, fmt);
    if (to == null || !to.trim()) continue;
    const from = idx.titles.get(handle) ?? "";
    if (from.trim() === to.trim()) continue;
    out.push({ handle, grampsId: idx.grampsIds.get(handle) ?? "", from, to });
  }
  return out.sort((a, b) => a.grampsId.localeCompare(b.grampsId, undefined, { numeric: true }));
}

export interface PlaceTitlesRebuilt {
  /** The change as the server recorded it: what Undo sends back. */
  transaction: TransactionItem[];
  /** How many titles were saved. */
  changed: number;
}

/** Saves `rebuilds` as one transaction labelled `message`. A place deleted
 * since the preview is left out; one whose title changed since is saved
 * with the built title all the same (it's what the preview offered).
 * Rejects with TransactionConflictError when a place changes between
 * reading it here and saving; nothing is written then. */
export async function rebuildPlaceTitles(rebuilds: PlaceTitleRebuild[], message: string): Promise<PlaceTitlesRebuilt> {
  const records = await loadRecords("Place", rebuilds.map((r) => r.handle));
  const items: TransactionItem[] = [];
  for (const { handle, to } of rebuilds) {
    const old = records[handle];
    if (!old || old.title === to) continue;
    items.push({ type: "update", _class: "Place", handle, old, new: { ...old, title: to } });
  }
  if (!items.length) return { transaction: [], changed: 0 };
  const transaction = await postTransaction(items, { message });
  return { transaction, changed: items.length };
}
