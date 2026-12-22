// Adding a file to a Gramps tree used in place (issue #280): stored the way
// Gramps itself would have it, under its own name in the matching folder of
// the tree's media folder ("newspapers/some_paper/cutting.jpg"), so that
// Gramps, a file manager and this app all agree on where it is.
//
// An ordinary upload (jobsApi.ts's uploadMedia) lets the server name the
// file, as <checksum>.<ext> at the top of the media folder. That suits
// trees only this app uses, and stays as it is for them.
//
// The server has no "store it here" upload, but it does have one for
// putting a missing file back: PUT .../file?uploadmissing=1 writes the file
// at the record's own `path`, making folders as needed, never outside the
// media folder and never over a file that's already there. So the record is
// made first, with the path we want, and then its "missing" file is sent.
import { md5 } from "@noble/hashes/legacy.js";
import { getTreeId } from "../auth/auth";
import { API_BASE } from "../config";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { fetchDesktopStatus } from "./desktopTrees";
import { mapFileMimeForName } from "./mapFileMime";
import { FILE_NAME_ATTRIBUTE } from "./jobsApi";
import { FOLDER_ATTRIBUTE, folderFromPath, normalizeFolder } from "./mediaFolderPath";
import { createHandle, createObjects, deleteObject, fetchPlainObject, updateObject } from "./objectsApi";
import { MEDIA_VIEW } from "./views";

/** Names tried ("a.jpg", "a (2).jpg", ...) before giving up on a folder
 * full of different files with the same name. */
const MAX_NAMES = 50;

// Whether the signed-in tree is a Gramps tree used in place. A tree's
// answer never changes while it exists, so it's asked once per tree.
let known: { treeId: string | null; linked: boolean } | null = null;

async function isGrampsTree(): Promise<boolean> {
  const treeId = getTreeId();
  if (known && known.treeId === treeId) return known.linked;
  try {
    const linked = (await fetchDesktopStatus())?.linked ?? false;
    known = { treeId, linked };
    return linked;
  } catch {
    return false; // asked again next time
  }
}

/** For tests. */
export function forgetGrampsTree(): void {
  known = null;
}

/** One file or folder name made safe on every system Gramps runs on, since
 * a media folder may be shared or moved between them: no characters
 * Windows refuses, no trailing dot or space, none of its device names. */
export function safeName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f<>:"/\\|?*]/g, "_")
    .replace(/[. ]+$/, "")
    .trim();
  if (!cleaned) return "_";
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Where `name` goes in the media folder: "Photos/Smith" + "a.jpg" ->
 * "Photos/Smith/a.jpg". From the second `attempt` on, "a (2).jpg", ... */
export function mediaPathFor(folder: string, name: string, attempt = 1): string {
  const safe = safeName(name);
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : "";
  const file = attempt > 1 ? `${stem} (${attempt})${ext}` : safe;
  return [...normalizeFolder(folder).split("/").filter(Boolean).map(safeName), file].join("/");
}

function checksumOf(bytes: ArrayBuffer): string {
  return Array.from(md5(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The record's attributes: the file's own name, as every upload gets, and
 * its folder only when the path alone would show it in a different one (a
 * folder name that had to be changed to be allowed on disk). */
function attributesFor(file: File, folder: string, path: string): Record<string, unknown>[] {
  const attributes = [{ _class: "Attribute", type: FILE_NAME_ATTRIBUTE, value: file.name }];
  const wanted = normalizeFolder(folder);
  if (folderFromPath(path) !== wanted) attributes.push({ _class: "Attribute", type: FOLDER_ATTRIBUTE, value: wanted });
  return attributes;
}

/** Sends the record's file. "taken": there's a file at its path already.
 * "refused": the path leads outside the media folder (a link on disk). */
async function sendFile(token: string, handle: string, file: File, mime: string): Promise<"stored" | "taken" | "refused"> {
  const res = await apiFetch(
    `${API_BASE}/api/media/${encodeURIComponent(handle)}/file?uploadmissing=1`,
    { method: "PUT", headers: { "Content-Type": mime, Authorization: `Bearer ${token}` }, body: file },
    { lane: "long" },
  );
  if (res.ok) return "stored";
  if (res.status === 403) return "refused";
  const message = await parseErrorMessage(res);
  // The other 409 is "wrong checksum": the file changed while being added.
  if (res.status === 409 && !/wrong checksum/i.test(message)) return "taken";
  throw new Error(message);
}

/** Checksum of the file now at the record's path. Not from the browser's
 * cache: the server's ETag is the record's checksum, not the file's. */
async function storedChecksum(token: string, handle: string): Promise<string> {
  const res = await apiFetch(`${API_BASE}/api/media/${encodeURIComponent(handle)}/file`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return checksumOf(await res.arrayBuffer());
}

/** Adds `file` as a new Media object in `folder`, stored under its own
 * name, and resolves to its handle. Resolves to null, with nothing added,
 * when an ordinary upload should be used instead: the tree isn't a Gramps
 * tree used in place, or this user may add but not edit.
 *
 * A file already there under that name is never replaced. If it's the very
 * same file (put in its folder first, then added here), the record simply
 * points at it; otherwise the new one becomes "name (2).jpg". */
export async function uploadIntoGrampsTree(token: string, file: File, folder: string): Promise<string | null> {
  if (!canChangeData() || !(await isGrampsTree())) return null;

  const mime = mapFileMimeForName(file.name) ?? (file.type || "application/octet-stream");
  const checksum = checksumOf(await file.arrayBuffer());
  const handle = createHandle();
  let path = mediaPathFor(folder, file.name);
  await createObjects(token, [{
    _class: "Media", handle, path, mime, checksum, desc: file.name,
    attribute_list: attributesFor(file, folder, path),
  }]);
  try {
    for (let attempt = 2; ; attempt++) {
      const result = await sendFile(token, handle, file, mime);
      if (result === "stored") return handle;
      if (result === "refused") break;
      if ((await storedChecksum(token, handle)) === checksum) return handle;
      if (attempt > MAX_NAMES) break;
      path = mediaPathFor(folder, file.name, attempt);
      const record = await fetchPlainObject(token, MEDIA_VIEW, handle);
      await updateObject(token, MEDIA_VIEW, handle, { ...record, path });
    }
  } catch (err) {
    // Don't leave a record without its file; the first error is the one to show.
    await deleteObject(token, MEDIA_VIEW, handle).catch(() => {});
    throw err;
  }
  await deleteObject(token, MEDIA_VIEW, handle);
  return null;
}
