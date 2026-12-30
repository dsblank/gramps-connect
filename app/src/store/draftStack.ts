// State for the stacked create/edit dialog flow -- see the plan this
// implements (eager-booping-galaxy.md): any number of open Person/Family
// drafts, each either a not-yet-saved new object or an in-progress edit of
// an existing one, editable as separate floating dialogs (EditDialogs.tsx).
// A save of only-new drafts goes through one atomic POST /api/objects/
// (objectsApi.ts); an edit draft is a single PUT of the whole object,
// preceded by any small "extra objects" it needs first (currently just a
// Person's birth/death Event -- see DraftEntry.extraCreate/extraUpdate).
//
// Plain React state + a co-located hook, not a class+subscribe()/
// getSnapshot() store like viewStore.ts -- that pattern is reserved in this
// codebase for expensive, externally-synced caches (view tables, auth
// session). This is transient UI state local to whoever has an edit dialog
// open, same as every existing dialog's useState (see MenuBar.tsx).
import { useState } from "react";
import { getToken } from "../auth/auth";
import { notifications } from "@mantine/notifications";
import { getViewStore } from "./registry";
import { setNameGroup } from "./nameGroups";
import { saveTagDraft, withoutMoveMarker } from "./tagOrder";
import { prepareTitlesBelow } from "./placeTitlesBelow";
import { withoutEstimates } from "./lifeEstimate/attributes";
import { createHandle, createObjects, fetchPlainObject, updateObject } from "./objectsApi";
import { withStartingName, type StartingName } from "./surnameGuess";
import { recordPick } from "./recentPicks";
import {
  CITATION_VIEW, EVENT_VIEW, FAMILY_VIEW, NOTE_VIEW, PERSON_VIEW, PLACE_VIEW, REPOSITORY_VIEW, SOURCE_VIEW,
  TAG_VIEW, type ViewConfig,
} from "./views";

import { t } from "../i18n/i18n";
export type DraftType =
  | "person" | "family" | "event" | "place" | "repository" | "source" | "citation" | "note" | "tag" | "story";

/** Every type with a create/edit dialog -- MenuBar's "Add" menu and
 * EditButton's eligibility check both derive from this instead of each
 * hand-listing the same set, so a future type is one line here. Excludes
 * Media (wraps an uploaded file -- path/checksum are server-derived from
 * the binary upload, not fields a blank form fills in; see jobsApi.ts's
 * uploadMedia / ImportMediaDialog for that flow) and the two synthetic
 * views, "generated"/"messages" (Media/Note under a fixed tag filter, not
 * distinct object types). "story" is a third such synthetic type (also a
 * tagged Note) that's an exception to that exclusion: unlike
 * generated/messages it does need a generic Edit dialog (the JSON spec),
 * so it stays in this list purely for EditButton's sake -- MenuBar.tsx
 * filters it back out of its own "Add" dropdown, since a blank story has
 * no person to attach to (only the person-scoped generate flow creates
 * one, see storyApi.ts's generatePersonStory). */
export const EDITABLE_TYPES: DraftType[] = [
  "person", "family", "event", "place", "repository", "source", "citation", "note", "tag", "story",
];

/** Types whose Gramps schema actually has a media_list field -- Person and
 * Family wire MediaListField up themselves (PersonEditDialog.tsx,
 * FamilyEditDialog.tsx); the rest go through ObjectEditDialog.tsx's
 * FIELD_SPECS, which is the source of truth this mirrors (Repository, Note,
 * Tag and the synthetic "story" type carry no media_list at all -- see that
 * file's own comments). Used by useMediaDrop.ts to decide whether a dropped
 * file can attach to whichever draft is currently open, or has to fall back
 * to just adding a bare Media object instead. */
export const MEDIA_CAPABLE_TYPES = new Set<DraftType>([
  "person", "family", "event", "place", "source", "citation",
]);

/** Singular display name per type, for dialog titles ("New Event"/"Edit
 * Event") and MenuBar's "Add" entries ("New Event…"). */
export const DRAFT_TYPE_LABELS: Record<DraftType, string> = {
  person: "Person", family: "Family", event: "Event", place: "Place", repository: "Repository", source: "Source",
  citation: "Citation", note: "Note", tag: "Tag", story: "Story",
};

