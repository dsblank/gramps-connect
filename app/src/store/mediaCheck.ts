// Tools > Check Media Files... (MediaCheckDialog.tsx, issue #86): the
// checks Gramps' Media Verify tool makes, and the fixes that don't need
// the server to change anything on disk.
//
// - Missing files: the server's own check (GET /api/media/?filemissing=true,
//   mediaImportApi.ts's listMissingMedia), so it's only run when asked --
//   it looks for every file.
// - Full computer locations ("C:\Users\...", "/home/..."): read from the
//   records' paths. The server can't reach a file outside its media
//   folder, so these show as missing too.
// - The same file added twice: records with the same checksum.
//
// Changing the start of many records' locations ("this folder moved") is
// ONE transaction (POST /api/transactions/), so one Undo puts it all back.
// It changes `path`, which is where the server looks for the file, so
// unlike a folder move it's what makes a missing file found again.
import { getToken } from "../auth/auth";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { API_BASE } from "../config";
import { fetchPage, parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { loadRecords, type GrampsRecord } from "./board/records";
import { validateRecords } from "./board/validate";
import { postTransaction, type TransactionItem } from "./transactionsApi";
import { MEDIA_VIEW, type ColumnConfig } from "./views";

import { t } from "../i18n/i18n";
export interface MediaCheckRow {
  handle: string;
  grampsId: string;
  desc: string;
  path: string;
  checksum: string;
}

const CHECK_COLUMNS: ColumnConfig[] = [
  { key: "gramps_id", label: "", select: "gramps_id", sqlType: "TEXT" },
  { key: "desc", label: "", select: "desc", sqlType: "TEXT" },
  { key: "path", label: "", select: "path", sqlType: "TEXT" },
  { key: "checksum", label: "", select: "checksum", sqlType: "TEXT" },
];
const PAGE = 1000;

/** Every Media record's ID, title, path and checksum, a page at a time. */
export async function fetchMediaForCheck(): Promise<MediaCheckRow[]> {
  const token = await getToken();
  const rows: MediaCheckRow[] = [];
  let after: string | null = null;
  do {
    const { page } = await fetchPage(MEDIA_VIEW, token, after, false, null, [{ column: "handle", direction: "asc" }], PAGE, CHECK_COLUMNS);
    for (const item of page.items as Record<string, unknown>[]) {
      rows.push({
        handle: String(item.handle),
        grampsId: String(item.gramps_id ?? ""),
        desc: String(item.desc ?? ""),
        path: String(item.path ?? ""),
        checksum: String(item.checksum ?? ""),
      });
    }
    after = page.next_after;
  } while (after);
  return rows;
}

/** Whether `path` names a place on someone's computer rather than a file
 * in the tree's media folder: a drive ("C:\", "C:/"), a network share
 * ("\\server"), or a path from the root ("/home/..."). */
export function isFullPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || /^[\\/]/.test(path);
}

/** The longest folder all `paths` start with, separator included ("" when
 * they share none) -- the suggested "Locations starting with". */
export function commonFolderPrefix(paths: string[]): string {
  if (!paths.length) return "";
  let prefix = paths[0];
  for (const path of paths.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < path.length && prefix[i] === path[i]) i++;
    prefix = prefix.slice(0, i);
  }
  const cut = Math.max(prefix.lastIndexOf("/"), prefix.lastIndexOf("\\"));
  return cut < 0 ? "" : prefix.slice(0, cut + 1);
}

/** Groups of two or more records holding the same file (same checksum). */
export function duplicateGroups(rows: MediaCheckRow[]): MediaCheckRow[][] {
  const byChecksum = new Map<string, MediaCheckRow[]>();
  for (const row of rows) {
    if (!row.checksum) continue;
    const group = byChecksum.get(row.checksum);
    if (group) group.push(row);
    else byChecksum.set(row.checksum, [row]);
  }
  return [...byChecksum.values()].filter((g) => g.length > 1);
}

/** The records whose path starts with `from`, and their path with that
 * start replaced by `to`. Matching is exact text, except that "/" and "\"
 * count as the same, since Gramps keeps a path as typed on the computer
 * that added it. An empty `from` matches nothing. */
export function planPathChange(rows: MediaCheckRow[], from: string, to: string): { handle: string; from: string; to: string }[] {
  if (!from) return [];
  const norm = (s: string) => s.replace(/\\/g, "/");
  const start = norm(from);
  return rows
    .filter((row) => norm(row.path).startsWith(start))
    .map((row) => ({ handle: row.handle, from: row.path, to: to + row.path.slice(from.length) }))
    .filter((change) => change.to !== change.from);
}

