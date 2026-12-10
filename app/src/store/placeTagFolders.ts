// Tag folders in the Places hierarchy (PLACE_TAG_FOLDERS_PLAN.md): a tag
// named "Places: Oceans" shows as a folder "Oceans" at the top of the
// hierarchy, holding every place with that tag. For grouping places that
// aren't real geography (the oceans, places that no longer exist, a
// one-name study's places) without a stand-in place or a made-up date.
// A tag never enters a title, and a tag folder holds at every date.
//
// Folders are added to the hierarchy's nodes only: titles, the Places in
// time chart and moves' loop checks read the real places.
import type { PlaceNode } from "./placeTree";

/** What a tag's name starts with to be a folder in the Places hierarchy. */
export const PLACE_FOLDER_TAG_PREFIX = "Places: ";

const FOLDER_PREFIX = "~tag:";

export interface TagInfo {
  handle: string;
  name: string;
}

/** The folder name for a tag, or null when the tag isn't a folder tag. */
export function folderTagName(tagName: string): string | null {
  if (!tagName.startsWith(PLACE_FOLDER_TAG_PREFIX)) return null;
  const name = tagName.slice(PLACE_FOLDER_TAG_PREFIX.length).trim();
  return name || null;
}

/** The hierarchy handle of a tag's folder. Never a Gramps handle. */
export function tagFolderHandle(tagHandle: string): string {
  return FOLDER_PREFIX + tagHandle;
}

/** The tag a folder handle stands for, or null for a real place. */
export function tagOfFolder(handle: string | null | undefined): string | null {
  return handle && handle.startsWith(FOLDER_PREFIX) ? handle.slice(FOLDER_PREFIX.length) : null;
}

/** `nodes` plus a folder for each folder tag (even an empty one, so places
 * can be dragged into it), each tagged place linked to its folders. */
export function withTagFolders(nodes: PlaceNode[], tags: TagInfo[]): PlaceNode[] {
  const folders = new Map<string, PlaceNode>();
  for (const tag of tags) {
    const name = folderTagName(tag.name);
    if (!name) continue;
    const handle = tagFolderHandle(tag.handle);
    folders.set(tag.handle, { index: -1, handle, label: name, type: null, coords: null, parents: [] });
  }
  if (!folders.size) return nodes;
  const out = nodes.map((node) => {
    const own = (node.tags ?? []).filter((h) => folders.has(h));
    if (!own.length) return node;
    return { ...node, parents: [...node.parents, ...own.map((h) => ({ ref: tagFolderHandle(h), folder: true }))] };
  });
  return [...out, ...folders.values()];
}
