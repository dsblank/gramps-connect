// Gramps trees used in place, in the desktop app only.
//
// The desktop launcher (standalone/gramps_trees.py) can link a desktop
// Gramps tree's own folder and media folder in as a tree of this app, with
// nothing copied. It adds /api/desktop/* to its server for that; any other
// server answers 404 there, which is how the app knows the feature is
// absent (fetchDesktopStatus() then resolves to null).
import { API_BASE } from "../config";
import { getToken } from "../auth/auth";
import { parseErrorMessage } from "./api";
import { apiFetch, type ApiFetchOptions } from "./apiFetch";

/** Why a Gramps tree can't be used here (gramps_trees.py's problem codes). */
export type GrampsTreeProblem =
  | "schema_older"
  | "schema_newer"
  | "not_found"
  | "not_a_tree"
  | "not_sqlite"
  | "unreadable"
  | "own_tree"
  | "already_linked";

/** Gramps' lock on a tree: who (Gramps writes "user@host") and since when. */
export interface GrampsLock {
  by: string;
  /** Local time, ISO without zone. */
  since: string;
}

export interface DesktopTreeStatus {
  /** Whether the current tree is a Gramps tree used in place. */
  linked: boolean;
  db_path?: string;
  media_path?: string;
  /** Gramps has the tree open: nothing can be changed here meanwhile. */
  open_in_gramps?: boolean;
  /** While locked: Gramps' lock (it may have been left behind). */
  lock?: GrampsLock | null;
  /** Moves whenever the tree was changed in Gramps. Cached views stamped
   * with an older value are out of date (see cacheMeta.ts). */
  changed?: string;
  /** Set when the tree can't be used now, e.g. Gramps upgraded it. */
  problem?: GrampsTreeProblem | null;
}

export interface MediaReport {
  total: number;
  shown: number;
  absolute: number;
  outside: number;
  missing: number;
  examples: { absolute: string[]; outside: string[]; missing: string[] };
}

export interface GrampsTreeInfo {
  path: string;
  name: string;
  people: number | null;
  schema: number | null;
  media_path: string;
  open_in_gramps: boolean;
  lock: GrampsLock | null;
  problem: GrampsTreeProblem | null;
  /** Plain-words reason, when `problem` is set. */
  message?: string;
  /** This app's tree id, if the tree is already in use here. */
  linked_as?: string | null;
  /** From a check: the media folder that would be used, and what it holds. */
  chosen_media_path?: string;
  media_problem?: "media_not_found";
  media?: MediaReport;
}

export interface GrampsTreeListing {
  schema: number;
  /** Whether "Choose…" can show a folder dialog (pickFolder()): only on the
   * computer the desktop app runs on, and where it has a dialog to show. */
  can_pick_folder: boolean;
  /** Whether trees can be deleted (deleteOwnTree()): only on the computer
   * the desktop app runs on, whose Trash they go to. */
  can_delete_trees: boolean;
  /** Windows, where the Trash is called the Recycle Bin. */
  recycle_bin: boolean;
  folders: string[];
  trees: GrampsTreeInfo[];
  linked: Record<string, { db_path: string; media_path: string }>;
}

/** A request to the desktop app's own endpoints. */
export async function desktopFetch(path: string, init: RequestInit = {}, options?: ApiFetchOptions): Promise<Response> {
  const token = await getToken();
  return apiFetch(
    `${API_BASE}/api/desktop${path}`,
    {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    },
    options,
  );
}

/** Whether this server is the desktop app. Asked before anyone has signed
 * in (no token), so the first-account form can leave out the email
 * address; any server but the desktop app answers 404. */
export async function isDesktopServer(): Promise<boolean> {
  try {
    const res = await apiFetch(`${API_BASE}/api/desktop/hello`);
    return res.ok;
  } catch {
    return false;
  }
}

/** The current tree's in-place status, or null on a server without the
 * feature (anything but the desktop app). */
export async function fetchDesktopStatus(): Promise<DesktopTreeStatus | null> {
  const res = await desktopFetch("/status");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return res.json();
}

/** The trees found in desktop Gramps' folders, and those already in use. */
export async function fetchGrampsTrees(): Promise<GrampsTreeListing | null> {
  const res = await desktopFetch("/gramps-trees");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return res.json();
}

/** What using this tree would do, without doing it. */
export async function checkGrampsTree(dbPath: string, mediaPath: string): Promise<GrampsTreeInfo> {
  const res = await desktopFetch("/gramps-trees/check", {
    method: "POST",
    body: JSON.stringify({ db_path: dbPath, media_path: mediaPath || null }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return res.json();
}

/** Start using a Gramps tree in place. Resolves to the new tree's id. */
export async function linkGrampsTree(dbPath: string, mediaPath: string): Promise<string> {
  // The long lane: linking also builds the tree's search index.
  const res = await desktopFetch(
    "/gramps-trees",
    {
      method: "POST",
      body: JSON.stringify({ db_path: dbPath, media_path: mediaPath || null }),
    },
    { lane: "long" },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()).tree_id;
}

/** Stop using a Gramps tree here. Its files are left exactly as they are. */
export async function unlinkGrampsTree(treeId: string): Promise<void> {
  const res = await desktopFetch(`/gramps-trees/${encodeURIComponent(treeId)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

/** What deleting a tree would remove (standalone/tree_trash.py). */
export interface OwnTreeInfo {
  /** null when the tree's database can't be read. */
  people: number | null;
  media: number | null;
  /** Bytes, database and media together. */
  size: number;
  /** Its media folder is a link to a folder elsewhere, which stays. */
  media_elsewhere: boolean;
  /** Accounts that belong to the tree. */
  accounts: number;
  /** Why it can't go to the Trash, if so, with the reason in English. */
  problem: string | null;
  message?: string;
}

export async function describeOwnTree(treeId: string): Promise<OwnTreeInfo> {
  const res = await desktopFetch(`/own-trees/${encodeURIComponent(treeId)}`);
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return res.json();
}

/** Move one of this app's own trees, with its media, to the computer's
 * Trash. Restoring it from there and restarting the app brings it back. */
export async function deleteOwnTree(treeId: string): Promise<void> {
  const res = await desktopFetch(`/own-trees/${encodeURIComponent(treeId)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

/** Show the computer's own folder dialog (the browser can't give a page a
 * folder's path) and resolve to the chosen folder, or null if cancelled. */
export async function pickFolder(kind: "tree" | "media", start: string): Promise<string | null> {
  const res = await desktopFetch("/pick-folder", { method: "POST", body: JSON.stringify({ kind, start }) });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()).path ?? null;
}

/** Remove Gramps' lock from a tree (a tree used here, or a folder), as
 * Gramps' own "break lock" does. Resolves to whether there was one. */
export async function unlockGrampsTree(target: { treeId: string } | { dbPath: string }): Promise<boolean> {
  const body = "treeId" in target ? { tree_id: target.treeId } : { db_path: target.dbPath };
  const res = await desktopFetch("/gramps-trees/unlock", { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()).unlocked;
}
