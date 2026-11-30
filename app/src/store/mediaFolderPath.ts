// Folders for Media objects, kept in the tree rather than on disk
// (issue #86). A Media object's folder is:
//
//   1. its "Folder" attribute, when it has one -- set by moving it in the
//      Media list's folders mode;
//   2. otherwise the folder part of its stored `path`, so a tree imported
//      from Gramps desktop with real subfolders shows them unchanged;
//   3. otherwise the top folder ("", shown as "Media") -- plain web
//      uploads, which gramps-web-api stores flat as <checksum>.<ext>.
//
// Moving a file only changes the attribute; `path` is never touched, so
// the file stays where the server put it. Pure functions only: views.ts
// imports this for the Media list's cached folder column.

/** The custom attribute type that holds a Media object's folder. */
export const FOLDER_ATTRIBUTE = "Folder";

/** "Photos\\Smith family/" -> "Photos/Smith family": `/` separators, no
 * empty or padded segments, no leading or trailing slash. "" is the top
 * folder. "." and ".." segments are dropped: a folder name is a label
 * here, not a place on disk. */
export function normalizeFolder(folder: string): string {
  return folder
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .join("/");
}

/** The folder part of a stored media path: "photos/smith/a.jpg" ->
 * "photos/smith", "a.jpg" -> "". Backslash paths (added on Windows) are
 * read the same way gramps-web-api reads them. An absolute path keeps its
 * drive or leading folders ("C:\\Scans\\a.jpg" -> "C:/Scans"), so it shows
 * up apart from the rest instead of being hidden. */
export function folderFromPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  parts.pop();
  return normalizeFolder(parts.join("/"));
}

/** The text of an attribute's type, whichever form it arrives in: a plain
 * string (the API's JSON form) or a Gramps type object ({string, value}). */
function attributeTypeName(type: unknown): string {
  if (typeof type === "string") return type;
  if (type && typeof type === "object") {
    const text = (type as { string?: unknown }).string;
    if (typeof text === "string") return text;
  }
  return "";
}

/** The Folder attribute's value in `attributeList`, normalized, or null when
 * there is none. An attribute set to "" still counts: it puts the file in
 * the top folder even when its path has folders. */
export function folderAttribute(attributeList: unknown): string | null {
  if (!Array.isArray(attributeList)) return null;
  for (const attribute of attributeList) {
    if (!attribute || typeof attribute !== "object") continue;
    const { type, value } = attribute as { type?: unknown; value?: unknown };
    if (attributeTypeName(type) === FOLDER_ATTRIBUTE) return normalizeFolder(typeof value === "string" ? value : "");
  }
  return null;
}

/** The folder a Media object shows in: see this file's header. */
export function effectiveFolder(attributeList: unknown, path: unknown): string {
  return folderAttribute(attributeList) ?? folderFromPath(typeof path === "string" ? path : "");
}

/** "Photos/Smith family" -> "Photos"; a top-level folder's parent is "". */
export function folderParent(folder: string): string {
  const i = folder.lastIndexOf("/");
  return i < 0 ? "" : folder.slice(0, i);
}

/** The last segment: "Photos/Smith family" -> "Smith family". */
export function folderName(folder: string): string {
  return folder.slice(folder.lastIndexOf("/") + 1);
}

/** Every folder above `folder`, top first, not including itself:
 * "a/b/c" -> ["", "a", "a/b"]; "" -> []. */
export function folderAncestors(folder: string): string[] {
  if (!folder) return [];
  const parts = folder.split("/");
  const out = [""];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

/** Whether `folder` is `ancestor` or somewhere inside it. */
export function isInFolder(folder: string, ancestor: string): boolean {
  return ancestor === "" || folder === ancestor || folder.startsWith(`${ancestor}/`);
}

/** `folders` plus every folder above each of them, so a file filed under
 * "a/b/c" also creates "a" and "a/b" in the tree. Sorted so a folder comes
 * right before its subfolders, case-insensitively, with "" first. */
export function withAncestorFolders(folders: Iterable<string>): string[] {
  const all = new Set<string>([""]);
  for (const folder of folders) {
    all.add(folder);
    for (const ancestor of folderAncestors(folder)) all.add(ancestor);
  }
  return [...all].sort(compareFolders);
}

/** Tree order: segment by segment, ignoring case (numbers in order, so
 * "Box 2" before "Box 10"), a folder before its subfolders. Folders that
 * differ only in case ("photos", "Photos") stay distinct and sit together. */
export function compareFolders(a: string, b: string): number {
  const as = a ? a.split("/") : [];
  const bs = b ? b.split("/") : [];
  for (let i = 0; i < Math.min(as.length, bs.length); i++) {
    const c = as[i].localeCompare(bs[i], undefined, { sensitivity: "base", numeric: true });
    if (c) return c;
  }
  return as.length - bs.length || (a < b ? -1 : a > b ? 1 : 0);
}