// "story" has no ViewConfig of its own to fetch/PUT against -- a story is a
// Note (STORY_VIEW is a fixed-tag-filter listing, same as TOPICS_VIEW),
// so its edit draft reads/writes through NOTE_VIEW's plain /api/notes/
// endpoint exactly like an ordinary Note draft would.
const VIEW_BY_TYPE: Record<DraftType, ViewConfig> = {
  person: PERSON_VIEW,
  family: FAMILY_VIEW,
  event: EVENT_VIEW,
  place: PLACE_VIEW,
  repository: REPOSITORY_VIEW,
  source: SOURCE_VIEW,
  citation: CITATION_VIEW,
  note: NOTE_VIEW,
  tag: TAG_VIEW,
  story: NOTE_VIEW,
};

export interface DraftEntry {
  /** For a "new" draft, client-generated up front (createHandle()) -- this
   * *is* the object's eventual Gramps handle, chosen before it exists on
   * the server, so another draft can reference it (e.g. a Family's
   * father_handle) before either is saved. For an "edit" draft, the real
   * handle of the object being edited. Either way, no separate temp-id/
   * real-id resolution step. */
  handle: string;
  type: DraftType;
  /** "new": save creates it (POST /api/objects/). "edit": save PUTs the
   * whole object back. An "edit" draft can spawn a nested "new" draft (e.g.
   * FamilyEditDialog's parent/child slots' "+ New Person") -- saveAll()
   * always POSTs every active "new" draft before it PUTs any "edit" draft,
   * so the reference already exists by the time the edit draft's own PUT
   * goes out. An "edit" draft can also itself carry `openedFrom` -- Place's
   * reference-field "+ New"/"✎ Edit" (ObjectEditDialog.tsx) nests an edit
   * draft inside another draft the same way -- see openEditDraft's own doc
   * comment. Either way, an "edit" draft never appears in another draft's
   * extraCreate (only "new" drafts do). */
  mode: "new" | "edit";
  /** "loading" only while an edit draft's initial GET is in flight;
   * "error" if that GET failed (loadError carries the message) -- either
   * way the dialog withholds its form/Save button until "ready". A "new"
   * draft is "ready" immediately (its default data is synchronous). */
  status: "loading" | "ready" | "error";
  loadError?: string;
  /** Partial (new) or full (edit) Gramps object dict, in the shape the
   * relevant endpoint expects. */
  data: Record<string, unknown>;
  /** For a "edit" draft only: the plain object dict exactly as fetchPlainObject
   * returned it when this edit session began -- never mutated afterwards
   * (unlike `data`, which updateDraft reassigns on every field change), so
   * saveAll() can re-fetch and diff against it right before the PUT to
   * detect "someone else saved this object in the meantime" (see saveAll's
   * doc comment on why -- gramps-web-api's generic object PUT has no way
   * for this client to supply a working If-Match). Undefined for a "new"
   * draft, which has nothing on the server yet to conflict with. */
  originalData?: Record<string, unknown>;
  /** Set only when this draft was opened from a field on another draft
   * (e.g. a Family's "+ New Person" on Father) -- lets Cancel on this
   * dialog clear that field back out on its parent, and lets saveAll()
   * order the array so this draft precedes the parent that references it. */
  openedFrom?: { handle: string; field: string };
  /** For a "new" draft opened from a single reference field that already
   * held something (a citation's source, being changed): the handle it
   * took the place of, put back if this draft is abandoned. */
  replaced?: string;
  /** For a top-level "new" draft opened from a Related Pane "+" (see
   * AttachControl.tsx): links the just-created object to the record it was
   * created from, run by saveAll() once the object itself is saved. A
   * separate request (POST /api/objects/ refuses an existing handle, so the
   * link can't ride along in the create), so it's its own transaction; a
   * failure leaves the new object saved but unlinked, and is reported as
   * exactly that rather than failing the save. */
  afterSave?: AfterSave;
  /** False once Cancelled -- excluded from saveAll(), but the entry stays
   * in `stack` (rather than being removed) for the reason EditDialogs.tsx
   * never stops rendering a discarded draft's Modal either: see this
   * module's doc comment on Mantine's ModalStack for why unmounting a
   * registered Modal is unsafe. */
  active: boolean;
  /** Extra objects this draft's save must also create/update first --
   * currently only used by PersonEditDialog for a birth/death Event, kept
   * generic (not Person-specific) so a future field with the same "linked
   * object" shape doesn't need new draftStack plumbing. Populated via
   * setExtraObjects(); untouched by openDraft/openEditDraft. */
  extraCreate: Record<string, unknown>[];
  /** `originalData` is the same "as fetched, never mutated" snapshot as
   * DraftEntry.originalData above, for this linked object rather than the
   * draft's own -- PersonEditDialog passes its birthEvent/deathEvent.data
   * state through unchanged, since that's already never touched after the
   * initial fetchPlainObject (the date/place merge builds a new object at
   * `data` instead). saveAll()'s conflict check reads it the same way. */
  extraUpdate: { type: DraftType; handle: string; data: Record<string, unknown>; originalData: Record<string, unknown> }[];
  /** Tree-wide surname groupings this draft's name editor asked for
   * (NameEditDialog's "Group everyone named ..." / "Stop grouping"):
   * surname -> group, or null to ungroup. Written by saveAll() only after
   * the objects themselves saved, so cancelling the edit discards them --
   * they aren't transactions, so nothing could undo them afterwards. Set
   * via setPendingNameGroup(). */
  nameGroups?: Record<string, string | null>;
  /** Bumped every time openEditDraft (re)initializes this handle's entry --
   * lets a dialog component (which stays mounted, same `key={handle}`,
   * across a Cancel + re-Edit of the same object, per EditDialogs.tsx's
   * never-unmount rule) tell a genuinely fresh edit session apart from an
   * ordinary re-render, and reset its own local UI state (disclosure
   * toggles, nested "More…" dialogs, ...) accordingly -- see
   * PersonEditDialog's session-reset effect. */
  session: number;
}

