// The Media list's two modes: folders (a folder tree beside the open
// folder's files, MediaFolders.tsx), the default, or the usual table.
// Remembered per browser, like column widths. The folders mode also remembers, per tree,
// which folder was open and which folders were expanded.
import { useSyncExternalStore } from "react";
import { getTreeId } from "../auth/auth";
import { STORAGE_KEYS } from "./storageKeys";

export type MediaListMode = "list" | "folders";

const listeners = new Set<() => void>();

function readMode(): MediaListMode {
  try {
    return localStorage.getItem(STORAGE_KEYS.mediaListMode) === "list" ? "list" : "folders";
  } catch {
    return "folders";
  }
}

let mode: MediaListMode = readMode();

export function getMediaListMode(): MediaListMode {
  return mode;
}

export function setMediaListMode(next: MediaListMode): void {
  if (next === mode) return;
  mode = next;
  try {
    if (next === "folders") localStorage.removeItem(STORAGE_KEYS.mediaListMode);
    else localStorage.setItem(STORAGE_KEYS.mediaListMode, next);
  } catch {
    // Not remembered (private window, storage full): still switches.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMediaListMode(): MediaListMode {
  return useSyncExternalStore(subscribe, getMediaListMode);
}

/** The folders mode's remembered state for one tree. */
export interface MediaFolderState {
  /** The open folder ("" is the top, "Media"). */
  open: string;
  /** Expanded folders in the tree. */
  expanded: string[];
}

type AllFolderStates = Record<string, MediaFolderState>;

function readAll(): AllFolderStates {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.mediaFolderState) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as AllFolderStates) : {};
  } catch {
    return {};
  }
}

export function getMediaFolderState(): MediaFolderState {
  const saved = readAll()[getTreeId() ?? ""];
  return {
    open: typeof saved?.open === "string" ? saved.open : "",
    expanded: Array.isArray(saved?.expanded) ? saved.expanded.filter((f): f is string => typeof f === "string") : [""],
  };
}

export function setMediaFolderState(state: MediaFolderState): void {
  try {
    const all = readAll();
    all[getTreeId() ?? ""] = state;
    localStorage.setItem(STORAGE_KEYS.mediaFolderState, JSON.stringify(all));
  } catch {
    // Not remembered: the next visit starts at the top.
  }
}

/** The folder new uploads go into: the folders mode's open folder while
 * it's showing (MediaFolders.tsx sets it, and clears it when it closes),
 * else null -- the top. Read by addMedia.ts, so the Media pane's Add media,
 * Add > Media... and files dropped on the window all land in the folder
 * being looked at. */
let uploadFolder: string | null = null;

export function setMediaUploadFolder(folder: string | null): void {
  uploadFolder = folder;
}

export function getMediaUploadFolder(): string | null {
  return uploadFolder;
}

/** The folder the right-hand pane shows details of (MediaFolderInfo.tsx)
 * instead of the selected file: set when a folder is opened in the folders
 * view, cleared when a file is selected or the view closes. */
let folderFocus: string | null = null;
const focusListeners = new Set<() => void>();

export function setMediaFolderFocus(folder: string | null): void {
  if (folder === folderFocus) return;
  folderFocus = folder;
  for (const listener of focusListeners) listener();
}

function subscribeFocus(listener: () => void): () => void {
  focusListeners.add(listener);
  return () => focusListeners.delete(listener);
}

export function useMediaFolderFocus(): string | null {
  return useSyncExternalStore(subscribeFocus, () => folderFocus);
}

/** Asks the folders view to open a folder -- after the folder pane renames
 * or removes the folder that was open, so the view follows its files. */
const openListeners = new Set<(folder: string) => void>();

export function requestOpenMediaFolder(folder: string): void {
  for (const listener of openListeners) listener(folder);
}

export function subscribeOpenMediaFolder(listener: (folder: string) => void): () => void {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
}
