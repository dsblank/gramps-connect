// Wraps gramps-web-api's merge and bulk-delete endpoints -- neither was
// previously called from this app (see objectsApi.ts for the single-object
// mutation conventions this follows: endpointBaseFor + parseErrorMessage).
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { endpointBaseFor, fetchObjectExtended, getBacklinks } from "./objectDetail";
import { fetchPlainObject } from "./objectsApi";
import { GRAMPS_CLASSES, loadRecords, type GrampsClass } from "./board/records";
import { VIEW_KEY_TO_OBJ_CLASS } from "./historyApi";
import { postTransaction, type TransactionItem } from "./transactionsApi";
import { VIEWS, TAG_VIEW } from "./views";
import type { ViewConfig } from "./views";
import { apiFetch } from "./apiFetch";
import type { TaskPostResult } from "./toolsApi";

import { N_ } from "../i18n/i18n";
/** The view.key values gramps-web-api actually has a merge route for
 * (resources/merge.py + api/__init__.py:272-398) -- excludes the app's
 * virtual/filtered views (generated, messages, story -- subtypes of
 * media/note with no merge route of their own) and tags (no MergeTagResource
 * exists; Gramps has never supported merging tags server-side -- see
 * mergeTags() below for how this app offers it anyway). */
export const MERGE_SUPPORTED_VIEWS = [
  "person", "family", "event", "place", "repository", "source", "citation", "media", "note",
];

/** True for every view.key MergeButton.tsx offers a Merge action for --
 * MERGE_SUPPORTED_VIEWS (a real REST merge route) plus "tag" (this app's own
 * client-orchestrated mergeTags(), no server route needed). */
export function isMergeable(viewKey: string): boolean {
  return MERGE_SUPPORTED_VIEWS.includes(viewKey) || viewKey === "tag";
}

/** What MergeDialog.tsx tells the user up front about *this* type's merge --
 * deliberately per-type, not one generic sentence: every mergeable type in
 * Gramps only unions its list-shaped fields (notes/citations/attributes/
 * media/tags); its own defining content always comes from whichever record
 * survives, the other's is discarded outright, and *which* fields that
 * covers varies a lot by type (confirmed against each type's own merge()
 * docstring in gramps/gen/lib/*.py). Most consequential for Note, whose
 * entire *text* is discarded if you don't pick it -- nothing else even
 * comes close (an Event losing its date, or a Source losing its title, is
 * awkward; a Note silently losing its actual wording is a real content-loss
 * trap, hence its own, more pointed copy below). */
const MERGE_MESSAGES: Record<string, string> = {
  person: N_("Choose the person whose name will be used. Every other detail is combined either way, and every other reference to the one you don't pick is automatically repointed here first."),
  family: N_("Choose the family whose relationship type will be used. Everything else is combined either way, and every other reference to the one you don't pick is automatically repointed here first."),
  event: N_("Choose the event whose type, date, place, and description will be used -- the other's own versions of these are discarded, not combined. Notes, citations, media, and attributes are combined either way."),
  place: N_("Choose the place whose title will be used. Locations, alternate names, notes, citations, and media are combined either way."),
  repository: N_("Choose the repository whose name and type will be used -- the other's are discarded, not combined. Notes and addresses are combined either way."),
  source: N_("Choose the source whose title, author, and publication info will be used -- the other's are discarded, not combined. Notes, media, attributes, and repository links are combined either way."),
  citation: N_("Choose the citation whose page and date will be used -- the other's are discarded, not combined. Notes, media, and attributes are combined either way."),
  media: N_("Choose the media object whose file and date will be used -- the other's are discarded, not combined. Notes, citations, and attributes are combined either way."),
  note: N_("Choose the note whose text will be used -- the other's wording is permanently discarded, not combined. Only privacy and tags carry over from the one you don't pick."),
  tag: N_("Choose the tag to keep. Every object tagged with the other one is retagged with this one, then the other tag is deleted. Nothing is combined, since a tag has no content of its own beyond its name and color."),
};

export function mergeMessageFor(viewKey: string): string {
  return (
    MERGE_MESSAGES[viewKey] ??
    N_("Choose the object whose data will take priority if there is a conflict. Every other reference to the one you don't pick is automatically repointed here first.")
  );
}

/** POST /api/<plural-type>/<phoenix>/merge/<titanic> -- gramps-web-api's
 * merge endpoint (resources/merge.py), one route per mergeable type
 * (person/family/event/place/repository/source/citation/media/note; tags
 * aren't mergeable, no route exists for them). `phoenixHandle` survives,
 * edited with the merged data; `titanicHandle` is deleted.
 *
 * `args` is the optional per-type body gramps_webapi's own schemas define --
 * every type except Person/Family ignores any body at all. Person takes
 * `family_merger` (bool, defaults true server-side if omitted -- not
 * exposed by this app yet). Family takes `phoenix_father_handle`/
 * `phoenix_mother_handle`: when the two families being merged have
 * different fathers (or mothers), the survivor's own is kept by default --
 * these let the caller pick the *other* family's parent instead, which is
 * otherwise silently discarded (Family.merge()'s own docstring: "Lost: ...
 * father, mother of acquisition"). MergeDialog.tsx is the one caller that
 * populates this, only for Family, only once it's detected the two
 * families actually differ on a parent. */