// Gramps' own class name per type -- gramps-web-api fills in the rest of
// that class's defaults (complete_gramps_object_dict) for any key a draft
// doesn't set, so a bare `{ _class, handle }` is a valid create payload for
// every type that has no field a blank record can't sensibly start without.
const CLASS_NAME: Record<DraftType, string> = {
  person: "Person", family: "Family", event: "Event", place: "Place", repository: "Repository", source: "Source",
  citation: "Citation", note: "Note", tag: "Tag", story: "Note",
};

// Reverse of CLASS_NAME, for reading an extraCreate entry's own `_class`
// back into a DraftType (see saveAll's touchedTypes) -- "story"/"note" both
// map to "Note" forward, but extraCreate never carries a bare Note (only
// PersonEditDialog's birth/death Place/Event today), so the collision never
// matters here.
const TYPE_BY_CLASS: Record<string, DraftType> = Object.fromEntries(
  (Object.entries(CLASS_NAME) as [DraftType, string][]).map(([type, cls]) => [cls, type])
);

/** Puts objects a draft also created (a birth Event, a "+ New Place")
 * among their type's recent picks. */
function recordCreatedExtras(extras: Record<string, unknown>[]): void {
  for (const extra of extras) {
    const type = TYPE_BY_CLASS[extra._class as string];
    if (type && typeof extra.handle === "string") recordPick(type, extra.handle);
  }
}

/** Puts newly created drafts, and what each also created, among their
 * type's recent picks. Recorded last to first, so the first draft (the
 * dialog that was opened) ends up most recent. */
function recordCreated(drafts: DraftEntry[]): void {
  for (const draft of [...drafts].reverse()) {
    recordCreatedExtras(draft.extraCreate);
    recordPick(draft.type, draft.handle);
  }
}

function defaultDataFor(type: DraftType, handle: string): Record<string, unknown> {
  if (type === "person") {
    return {
      _class: "Person",
      handle,
      // Person.UNKNOWN (gramps/gen/lib/person.py) -- neither guessed sex
      // nor left to default to Female/Male.
      gender: 2,
      primary_name: {
        _class: "Name",
        first_name: "",
        surname_list: [{ _class: "Surname", surname: "" }],
      },
    };
  }
  if (type === "family") {
    return { _class: "Family", handle, type: "Married" };
  }
  return { _class: CLASS_NAME[type], handle };
}

