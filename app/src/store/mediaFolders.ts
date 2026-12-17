// Moving Media objects between folders (issue #86; folders themselves are
// described in mediaFolderPath.ts). A move sets each record's "Folder"
// attribute, or removes it when the new folder is the one its stored path
// already implies, so moving a file back where it came from leaves the
// record as it was. Files on disk are never touched.
//
// Every move is ONE transaction through POST /api/transactions/, however
// many files: one entry in History, and one Undo takes all of it back.
// Each record's `old` is the record as read just before, so the server
// refuses the whole move if someone changed one of them meanwhile
// (TransactionConflictError) instead of overwriting their edit.
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { blank, grampsType, loadRecords, type GrampsRecord } from "./board/records";
import { validateRecords } from "./board/validate";
import { effectiveFolder, FOLDER_ATTRIBUTE, folderAttribute, folderFromPath, normalizeFolder } from "./mediaFolderPath";
import { postTransaction, type TransactionItem } from "./transactionsApi";

import { t } from "../i18n/i18n";
/** A move as the server recorded it: what Undo sends back. */
export interface FolderMove {
  message: string;
  transaction: TransactionItem[];
  /** How many records actually changed (files already there are skipped). */
  moved: number;
}

function isFolderAttribute(attribute: unknown): boolean {
  return folderAttribute([attribute]) !== null;
}

/** `record` with its folder set to `folder`: null when it's already there. */
export function withFolder(record: GrampsRecord, folder: string): GrampsRecord | null {
  const target = normalizeFolder(folder);
  const attributes = Array.isArray(record.attribute_list) ? (record.attribute_list as unknown[]) : [];
  if (effectiveFolder(attributes, record.path) === target && attributes.filter(isFolderAttribute).length <= 1) return null;
  const others = attributes.filter((a) => !isFolderAttribute(a));
  const pathFolder = folderFromPath(typeof record.path === "string" ? record.path : "");
  const attribute_list = target === pathFolder
    ? others
    : [...others, blank("Attribute", { type: grampsType("AttributeType", "CUSTOM", FOLDER_ATTRIBUTE), value: target })];
  return { ...record, attribute_list };
}

/** Moves the Media objects `handles` into `folder` as one transaction
 * labelled `message`. Resolves to null when every one is already there.
 * Rejects with TransactionConflictError if one was changed meanwhile;
 * nothing is written then. */
export function moveMediaToFolder(handles: string[], folder: string, message: string): Promise<FolderMove | null> {
  return moveMediaToFolders(new Map(handles.map((h) => [h, folder])), message);
}

/** moveMediaToFolder() with a folder per file (handle -> folder): what
 * renaming or removing a folder needs, since each file inside keeps its
 * place below it. Still one transaction. */
export async function moveMediaToFolders(targets: Map<string, string>, message: string): Promise<FolderMove | null> {
  if (!canChangeData()) throw new Error(t("Moving files needs Editor rights or above."));
  const records = await loadRecords("Media", [...targets.keys()]);
  const updates: { old: GrampsRecord; new: GrampsRecord }[] = [];
  for (const [handle, folder] of targets) {
    const old = records[handle];
    if (!old) continue; // deleted meanwhile: nothing to move
    const next = withFolder(old, folder);
    if (next) updates.push({ old, new: next });
  }
  if (!updates.length) return null;
  validateRecords(updates.map((u) => u.new));
  const items: TransactionItem[] = updates.map((u) => ({ type: "update", _class: "Media", handle: u.old.handle, old: u.old, new: u.new }));
  const transaction = await postTransaction(items, { message });
  return { message, transaction, moved: updates.length };
}

/** Where each file inside `from` goes when `from` becomes `to` -- renaming
 * a folder (`to` is its new path) or removing it (`to` is its parent, so
 * what was inside moves up a level). Files below it keep their place under
 * it: "Photos/Old/1950" becomes "Photos/New/1950". Files elsewhere, and
 * the top folder itself, are left out. */
export function folderChangeTargets(files: { handle: string; folder: string }[], from: string, to: string): Map<string, string> {
  const targets = new Map<string, string>();
  if (!from) return targets;
  for (const file of files) {
    if (file.folder !== from && !file.folder.startsWith(`${from}/`)) continue;
    targets.set(file.handle, normalizeFolder(`${to}/${file.folder.slice(from.length)}`));
  }
  return targets;
}

/** Takes a whole move back as one transaction ("Undo: <message>"). Rejects
 * with TransactionConflictError if a moved record was changed again since. */
export async function undoFolderMove(move: FolderMove): Promise<void> {
  await postTransaction(move.transaction, { undo: true, message: `Undo: ${move.message}` });
}