export async function mergeObjects(
  token: string,
  view: ViewConfig,
  phoenixHandle: string,
  titanicHandle: string,
  args?: Record<string, unknown>
): Promise<void> {
  const res = await apiFetch(
    `${API_BASE}${endpointBaseFor(view)}${encodeURIComponent(phoenixHandle)}/merge/${encodeURIComponent(titanicHandle)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(args ?? {}),
    }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

/** The plural REST namespace segment gramps-web-api's bulk-delete endpoint
 * expects (e.g. "people", not "person") -- derived from the view's own
 * endpoint rather than view.key, which is singular. */
export function namespaceFor(view: ViewConfig): string {
  return endpointBaseFor(view).replace(/^\/api\//, "").replace(/\/$/, "");
}

/** POST /api/objects/delete-by-handle/ -- deletes every handle in one
 * request/transaction, unlike looping objectsApi.ts's single deleteObject. */
export async function deleteObjectsBulk(token: string, view: ViewConfig, handles: string[]): Promise<void> {
  const res = await apiFetch(`${API_BASE}/api/objects/delete-by-handle/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ namespace: namespaceFor(view), handles }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

/** deleteObjectsBulk() as a background task (gramps-web-api v3.25.0+,
 * see serverCapabilities.ts's supportsBackgroundDelete()) -- for anything
 * past a few hundred handles, so a large delete can't run into a proxy
 * timeout. 202 with a task to poll when the server has Celery; a server
 * without one (the desktop build) deletes inline and answers 200, same as
 * toolsApi.ts's postTask(). Still one transaction either way. A 409
 * `task_locked` (an import, restore or repair running) comes out of
 * parseErrorMessage() as a readable message. */
export async function deleteObjectsBulkBackground(
  token: string,
  view: ViewConfig,
  handles: string[]
): Promise<TaskPostResult> {
  const res = await apiFetch(
    `${API_BASE}/api/objects/delete-by-handle/?background=true`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ namespace: namespaceFor(view), handles }),
    },
    { lane: "long" }
  );
  if (res.status === 202) {
    const body = await res.json();
    return { kind: "task", task: body.task };
  }
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return { kind: "done", result: await res.json().catch(() => null) };
}

/** Gramps has no MergeTagQuery and gramps-web-api has no merge route for
 * Tags (a Tag is just a name/color/priority label, not a PrimaryObject with
 * its own merge semantics), so the app does it: every record tagged with
 * the losing tag gets the kept one instead (found through the losing tag's
 * backlinks, fetchObjectExtended's `backlinks=1`), and the losing tag is
 * deleted -- all as ONE transaction through POST /api/transactions/, so it
 * happens all or not at all, is one entry in History, and one Undo takes it
 * back (MergeDialog.tsx). Each record's `old` is as read just before, so the
 * whole merge is refused if one was changed meanwhile.
 *
 * Resolves to the transaction as the server recorded it. */
export async function mergeTags(token: string, phoenixHandle: string, titanicHandle: string): Promise<TransactionItem[]> {
  const detail = await fetchObjectExtended(token, TAG_VIEW, titanicHandle);
  const backlinks = getBacklinks(detail);
  const items: TransactionItem[] = [];
  for (const [type, links] of Object.entries(backlinks)) {
    const cls = VIEW_KEY_TO_OBJ_CLASS[type] as GrampsClass | undefined;
    if (!cls || !GRAMPS_CLASSES.includes(cls)) continue; // not a record type: skip rather than fail the merge
    // Read through the query API, which gives records exactly as stored --
    // what the transaction's "unchanged since" check compares with.
    const records = await loadRecords(cls, (links as { handle: string }[]).map((l) => l.handle));
    for (const old of Object.values(records)) {
      const tagList = ((old.tag_list as string[] | undefined) ?? []).filter((h) => h !== titanicHandle);
      if (!tagList.includes(phoenixHandle)) tagList.push(phoenixHandle);
      items.push({ type: "update", _class: cls, handle: old.handle, old, new: { ...old, tag_list: tagList } });
    }
  }
  const tag = await fetchPlainObject(token, TAG_VIEW, titanicHandle);
  items.push({ type: "delete", _class: "Tag", handle: titanicHandle, old: tag, new: null });
  return postTransaction(items, { message: `Merge tag ${String(tag.name ?? titanicHandle)}` });
}
