// The Media list's files with the folder each one shows in -- shared by the
// folders view's grid (MediaFolders.tsx) and the folder's details in the
// right-hand pane (MediaFolderInfo.tsx), so both count the same files.
// Read from the list's own cache: whatever the list's search or filters
// show. A System record (MoveToFolder.tsx's systemPlace) is in its System
// folder; a move not yet in the cache is shown where it was moved to
// (mediaFolderPending.ts).
import { useEffect, useMemo } from "react";
import { useViewStore } from "../hooks/useViewStore";
import { settlePendingFolders, usePendingFolders } from "../store/mediaFolderPending";
import { getViewStore } from "../store/registry";
import { systemPlace, type SystemKind } from "./MoveToFolder";

export interface FolderFile {
  /** Local row index in the list's cache: what selection is keyed by. */
  index: number;
  handle: string;
  desc: string;
  path: string;
  mime: string;
  folder: string;
  /** Set for a record the app keeps as Media (a Gramplet, a Saved Filter,
   * ...): it lives in its System folder and can't be moved. */
  system: SystemKind | null;
}

export function useMediaFolderFiles(viewKey = "media"): FolderFile[] {
  const snapshot = useViewStore(viewKey);
  const store = getViewStore(viewKey);
  const rows = useMemo((): FolderFile[] => {
    return store.readColumns(["handle", "desc", "path", "mime", "folder", "category", "is_output"]).map((r, index) => {
      const system = systemPlace(r[5], r[6]);
      return {
        index,
        handle: String(r[0]),
        desc: typeof r[1] === "string" ? r[1] : "",
        path: typeof r[2] === "string" ? r[2] : "",
        mime: typeof r[3] === "string" ? r[3] : "",
        folder: system ? system.folder : typeof r[4] === "string" ? r[4] : "",
        system: system?.kind ?? null,
      };
    });
    // revision covers live-sync patches that leave the counts unchanged.
  }, [store, snapshot.revision, snapshot.loadedCount]);

  const pending = usePendingFolders();
  // Drop each pending move once the cache shows it.
  useEffect(() => {
    if (pending.size) settlePendingFolders(new Map(rows.map((row) => [row.handle, row.folder])));
  }, [rows, pending]);

  return useMemo(
    () => (pending.size ? rows.map((row) => (pending.has(row.handle) && !row.system ? { ...row, folder: pending.get(row.handle)! } : row)) : rows),
    [rows, pending],
  );
}
