// Generic attach/detach for any object's own ref-list field (note_list,
// citation_list, tag_list -- plain handle arrays -- or media_list, whose
// entries wrap the handle in a MediaRef) -- the write side of RelatedPanel's
// Notes/Citations/Tags/Media sections. Same GET-then-PUT-full-object shape
// as jobsApi.ts's tagAndDescribeMedia and notesApi.ts's own toggleMessageDone,
// generalized across list fields via objectsApi.ts's fetchPlainObject/
// updateObject instead of each caller inlining its own fetch calls.
import { fetchPlainObject, updateObject } from "./objectsApi";
import type { ViewConfig } from "./views";

import { t } from "../i18n/i18n";
// The extra index signature (rather than plain `{_class: string; ref:
// string}`) lets a caller pass a ref struct with its own metadata fields
// too -- e.g. a ChildRef's frel/mrel, an EventRef's role, or a MediaRef's
// call_number -- without a cast (attach itself never needs to read them,
// just pass them through verbatim). Every metadata-carrying ref type now
// attaches through its own edit dialog's nested-draft mechanism instead of
// this live-attach path (RefPickerField.tsx's RefListField/EventsField/
// AssociationsField), so no current caller actually exercises this beyond
// a plain handle or a bare MediaRef -- kept general rather than narrowed,
// since AttachControl.tsx (still alive for media/generated) could still
// need it for a future metadata-carrying type.
export type RefListEntry = string | ({ _class: string; ref: string } & Record<string, unknown>);

function entryHandle(entry: RefListEntry): string {
  return typeof entry === "string" ? entry : entry.ref;
}

/** Appends `entry` to `objectHandle`'s `listField` (e.g. "citation_list").
 * `entry` is a bare handle for note_list/citation_list/tag_list, or a
 * `{_class: "MediaRef", ref: <handle>}` struct for media_list. */
export async function attachRefListEntry(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  entry: RefListEntry
): Promise<void> {
  await appendListItem(token, view, objectHandle, listField, entry);
}

/** Appends `item` to any list field of `objectHandle`, including one whose
 * items aren't references (attribute_list). One PUT, so one transaction. */
export async function appendListItem(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  item: RefListEntry | Record<string, unknown>
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  obj[listField] = [...((obj[listField] as unknown[] | undefined) ?? []), item];
  await updateObject(token, view, objectHandle, obj);
}

/** Removes one item equal to `item` from any list field of `objectHandle`,
 * for items with no handle to find them by (attribute_list). `item` is as
 * the server sent it, which writes keys in a fixed order, so equal items
 * have equal JSON. Refused if there's none: the list has changed since it
 * was shown, and going by position could remove a different one. */
export async function removeListItem(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  item: unknown
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  const list = (obj[listField] as unknown[] | undefined) ?? [];
  const wanted = JSON.stringify(item);
  const index = list.findIndex((entry) => JSON.stringify(entry) === wanted);
  if (index < 0) throw new Error(t("This list was changed by someone else. Reload it and try again."));
  obj[listField] = list.filter((_, i) => i !== index);
  await updateObject(token, view, objectHandle, obj);
}

/** attachRefListEntry for several entries at once -- one PUT, so one
 * transaction, e.g. every file of a multi-file upload. */
export async function attachRefListEntries(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  entries: RefListEntry[]
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  const list = ((obj[listField] as RefListEntry[] | undefined) ?? []) as RefListEntry[];
  obj[listField] = [...list, ...entries];
  await updateObject(token, view, objectHandle, obj);
}

/** Removes whichever entry of `objectHandle`'s `listField` points at
 * `targetHandle` (comparing bare handles or a wrapped ref's `.ref`). */
export async function detachRefListEntry(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  targetHandle: string
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  const list = ((obj[listField] as RefListEntry[] | undefined) ?? []) as RefListEntry[];
  obj[listField] = list.filter((entry) => entryHandle(entry) !== targetHandle);
  await updateObject(token, view, objectHandle, obj);
}

/** Moves the entry at `from` to position `to` in `objectHandle`'s
 * `listField`, keeping the whole entry (a MediaRef's region, citations,
 * etc.) -- one PUT, so one undoable transaction. Order matters for
 * media_list: the first entry is the record's own picture. `expectedRef`
 * guards against the list having changed since it was shown (someone
 * else's edit): the move is refused rather than moving the wrong entry. */
export async function moveRefListEntry(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  from: number,
  to: number,
  expectedRef: string
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  const list = [...(((obj[listField] as RefListEntry[] | undefined) ?? []) as RefListEntry[])];
  if (from < 0 || from >= list.length || entryHandle(list[from]) !== expectedRef) {
    throw new Error(t("This list was changed by someone else. Reload it and try again."));
  }
  if (to < 0 || to >= list.length || to === from) return;
  const [entry] = list.splice(from, 1);
  list.splice(to, 0, entry);
  obj[listField] = list;
  await updateObject(token, view, objectHandle, obj);
}

/** Merges `fieldPatch` onto whichever entry of `objectHandle`'s `listField`
 * points at `targetHandle` -- e.g. changing a ChildRef's frel/mrel or an
 * EventRef's role, as opposed to attach/detach's whole-entry add/remove.
 * `listField`'s entries must already be ref structs (not bare handles --
 * unlike attach/detach, there's no per-field metadata to patch on a plain
 * handle), so this is only ever called for child_ref_list/event_ref_list/
 * person_ref_list/reporef_list, never note_list/citation_list/tag_list. */
export async function patchRefListEntry(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  targetHandle: string,
  fieldPatch: Record<string, unknown>
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  const list = ((obj[listField] as Record<string, unknown>[] | undefined) ?? []) as Record<string, unknown>[];
  obj[listField] = list.map((entry) =>
    entry.ref === targetHandle ? { ...entry, ...fieldPatch } : entry
  );
  await updateObject(token, view, objectHandle, obj);
}

/** Replaces the entry of `objectHandle`'s `listField` pointing at
 * `targetHandle` with `update(entry)` -- e.g. adding a citation to a
 * ChildRef's own citation_list. One GET and one PUT, so one undoable
 * transaction; throws if the entry is gone (someone else removed it). */
export async function updateRefListEntry(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  listField: string,
  targetHandle: string,
  update: (entry: Record<string, unknown>) => Record<string, unknown>
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  const list = ((obj[listField] as Record<string, unknown>[] | undefined) ?? []) as Record<string, unknown>[];
  if (!list.some((entry) => entry.ref === targetHandle)) {
    throw new Error(t("This relationship was changed by someone else. Reload it and try again."));
  }
  obj[listField] = list.map((entry) => (entry.ref === targetHandle ? update(entry) : entry));
  await updateObject(token, view, objectHandle, obj);
}

/** Sets a *singular* ref field (Family's father_handle/mother_handle,
 * Event's place, Citation's source_handle) to `value` -- attach/detach's
 * list-splice counterpart for a field that holds one handle, not an array.
 * `value` is "" to clear it, gramps-web-api's own convention for an unset
 * singular ref (confirmed against a live event with `place: ""` --
 * PlaceSection.tsx's doc comment). */
export async function setRefField(
  token: string,
  view: ViewConfig,
  objectHandle: string,
  field: string,
  value: string
): Promise<void> {
  const obj = await fetchPlainObject(token, view, objectHandle);
  obj[field] = value;
  await updateObject(token, view, objectHandle, obj);
}