/** Every draft `handle` depends on (any other draft whose openedFrom points
 * at one of `handle`'s fields) must precede it in the save array -- see
 * objectsApi.ts's doc comment on why. Recurses so nesting deeper than one
 * level (not used by this plan's MVP dialogs, but not precluded by the data
 * model either) still orders correctly. Only ever called with "new" drafts
 * -- an "edit" draft is saved by its own PUT, not folded into this array. */
function orderedForSave(drafts: DraftEntry[]): DraftEntry[] {
  const visited = new Set<string>();
  const ordered: DraftEntry[] = [];
  function visit(entry: DraftEntry) {
    if (visited.has(entry.handle)) return;
    visited.add(entry.handle);
    for (const other of drafts) {
      if (other.openedFrom?.handle === entry.handle) visit(other);
    }
    ordered.push(entry);
  }
  for (const entry of drafts) visit(entry);
  return ordered;
}

/** Order-independent structural comparison for two plain object dicts --
 * plain `===`/JSON.stringify would false-positive a "changed" result on key
 * reordering alone (e.g. gramps-web-api doesn't promise stable key order
 * across two separate GETs), which saveAll()'s conflict check would
 * otherwise misreport as someone else's edit. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** `value` without its empty parts (null, "", [], and objects left with
 * nothing but their `_class`), so that a field typed and then cleared, or
 * an empty list an editor adds when it opens, doesn't count as a change. */
function withoutEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(withoutEmpty).filter((v) => v !== undefined);
    return items.length ? items : undefined;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const kept = withoutEmpty(v);
      if (kept !== undefined) out[k] = kept;
    }
    const keys = Object.keys(out);
    return keys.length === 0 || (keys.length === 1 && keys[0] === "_class") ? undefined : out;
  }
  return value === null || value === "" ? undefined : value;
}

const sameData = (a: unknown, b: unknown) => stableStringify(withoutEmpty(a)) === stableStringify(withoutEmpty(b));

/** Whether closing draft `handle` would throw away work: its own fields
 * differ from what it started as (a new record: a blank one, so a pasted
 * citation counts; an edit: as loaded), it holds extra records or name
 * groups to save, or a draft opened from it (a new source from a citation's
 * Source field, say) has changes of its own. */
export function draftHasChanges(stack: DraftEntry[], handle: string): boolean {
  const draft = stack.find((d) => d.handle === handle);
  if (!draft || !draft.active || draft.status !== "ready") return false;
  const start = draft.mode === "edit" ? draft.originalData : defaultDataFor(draft.type, draft.handle);
  if (!sameData(draft.data, start)) return true;
  if (draft.extraCreate.length) return true;
  // The person editor always lists its birth and death events here, changed or not.
  if (draft.extraUpdate.some((u) => !sameData(u.data, u.originalData))) return true;
  if (draft.nameGroups && Object.keys(draft.nameGroups).length) return true;
  return stack.some((d) => d.openedFrom?.handle === handle && draftHasChanges(stack, d.handle));
}

/** One saved draft's identity, handed back by saveAll() so the caller
 * (EditDialogs.tsx) can announce it -- a toast with a link to the object's
 * view -- without draftStack.ts itself reaching into components/related's
 * summary-building code (store/ stays free of that import direction; see
 * jobsCallbacks.ts for the precedent of a *callback's* home showing
 * notifications directly, which EditDialogs.tsx's handler now follows). */
export interface AfterSave {
  /** Gets the new object's handle. */
  run: (handle: string) => Promise<void>;
  /** The notification's title when `run` fails, already translated --
   * e.g. "Saved, but couldn't add it to this person." */
  failureTitle: string;
}

export interface OpenDraftOptions {
  /** Merged over the type's default blank data, e.g. a new Tag's name. */
  data?: Record<string, unknown>;
  afterSave?: AfterSave;
  /** A new relative's guessed surname, put in when it arrives: the dialog
   * opens without waiting for it. */
  startName?: Promise<StartingName | null>;
}