/** A location change as the server recorded it: what Undo sends back. */
export interface PathChange {
  message: string;
  transaction: TransactionItem[];
  changed: number;
}

/** Changes the start of matching records' paths as one transaction. The
 * records are read fresh (their `old`), so the server refuses the lot if
 * one was changed meanwhile (TransactionConflictError). */
export async function changePaths(rows: MediaCheckRow[], from: string, to: string): Promise<PathChange | null> {
  if (!canChangeData()) throw new Error(t("Changing locations needs Editor rights or above."));
  const plan = planPathChange(rows, from, to);
  if (!plan.length) return null;
  const records = await loadRecords("Media", plan.map((p) => p.handle));
  const updates: { old: GrampsRecord; new: GrampsRecord }[] = [];
  for (const { handle } of plan) {
    const old = records[handle];
    if (!old || typeof old.path !== "string") continue;
    const [next] = planPathChange([{ handle, grampsId: "", desc: "", path: old.path, checksum: "" }], from, to);
    if (next) updates.push({ old, new: { ...old, path: next.to } });
  }
  if (!updates.length) return null;
  validateRecords(updates.map((u) => u.new));
  const message = `Change the location of ${updates.length} media from ${from} to ${to || "(the media folder)"}`;
  const items: TransactionItem[] = updates.map((u) => ({ type: "update", _class: "Media", handle: u.old.handle, old: u.old, new: u.new }));
  const transaction = await postTransaction(items, { message });
  return { message, transaction, changed: updates.length };
}

export async function undoPathChange(change: PathChange): Promise<void> {
  await postTransaction(change.transaction, { undo: true, message: `Undo: ${change.message}` });
}

/** The server said the uploaded file isn't the one the record expects. */
export class WrongFileError extends Error {
  constructor() {
    super(t("That isn't the same file as the one this record expects."));
    this.name = "WrongFileError";
  }
}

/** Puts a missing file back: PUT /api/media/<handle>/file?uploadmissing=1,
 * which the server accepts only for the very same file (same checksum),
 * stored where the record expects it. The record is then saved again
 * (markMediaChanged()), so the next check sees the file. */
export async function uploadMissingFile(handle: string, file: File): Promise<void> {
  const res = await apiFetch(
    `${API_BASE}/api/media/${encodeURIComponent(handle)}/file?uploadmissing=1`,
    {
      method: "PUT",
      headers: { "Content-Type": file.type || "application/octet-stream", Authorization: `Bearer ${await getToken()}` },
      body: file,
    },
    { lane: "long" },
  );
  if (res.status === 409) {
    // Two different 409s (file.py's put): the wrong file, or the file is
    // already there -- someone put it back meanwhile, which is fine.
    const message = await parseErrorMessage(res);
    if (/wrong checksum/i.test(message)) throw new WrongFileError();
  } else if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  try {
    await markMediaChanged(handle);
  } catch (err) {
    // The file is back either way; only the list of missing files may lag.
    console.error("couldn't save the media record again after restoring its file", err);
  }
}

/** Saves a Media record again as it is, so only its "last changed" time
 * moves. The server keeps its replies, the list of missing files among
 * them, until the tree changes, and putting a file back changes only the
 * disk: without this the file goes on being listed as missing. It also
 * tells other open browsers to look at the record again. A restore from a
 * ZIP doesn't need it: that import marks the tree as changed itself. */
async function markMediaChanged(handle: string): Promise<void> {
  if (!canChangeData()) return;
  const record = (await loadRecords("Media", [handle]))[handle];
  if (!record) return;
  const message = `Put back the missing file of ${record.desc || record.gramps_id}`;
  await postTransaction([{ type: "update", _class: "Media", handle, old: record, new: record }], { message });
}

/** Whether the server has no file for this Media record: HEAD on its file
 * (404 when it isn't there, 403 when its location is outside the media
 * folder, as a full computer location is). Anything else -- including a
 * request that fails outright -- counts as "not missing", so a network
 * blip never claims a file is lost. */
export async function isMediaFileMissing(handle: string): Promise<boolean> {
  try {
    const res = await apiFetch(`${API_BASE}/api/media/${encodeURIComponent(handle)}/file`, {
      method: "HEAD",
      headers: { Authorization: `Bearer ${await getToken()}` },
    });
    return res.status === 404 || res.status === 403 || res.status === 410;
  } catch {
    return false;
  }
}
