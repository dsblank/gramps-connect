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
export async function moveMediaToFolder(handles: string[], folder: string, message: string): Promise<FolderMove | null> {
  if (!canChangeData()) throw new Error("Moving files needs Editor rights or above.");
  const records = await loadRecords("Media", handles);
  const updates: { old: GrampsRecord; new: GrampsRecord }[] = [];
  for (const handle of new Set(handles)) {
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

/** Takes a whole move back as one transaction ("Undo: <message>"). Rejects
 * with TransactionConflictError if a moved record was changed again since. */
export async function undoFolderMove(move: FolderMove): Promise<void> {
  await postTransaction(move.transaction, { undo: true, message: `Undo: ${move.message}` });
}