export interface SavedDraft {
  type: DraftType;
  mode: "new" | "edit";
  handle: string;
  data: Record<string, unknown>;
}

export interface UseDraftStack {
  /** Every draft opened this session, active or cancelled -- see
   * DraftEntry.active's doc comment for why a cancelled one stays here
   * rather than being removed. EditDialogs.tsx renders a Modal for each of
   * these unconditionally, keyed by handle, and toggles visibility via
   * `openHandles` instead of mounting/unmounting. */
  stack: DraftEntry[];
  /** Which drafts currently show as an open (vs. hidden) dialog. */
  openHandles: string[];
  openDraft: (type: DraftType, openedFrom?: DraftEntry["openedFrom"], options?: OpenDraftOptions) => string;
  /** Opens a draft for editing an existing object: fetches its current
   * plain (non-extended) dict and fills the draft in once it lands.
   * `openedFrom`, when given, nests this edit the same way `openDraft`'s
   * own `openedFrom` nests a "new" draft for the *stacking* mechanics
   * (Modal.Stack layering, EditDialogs.tsx's isTopLevel/primaryLabel
   * treating it as "Done", not "Save") -- but Cancel behaves differently:
   * closeDraft only clears the parent's field back to `null` for a
   * `mode: "new"` draft (there's nothing left to reference once an unsaved
   * one is abandoned); a nested *edit* draft's Cancel just discards
   * whatever local changes were in progress, leaving the parent's field
   * alone, since it already points at the real, untouched-on-server
   * object. Used by Place's reference field (ObjectEditDialog.tsx) and,
   * via the shared RefPickerField.tsx component, by Family's own
   * Father/Mother/Children too -- an already-picked value is editable
   * the same way everywhere this component's used, not just Place. */
  openEditDraft: (type: DraftType, handle: string, openedFrom?: DraftEntry["openedFrom"]) => void;
  showDraft: (handle: string) => void;
  hideDraft: (handle: string) => void;
  updateDraft: (handle: string, patch: Record<string, unknown>) => void;
  /** Wholesale-replaces a draft's extraCreate/extraUpdate -- see
   * DraftEntry's doc comment. Simplest correct behavior for a field that
   * can go from empty -> filled -> edited -> filled differently. */
  setExtraObjects: (
    handle: string,
    extra: { create: Record<string, unknown>[]; update: DraftEntry["extraUpdate"] }
  ) => void;
  /** Records (or, with `group` undefined, forgets) a pending tree-wide
   * surname grouping on a draft -- see DraftEntry.nameGroups. */
  setPendingNameGroup: (handle: string, surname: string, group: string | null | undefined) => void;
  /** Discards a draft and, recursively, every draft opened from it (marks
   * them inactive and hides them); if it was itself a "new" draft opened
   * from a parent field, also clears that field back out (or puts back what
   * it held before, see DraftEntry.replaced) -- there's nothing left to
   * reference once an unsaved draft is abandoned. An "edit" draft
   * with `openedFrom` (Place's nested "✎ Edit", see ObjectEditDialog.tsx)
   * leaves the parent's field alone instead: it already points at the real,
   * untouched-on-server object, so closing just discards whatever local
   * edits were in progress rather than de-referencing it. */
  closeDraft: (handle: string) => void;
  /** Saves every *active* draft. "new" drafts go together in one atomic
   * POST /api/objects/, in dependency order; each "edit" draft is its own
   * PUT (preceded by its own extraCreate/extraUpdate), sequentially. Not
   * scoped to whichever dialog's Save button was clicked -- there's only
   * ever one pending save, covering every open draft. Resolves with the
   * drafts that were actually saved (empty on failure -- `error` carries
   * the reason) for the caller to announce; never rejects. */
  saveAll: () => Promise<SavedDraft[]>;
  saving: boolean;
  error: string | null;
}

