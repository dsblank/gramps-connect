// Folder moves (and undos) the Media list's cache hasn't caught up with
// yet: handle -> folder. The cache only changes on the next live-sync
// poll, a few seconds after a move; until then the folders view
// (MediaFolders.tsx) shows files where they were moved to by reading this.
// Shared, so a move made from the Media pane shows in the folders view at
// once too. An entry is dropped once the cache agrees (settlePending()).
import { useSyncExternalStore } from "react";

let pending: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

function emit(next: Map<string, string>): void {
  pending = next;
  for (const listener of listeners) listener();
}

export function setPendingFolders(handles: string[], folder: string | ((handle: string) => string)): void {
  const next = new Map(pending);
  for (const handle of handles) next.set(handle, typeof folder === "string" ? folder : folder(handle));
  emit(next);
}

export function clearPendingFolders(handles: string[]): void {
  if (!handles.some((h) => pending.has(h))) return;
  const next = new Map(pending);
  for (const handle of handles) next.delete(handle);
  emit(next);
}

/** Drops the entries `cached` (handle -> folder in the cache) now agrees with. */
export function settlePendingFolders(cached: Map<string, string>): void {
  const settled = [...pending].filter(([handle, folder]) => cached.get(handle) === folder).map(([handle]) => handle);
  if (settled.length) clearPendingFolders(settled);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePendingFolders(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribe, () => pending);
}