export function useDraftStack(): UseDraftStack {
  const [stack, setStack] = useState<DraftEntry[]>([]);
  const [openHandles, setOpenHandles] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openDraft(type: DraftType, openedFrom?: DraftEntry["openedFrom"], options?: OpenDraftOptions): string {
    const handle = createHandle();
    const entry: DraftEntry = {
      handle, type, mode: "new", status: "ready", data: { ...defaultDataFor(type, handle), ...options?.data },
      openedFrom, afterSave: options?.afterSave, active: true, extraCreate: [], extraUpdate: [], session: 0,
    };
    setStack((prev) => {
      // Only a plain handle: a list field's entries are its editor's to undo.
      const held = openedFrom && prev.find((d) => d.handle === openedFrom.handle)?.data[openedFrom.field];
      const next = [...prev, typeof held === "string" && held ? { ...entry, replaced: held } : entry];
      if (!openedFrom) return next;
      return next.map((d) =>
        d.handle === openedFrom.handle ? { ...d, data: { ...d.data, [openedFrom.field]: handle } } : d
      );
    });
    setOpenHandles((prev) => [...prev, handle]);
    // Without a guess the surname is just left empty.
    options?.startName?.catch(() => null).then((start) => {
      if (!start) return;
      setStack((prev) => prev.map((d) => (d.handle === handle
        ? { ...d, data: { ...d.data, primary_name: withStartingName(d.data.primary_name as Record<string, unknown> | undefined, start) } }
        : d)));
    });
    return handle;
  }

  function openEditDraft(type: DraftType, handle: string, openedFrom?: DraftEntry["openedFrom"]) {
    // Re-editing a handle that's already in `stack` (e.g. Cancel, then Edit
    // the same object again) must *reset* that entry in place rather than
    // push a second one alongside it: EditDialogs.tsx keys its Modal map by
    // handle, and (per DraftEntry.active's doc comment) never unmounts a
    // draft's dialog once rendered, so a duplicate entry would reactivate
    // the stale one -- opened, with its last-cancelled data and open nested
    // dialogs -- right alongside the fresh one. Bumping `session` lets the
    // dialog component (also never unmounted/remounted across this) notice
    // and clear its own local UI state.
    setStack((prev) => {
      const idx = prev.findIndex((d) => d.handle === handle);
      if (idx < 0) {
        const entry: DraftEntry = {
          handle, type, mode: "edit", status: "loading", data: {}, openedFrom, active: true,
          extraCreate: [], extraUpdate: [], session: 0,
        };
        return [...prev, entry];
      }
      const next = [...prev];
      next[idx] = {
        ...next[idx], type, mode: "edit", status: "loading", data: {}, openedFrom, active: true,
        extraCreate: [], extraUpdate: [], nameGroups: undefined, session: next[idx].session + 1,
      };
      return next;
    });
    setOpenHandles((prev) => (prev.includes(handle) ? prev : [...prev, handle]));

    (async () => {
      try {
        const token = await getToken();
        const data = await fetchPlainObject(token, VIEW_BY_TYPE[type], handle);
        setStack((prev) =>
          prev.map((d) => (d.handle === handle ? { ...d, data, originalData: data, status: "ready" } : d))
        );
      } catch (err: any) {
        setStack((prev) =>
          prev.map((d) => (d.handle === handle ? { ...d, status: "error", loadError: err.message ?? String(err) } : d))
        );
      }
    })();
  }

  function showDraft(handle: string) {
    setOpenHandles((prev) => (prev.includes(handle) ? prev : [...prev, handle]));
  }

  function hideDraft(handle: string) {
    setOpenHandles((prev) => prev.filter((h) => h !== handle));
  }

  function updateDraft(handle: string, patch: Record<string, unknown>) {
    setStack((prev) => prev.map((d) => (d.handle === handle ? { ...d, data: { ...d.data, ...patch } } : d)));
  }

  function setExtraObjects(
    handle: string,
    extra: { create: Record<string, unknown>[]; update: DraftEntry["extraUpdate"] }
  ) {
    setStack((prev) =>
      prev.map((d) => (d.handle === handle ? { ...d, extraCreate: extra.create, extraUpdate: extra.update } : d))
    );
  }

  function setPendingNameGroup(handle: string, surname: string, group: string | null | undefined) {
    setStack((prev) =>
      prev.map((d) => {
        if (d.handle !== handle) return d;
        const nameGroups = { ...d.nameGroups };
        if (group === undefined) delete nameGroups[surname];
        else nameGroups[surname] = group;
        return { ...d, nameGroups };
      })
    );
  }

  function closeDraft(handle: string) {
    setStack((prev) => {
      const toDeactivate = new Set<string>();
      function collect(h: string) {
        if (toDeactivate.has(h)) return;
        toDeactivate.add(h);
        for (const d of prev) if (d.openedFrom?.handle === h) collect(d.handle);
      }
      collect(handle);
      const closed = prev.find((d) => d.handle === handle);
      return prev.map((d) => {
        if (toDeactivate.has(d.handle)) return { ...d, active: false };
        if (closed?.mode === "new" && closed.openedFrom && d.handle === closed.openedFrom.handle) {
          return { ...d, data: { ...d.data, [closed.openedFrom.field]: closed.replaced ?? null } };
        }
        return d;
      });
    });
    setOpenHandles((prev) => prev.filter((h) => h !== handle));
  }

  async function saveAll(): Promise<SavedDraft[]> {
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      const active = stack.filter((d) => d.active);
      const newDrafts = orderedForSave(active.filter((d) => d.mode === "new"));
      const editDrafts = active.filter((d) => d.mode === "edit");

      // gramps-web-api's generic object PUT (base.py) already refuses a
      // stale write when given an If-Match header that doesn't match the
      // server's current hash_object(obj) -- but its GET doesn't expose
      // that same hash for a client to echo back (GET's ETag is a hash of
      // the full serialized response, a different value, computed for
      // HTTP caching rather than this), so this PUT has never been able to
      // use it. Without some check, two tabs (or two people) editing the
      // same record would have the second save silently overwrite the
      // first's, wholesale, since this is a full-object replace. Checked
      // for every edit draft before any write happens, so one conflicting
      // draft aborts the whole save rather than applying some and not
      // others.
      for (const draft of editDrafts) {
        const current = await fetchPlainObject(token, VIEW_BY_TYPE[draft.type], draft.handle);
        if (stableStringify(withoutEstimates(current)) !== stableStringify(withoutEstimates(draft.originalData ?? {}))) {
          setError(
            `${DRAFT_TYPE_LABELS[draft.type]} was changed elsewhere since you started editing it here. ` +
              "Close this dialog and reopen it to see the latest version before saving."
          );
          return [];
        }
        // Same check for a linked object this draft also PUTs (currently
        // only a Person's birth/death Event, see extraUpdate's doc comment)
        // -- it's just as much a full-object replace as the draft's own PUT.
        for (const upd of draft.extraUpdate) {
          const currentExtra = await fetchPlainObject(token, VIEW_BY_TYPE[upd.type], upd.handle);
          if (stableStringify(currentExtra) !== stableStringify(upd.originalData)) {
            setError(
              `${DRAFT_TYPE_LABELS[upd.type]} was changed elsewhere since you started editing it here. ` +
                "Close this dialog and reopen it to see the latest version before saving."
            );
            return [];
          }
        }
      }

      // A tag moved in its "Order priority" list (TagOrderField) may
      // renumber other tags too; saveTagDraft then saves it and them as one
      // transaction and returns null, and it's left out of the writes below.
      // Otherwise it hands back the data to save as usual, with the number
      // filled in (a new tag goes last, as in Gramps).
      const savedAsTransaction = new Set<string>();
      const tagData = new Map<string, Record<string, unknown>>();
      for (const draft of [...newDrafts, ...editDrafts]) {
        if (draft.type !== "tag") continue;
        const data = await saveTagDraft(token, draft);
        if (data === null) savedAsTransaction.add(draft.handle);
        tagData.set(draft.handle, data ?? withoutMoveMarker(draft.data));
      }
      const dataOf = (d: DraftEntry) => tagData.get(d.handle) ?? d.data;

      const createBatch = newDrafts
        .filter((d) => !savedAsTransaction.has(d.handle))
        .flatMap((d) => [...d.extraCreate, dataOf(d)]);
      if (createBatch.length > 0) {
        await createObjects(token, createBatch);
      }
      // What was just made is likely what's wanted next: a new citation to
      // cite, a new place to choose for an event. Offer it under a picker's
      // "Recent" (recentPicks.ts) before anyone has picked it.
      recordCreated(newDrafts);

      // A place's rename (or new type, other names, enclosing places)
      // changes the built titles of the places inside it: worked out now,
      // while the Places cache still has it as it was, and saved once
      // everything else is (placeTitlesBelow.ts).
      const afterSaves: (() => Promise<void>)[] = [];
      for (const draft of editDrafts) {
        if (draft.type !== "place" || !draft.originalData) continue;
        afterSaves.push(await prepareTitlesBelow([{ handle: draft.handle, before: draft.originalData, after: dataOf(draft) }]));
      }

      for (const draft of editDrafts) {
        if (savedAsTransaction.has(draft.handle)) continue;
        if (draft.extraCreate.length > 0) {
          await createObjects(token, draft.extraCreate);
          recordCreatedExtras(draft.extraCreate);
        }
        for (const upd of draft.extraUpdate) {
          await updateObject(token, VIEW_BY_TYPE[upd.type], upd.handle, upd.data);
        }
        await updateObject(token, VIEW_BY_TYPE[draft.type], draft.handle, dataOf(draft));
      }

      for (const afterSave of afterSaves) await afterSave();

      // Every object is saved by now; link the ones created from a Related
      // Pane "+" (see DraftEntry.afterSave). Still inside `saving`, so
      // RelatedPanel's saving -> done refetch shows the new link.
      for (const draft of newDrafts) {
        if (!draft.afterSave) continue;
        try {
          await draft.afterSave.run(draft.handle);
        } catch (err: any) {
          notifications.show({
            color: "red",
            autoClose: false,
            title: draft.afterSave.failureTitle,
            message: err.message ?? String(err),
          });
        }
      }

      // Immediate feedback for the author, rather than waiting on
      // historyPoll's next tick (same reasoning as TopicThread.tsx's own send()).
      // extraCreate is a bare-dict array (no DraftType of its own -- see
      // DraftEntry.extraCreate) that today can hold a birth/death Event *or*
      // Place (EventPlaceField's "+ New Place"), so its own `_class` is
      // read back through TYPE_BY_CLASS rather than assuming every extra
      // object is an Event -- otherwise a Place created this way never gets
      // requeried and stays invisible in the Place list until the next
      // useLiveSync poll.
      const touchedTypes = new Set([...newDrafts.map((d) => d.type), ...editDrafts.map((d) => d.type)]);
      for (const draft of [...newDrafts, ...editDrafts]) {
        for (const extra of draft.extraCreate) {
          const type = TYPE_BY_CLASS[extra._class as string];
          if (type) touchedTypes.add(type);
        }
        for (const upd of draft.extraUpdate) touchedTypes.add(upd.type);
      }
      for (const type of touchedTypes) getViewStore(type).requeryDebounced();
      // Last, once every object is saved: a grouping is tree-wide and not
      // a transaction, so it must not land for an edit that then failed.
      // A failure here doesn't fail the save -- the objects are already
      // written, and re-saving would only trip the conflict check above.
      for (const draft of [...newDrafts, ...editDrafts]) {
        for (const [surname, group] of Object.entries(draft.nameGroups ?? {})) {
          try {
            await setNameGroup(surname, group);
          } catch (err: any) {
            notifications.show({
              color: "red",
              message: t("Saved, but couldn't change the grouping of {surname}: {error}").replace("{surname}", surname).replace("{error}", err.message ?? String(err)),
            });
          }
        }
      }
      const saved = [...newDrafts, ...editDrafts].map((d) => ({
        type: d.type, mode: d.mode, handle: d.handle, data: dataOf(d),
      }));
      setStack([]);
      setOpenHandles([]);
      return saved;
    } catch (err: any) {
      setError(err.message ?? String(err));
      return [];
    } finally {
      setSaving(false);
    }
  }

  return {
    stack, openHandles, openDraft, openEditDraft, showDraft, hideDraft, updateDraft, setExtraObjects,
    setPendingNameGroup, closeDraft, saveAll, saving, error,
  };
}
