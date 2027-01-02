import { useEffect, useRef, useState } from "react";
import { useTagOrder } from "../hooks/useTagOrder";
import {
  Alert, Anchor, Button, Collapse, ColorInput, Group, Loader, Modal, Select, Stack, Switch, Text, TextInput,
} from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../auth/auth";
import { fetchPage, type QueryItem } from "../store/api";
import { CITATION_VIEW, CONFIDENCE_LABELS, MEDIA_VIEW, NOTE_VIEW, PLACE_VIEW, REPOSITORY_VIEW, SOURCE_VIEW, TAG_VIEW } from "../store/views";
import { DRAFT_TYPE_LABELS, type DraftEntry, type DraftType } from "../store/draftStack";
import { DateInput } from "./DateInput";
import { TagOrderField } from "./TagOrderField";
import {
  MediaListField, moveItem, RefListField, RefSlot, cancelledNewDraftHandles, findEditDraft, newDraftsByHandle,
  openNewListItemPatch, pickerResultLabel,
} from "./RefPickerField";
import {
  AttributeListField, AddressListField, UrlListField, type Attribute, type AttributeOwner, type Address, type Url,
} from "./EmbeddedListFields";
import { StoryEditor } from "./story/StoryEditor";
import { NoteEditor } from "./notes/NoteEditor";
import { recordLinkedJson, type StyledText } from "../store/styledText";
import { storyNoteText } from "../store/storyApi";
import { NewPlaceChoice, WikidataPlaceLookupButton } from "./WikidataPlaceLookupDialog";
import { GovPlaceLookupButton } from "./GovPlaceLookupDialog";
import { PendingOutlineNote } from "./PendingOutlineNote";
import { CoordinateFields } from "./CoordinateFields";
import { CitationPasteField } from "./CitationPasteField";
import { PlaceTitleFields } from "./PlaceTitleFields";
import { GrampsTypeInput } from "./GrampsTypeInput";
import type { GrampsTypeKind } from "../store/grampsTypes";
import { PlaceAltNamesField, type PlaceNameItem } from "./PlaceAltNamesField";
import { PlaceLocationsField, type PlaceLocation } from "./PlaceLocationsField";
import { formatDisplayDate, useDisplayFormatVersion } from "../store/placeIndex";
import { useEnclosingPlaceCheck } from "./useEnclosingPlaceCheck";
import type { StorySpec } from "../store/storyBuilder";
import type { ViewConfig } from "../store/views";
import { t, N_ } from "../i18n/i18n";

import { editTitle, newTitle } from "../i18n/typePhrases";
import { DialogActions } from "./DialogActions";
type FieldSpec =
  | { kind: "text"; key: string; label: string; placeholder?: string }
  | { kind: "grampsType"; key: string; label: string; typeKind: GrampsTypeKind }
  // A number stored as one of a fixed set of named levels, e.g. a
  // Citation's confidence. `fallback` is shown when the record has none
  // (Gramps' own default for a new object).
  | { kind: "level"; key: string; label: string; levels: readonly string[]; fallback: number }
  | { kind: "switch"; key: string; label: string }
  | { kind: "color"; key: string; label: string }
  // Tag.priority as a position in the list of all tags (TagOrderField).
  | { kind: "tagOrder"; label: string }
  | { kind: "date"; key: string; label: string }
  | { kind: "placeName"; label: string }
  // Place.name (a PlaceName struct) carries its own `date`/`lang` alongside
  // `value` -- these read/write draft.data.name.date / .lang the same way
  // "placeName" already reads/writes .value, rather than a flat top-level
  // key like the plain "date"/"text" kinds. Nothing else in this dialog
  // has a struct-nested field, so this stays its own kind rather than a
  // generalized "nested date"/"nested text".
  | { kind: "placeNameDate"; label: string }
  | { kind: "placeNameLang"; label: string }
  | { kind: "wikidataLookup" }
  // A new citation's "Paste a citation…" (CitationPasteField.tsx).
  | { kind: "citationPaste" }
  // Place.lat + Place.long together (CoordinateFields.tsx): the pair is
  // checked as one, and pasting "lat, long" into either fills both.
  | { kind: "coordinates" }
  | { kind: "styledText"; key: string; label: string }
  | { kind: "storyEditor"; key: string; label: string }
  | {
      kind: "reference"; key: string; label: string; refView: ViewConfig; refField: string; required?: boolean;
      /** Opts this field into "+ New <Type>" / "✎ Edit" on top of plain
       * "Select existing…" -- spawning a nested draftStack DraftEntry
       * (openDraft/openEditDraft, both with `openedFrom` pointing back at
       * this field) rather than only ever picking something that already
       * exists. Every reference field sets this now (Event's `place`,
       * Citation's `source_handle`) -- omit it only for a reference type
       * with no create/edit dialog of its own to nest. */
      nestedType?: DraftType;
    }
  | { kind: "attributeList"; key: string; label: string; owner: AttributeOwner }
  | { kind: "addressList"; key: string; label: string }
  | { kind: "urlList"; key: string; label: string }
  | { kind: "placeAltNames" }
  | { kind: "placeLocations" }
  | { kind: "noteFormat" }
  | {
      /** A plain-handle reference *list* -- Citations/Notes/Tags, phase 4's
       * generalization of PersonEditDialog.tsx's own Notes/Citations/Tags
       * fields (built on the same RefListField) to every other type that
       * carries one. `refType` is what gets created/edited (openDraft's own
       * type param); `searchField` is the flat column RecordPicker prefix-
       * matches when `refView.simpleSearch.buildExpr` isn't already an
       * override (same convention every other picker in this app uses). */
      kind: "refList"; key: string; label: string; refView: ViewConfig; refType: DraftType; searchField: string;
      createLabel: string;
      /** Set when the list holds wrapped refs (`{_class, ref, ...}`) rather
       * than bare handles -- Source.reporef_list's RepoRef. Builds the entry
       * for a newly added handle; existing entries keep their other fields
       * (call number, media type) untouched. */
      wrap?: (handle: string) => Record<string, unknown>;
    }
  | {
      /** Media -- same list shape as refList, but a wrapped `{_class:
       * "MediaRef", ref}` entry, and "+ New Media" is a file upload, not a
       * nested draft (see MediaListField.tsx's own doc comment for why). */
      kind: "mediaList"; key: string; label: string;
    };

// One entry per type ObjectEditDialog handles -- Person/Family have their
// own bespoke dialogs (PersonEditDialog.tsx/FamilyEditDialog.tsx) and are
// never routed here (see EditDialogs.tsx). Most fields here are a flat
// scalar or a single optional/required reference; reference-*list* fields
// to other top-level objects (citations, notes, media, tags on any of
// these types) stay out of scope -- those go through RelatedPanel's
// attach/detach instead (AttachControl.tsx/refListApi.ts), since they point
// at a separately-existing record. Attribute/Address/Url are the exception:
// they're inline structs with no handle of their own, so attach/detach
// doesn't apply to them -- attributeList/addressList/urlList kinds below
// edit those lists directly (see EmbeddedListFields.tsx and the plan).
// GrampsType fields (Event.type, Place.place_type, Repository.type,
// Note.type) are plain text, not curated dropdowns: gramps-web-api's
// fix_object_dict turns any string into a valid custom-or-known type
// server-side (same pattern already used for Family's relationship type),
// and sourcing each type's full enum is extra scope for later.
// Last in every type's `details` below (auto-assigned, and most people
// never change it, so it shouldn't be the first thing a new user meets) -- never set client-side
// for a "new" draft (draftStack.ts's defaultDataFor never touches it), so it
// starts blank and the key stays absent from the create POST unless the
// user types one in, letting gramps-web-api's own add_object auto-assign
// the next id exactly as it does when this field doesn't exist at all. On
// an edit draft, this pre-fills from the server GET and a changed value is
// just another field in the PUT -- update_object keeps the old id only when
// this comes back empty, otherwise honors whatever's here.
const GRAMPS_ID_FIELD: FieldSpec = { kind: "text", key: "gramps_id", label: N_("Gramps ID"), placeholder: "auto-assigned" };

// Shared refList/mediaList specs -- one object per list, reused across
// every type that actually carries that list (per RELATED_CONFIG in
// components/related/config.ts, which is the authority on which types
// have which: Repository/Note/Citation/Source don't all carry the same
// four, matching Gramps' own object model -- Source and Citation have no
// citation_list of their own, e.g., and Repository has neither citations
// nor media). Plain constants, not a factory: there's nothing per-type to
// parameterize beyond which subset of these four a given type's own
// `details` array includes.
const CITATIONS_FIELD: FieldSpec = {
  kind: "refList", key: "citation_list", label: N_("Citations"), refView: CITATION_VIEW, refType: "citation",
  searchField: "gramps_id", createLabel: "Citation",
};
const NOTES_FIELD: FieldSpec = {
  kind: "refList", key: "note_list", label: N_("Notes"), refView: NOTE_VIEW, refType: "note", searchField: "gramps_id",
  createLabel: "Note",
};
const TAGS_FIELD: FieldSpec = {
  kind: "refList", key: "tag_list", label: N_("Tags"), refView: TAG_VIEW, refType: "tag", searchField: "name",
  createLabel: "Tag",
};
const MEDIA_FIELD: FieldSpec = { kind: "mediaList", key: "media_list", label: N_("Media") };

type RefListSpec = Extract<FieldSpec, { kind: "refList" }>;
type RefListEntry = string | { ref: string };

/** A refList field's stored entries and their handles, bare or wrapped. */
function refListEntries(data: Record<string, unknown>, f: RefListSpec): RefListEntry[] {
  return (data[f.key] as RefListEntry[] | undefined) ?? [];
}
function entryHandle(entry: RefListEntry): string {
  return typeof entry === "string" ? entry : entry.ref;
}
function wrapEntry(f: RefListSpec, handle: string): RefListEntry {
  return f.wrap ? (f.wrap(handle) as { ref: string }) : handle;
}

const FIELD_SPECS: Partial<Record<DraftType, { quick: FieldSpec[]; details: FieldSpec[] }>> = {
  event: {
    quick: [
      { kind: "grampsType", key: "type", label: N_("Type"), typeKind: "event_types" },
      { kind: "text", key: "description", label: N_("Description") },
    ],
    details: [
      { kind: "date", key: "date", label: N_("Date") },
      { kind: "reference", key: "place", label: N_("Place"), refView: PLACE_VIEW, refField: "title", nestedType: "place" },
      { kind: "switch", key: "private", label: N_("Private") },
      { kind: "attributeList", key: "attribute_list", label: N_("Attributes"), owner: "event" },
      CITATIONS_FIELD, NOTES_FIELD, MEDIA_FIELD, TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
  place: {
    quick: [{ kind: "placeName", label: N_("Name") }],
    details: [
      { kind: "wikidataLookup" },
      { kind: "grampsType", key: "place_type", label: N_("Type"), typeKind: "place_types" },
      // Dates on these, and adding a level between two, are the side
      // panel's (ParentPlacesSection.tsx).
      {
        kind: "refList", key: "placeref_list", label: N_("Enclosing places"), refView: PLACE_VIEW, refType: "place",
        searchField: "title", createLabel: "Place", wrap: (handle) => ({ _class: "PlaceRef", ref: handle }),
      },
      { kind: "placeNameDate", label: N_("Date") },
      { kind: "placeNameLang", label: N_("Language") },
      { kind: "placeAltNames" },
      { kind: "coordinates" },
      { kind: "text", key: "code", label: N_("Code"), placeholder: "e.g. a country or postal code" },
      { kind: "switch", key: "private", label: N_("Private") },
      { kind: "placeLocations" },
      { kind: "urlList", key: "urls", label: N_("Web Links") },
      CITATIONS_FIELD, NOTES_FIELD, MEDIA_FIELD, TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
  source: {
    quick: [
      { kind: "text", key: "title", label: N_("Title") },
      { kind: "text", key: "author", label: N_("Author") },
    ],
    details: [
      { kind: "text", key: "pubinfo", label: N_("Publication info") },
      { kind: "text", key: "abbrev", label: N_("Abbreviation") },
      { kind: "switch", key: "private", label: N_("Private") },
      { kind: "attributeList", key: "attribute_list", label: N_("Attributes"), owner: "source" },
      // No CITATIONS_FIELD -- a Source has no citation_list of its own
      // (see components/related/config.ts's own comment on why: citations
      // point *at* a source, not the other way around).
      {
        kind: "refList", key: "reporef_list", label: N_("Repositories"), refView: REPOSITORY_VIEW, refType: "repository",
        searchField: "name", createLabel: "Repository",
        wrap: (handle) => ({ _class: "RepoRef", ref: handle, call_number: "", media_type: "" }),
      },
      NOTES_FIELD, MEDIA_FIELD, TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
  repository: {
    quick: [
      { kind: "text", key: "name", label: N_("Name") },
      { kind: "grampsType", key: "type", label: N_("Type"), typeKind: "repository_types" },
    ],
    details: [
      { kind: "switch", key: "private", label: N_("Private") },
      { kind: "addressList", key: "address_list", label: N_("Addresses") },
      { kind: "urlList", key: "urls", label: N_("Web Links") },
      // Repository carries neither citations nor media in Gramps' own
      // schema -- just these two.
      NOTES_FIELD, TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
  citation: {
    quick: [
      { kind: "citationPaste" },
      {
        kind: "reference", key: "source_handle", label: N_("Source"), refView: SOURCE_VIEW, refField: "title",
        required: true, nestedType: "source",
      },
    ],
    details: [
      { kind: "text", key: "page", label: N_("Page") },
      { kind: "date", key: "date", label: N_("Date") },
      // Gramps' CONF_VERY_LOW..CONF_VERY_HIGH (0-4); new citations start at Normal.
      { kind: "level", key: "confidence", label: N_("Confidence"), levels: CONFIDENCE_LABELS, fallback: 2 },
      { kind: "switch", key: "private", label: N_("Private") },
      { kind: "attributeList", key: "attribute_list", label: N_("Attributes"), owner: "citation" },
      // No CITATIONS_FIELD -- a citation doesn't cite another citation.
      NOTES_FIELD, MEDIA_FIELD, TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
  note: {
    quick: [{ kind: "styledText", key: "text", label: N_("Text") }],
    details: [
      { kind: "grampsType", key: "type", label: N_("Type"), typeKind: "note_types" },
      { kind: "noteFormat" },
      { kind: "switch", key: "private", label: N_("Private") },
      // A Note only ever carries tag_list -- no citation_list/note_list/
      // media_list of its own.
      TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
  tag: {
    quick: [{ kind: "text", key: "name", label: N_("Name") }],
    details: [
      { kind: "color", key: "color", label: N_("Color") },
      { kind: "tagOrder", label: N_("Order priority") },
    ],
  },
  // A story note's text.string is a JSON-stringified StorySpec
  // (storyBuilder.ts), not free text -- "storyEditor" (below) reads/writes
  // the same {_class: "StyledText", string} shape "styledText" uses for an
  // ordinary Note's text, just presented as a structured slide list instead
  // of hand-edited JSON. No citation_list/media_list/note_list fields: a
  // story note doesn't reference those the way a person or event would.
  story: {
    quick: [{ kind: "storyEditor", key: "text", label: N_("Story") }],
    details: [
      { kind: "switch", key: "private", label: N_("Private") },
      TAGS_FIELD,
      GRAMPS_ID_FIELD,
    ],
  },
};

function allFields(type: DraftType): FieldSpec[] {
  const spec = FIELD_SPECS[type];
  return spec ? [...spec.quick, ...spec.details] : [];
}

interface ObjectEditDialogProps {
  draft: DraftEntry;
  opened: boolean;
  /** Every draft opened this session -- same array EditDialogs.tsx already
   * threads into FamilyEditDialog, needed here to find/reopen a
   * `nestedType` reference field's own in-progress nested draft. */
  stack: DraftEntry[];
  onChange: (patch: Record<string, unknown>) => void;
  /** Spawns a nested "new" draft for a `nestedType` reference field or a
   * `refList` field's own "+ New X" (draftStack.ts's openDraft with
   * `openedFrom` set to this field) -- returns the new draft's handle
   * synchronously (openDraft's own return value), which a `refList` field
   * needs to append to its own list immediately (a single `reference`
   * field doesn't: openDraft's `openedFrom` already wrote it there
   * directly, see FamilyEditDialog.tsx's identical distinction). */
  onOpenDraft: (type: DraftType, field: string) => string;
  /** Spawns a nested "edit" draft for an already-picked reference or list
   * entry (openEditDraft with `openedFrom`). */
  onOpenEditDraft: (type: DraftType, handle: string, field: string) => void;
  onShowDraft: (handle: string) => void;
  onCloseDraft: (handle: string) => void;
  onCancel: () => void;
  primaryLabel: string;
  onPrimary: () => void;
  saving: boolean;
  error: string | null;
}

/** The create/edit dialog for every type besides Person/Family (Event,
 * Place, Repository, Source, Citation, Note, Tag) -- driven entirely by
 * FIELD_SPECS above rather than one bespoke component per type, since
 * checking each type's actual schema found them all to be flat records
 * (see the plan). Same shell as PersonEditDialog.tsx/FamilyEditDialog.tsx
 * (loading/error states, "> Details" disclosure, Cancel/Save footer). */
export function ObjectEditDialog({
  draft, opened, stack, onChange, onOpenDraft, onOpenEditDraft, onShowDraft, onCloseDraft, onCancel,
  primaryLabel, onPrimary, saving, error,
}: ObjectEditDialogProps) {
  // A Place added from a spot on the map (MapView.tsx) starts with its
  // coordinates. It skips the choice, whose Wikidata lookup would replace
  // them, and gets the editor's own lookup button instead, which keeps them.
  // Details starts open, so the coordinates are there to see.
  const [startedOnMap] = useState(() => draft.type === "place" && draft.mode === "new" && Boolean(draft.data.lat));
  const [showDetails, setShowDetails] = useState(startedOnMap);
  const [pickedLabels, setPickedLabels] = useState<Record<string, string>>({});
  // The same picks as rows, for the single `reference` fields, which work
  // out their label at each render (see that field's own case below).
  const [pickedItems, setPickedItems] = useState<Record<string, QueryItem>>({});
  useDisplayFormatVersion();
  const labelTried = useRef(new Set<string>());
  // Whether a brand-new Place draft has moved past the "how do you want to
  // add this place?" choice (see showPlaceChoice below) by picking "Add
  // manually" -- a successful Wikidata Apply also counts (it patches the
  // draft's own title, so placeTitleBlank goes false on its own without
  // needing this flag). Irrelevant for every other DraftType and for an
  // "edit" Place, both of which never show the choice screen to begin with.
  const [manualChosen, setManualChosen] = useState(false);
  const { checking, canEnclose } = useEnclosingPlaceCheck();
  // As it is when that check finishes, not when it started.
  const latestData = useRef(draft.data);
  latestData.current = draft.data;
  // Other places being created or edited alongside this one.
  const pendingPlaces = new Map(
    draft.type === "place"
      ? stack
        .filter((d) => d.type === "place" && d.active && d.status === "ready" && d.handle !== draft.handle)
        .map((d) => [d.handle, d.data] as const)
      : []
  );

  // This dialog stays mounted (same `key={draft.handle}`) across a Cancel
  // and a later re-Edit of the *same* object -- draftStack.ts's
  // openEditDraft bumps `session` when that happens, rather than mounting a
  // fresh component -- so a "Details" disclosure left open from a cancelled
  // session would otherwise still show expanded next time. See
  // PersonEditDialog's identical session-reset effect for the fuller story.
  // Tags listed in priority order, the order they win in.
  const orderTags = useTagOrder(allFields(draft.type).some((f) => f.kind === "refList" && f.refType === "tag"), draft.session);
  const sessionRef = useRef(draft.session);
  useEffect(() => {
    if (draft.session === sessionRef.current) return;
    sessionRef.current = draft.session;
    setShowDetails(false);
    setPickedLabels({});
    setPickedItems({});
    labelTried.current.clear();
    setManualChosen(false);
  }, [draft.session]);

  const title = draft.mode === "edit" ? editTitle(draft.type) : newTitle(draft.type);
  const spec = FIELD_SPECS[draft.type];
  // Note is the only other type with a styledText field -- the rest are
  // all short scalar/reference fields that are fine in the default-width
  // modal. Widened here (rather than just the Textarea) since a wide
  // textarea inside a narrow modal would just wrap awkwardly. Story's own
  // "json" field needs even more room than plain prose does -- a StorySpec
  // with several points reads far more comfortably at near-full-width than
  // "xl" allows.
  const modalSize = draft.type === "story" ? "90%" : draft.type === "note" ? "xl" : "md";

  // Same fix as FamilyEditDialog.tsx's father/mother seeding effect,
  // generalized across every field kind that points at another object --
  // single `reference` fields *and*, since phase 4, `refList`/`mediaList`
  // fields too: an edit draft's already-set value(s) come straight off the
  // server GET, with no entry yet in pickedLabels (only ever populated by
  // an in-session pick) -- without this, RefSlot/RefListField would show
  // an empty state for an already-set field, indistinguishable from a
  // genuinely empty one. A new draft can arrive with a value set too
  // (a pasted citation's existing source), so this runs for both modes;
  // `labelTried` keeps a handle that finds nothing from being fetched again
  // on every keystroke. Fields point at different types, each with its own
  // label (pickerResultLabel), so this collects `{handle, view,
  // label}` triples up front and fetches them all the same way.
  useEffect(() => {
    if (draft.status !== "ready" || !spec) return;
    const draftHandles = new Set(
      stack.filter((d) => d.active && d.openedFrom?.handle === draft.handle).map((d) => d.handle)
    );
    const pending: { handle: string; view: ViewConfig; label: (item: QueryItem) => string }[] = [];
    function maybeAdd(handle: string | undefined, view: ViewConfig, label: (item: QueryItem) => string) {
      if (handle && !(handle in pickedLabels) && !draftHandles.has(handle) && !labelTried.current.has(handle)) {
        labelTried.current.add(handle);
        pending.push({ handle, view, label });
      }
    }
    for (const f of allFields(draft.type)) {
      if (f.kind === "reference") {
        maybeAdd(draft.data[f.key] as string | undefined, f.refView, (item) => pickerResultLabel(f.refView.key, item));
      } else if (f.kind === "refList") {
        for (const e of refListEntries(draft.data, f)) maybeAdd(entryHandle(e), f.refView, (item) => pickerResultLabel(f.refType, item));
      } else if (f.kind === "mediaList") {
        const refs = (draft.data[f.key] as { ref: string }[] | undefined) ?? [];
        for (const r of refs) maybeAdd(r.ref, MEDIA_VIEW, (item) => pickerResultLabel("media", item));
      }
    }
    if (pending.length === 0) return;
    (async () => {
      const token = await getToken();
      for (const { handle, view, label } of pending) {
        const { page } = await fetchPage(view, token, null, false, `handle == "${handle}"`);
        const item = page.items[0];
        if (item) {
          setPickedItems((prev) => ({ ...prev, [handle]: item }));
          setPickedLabels((prev) => ({ ...prev, [handle]: label(item) }));
        }
      }
    })();
    // pickedLabels deliberately excluded -- see FamilyEditDialog.tsx's
    // identical effect for why.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.mode, draft.status, draft.type, draft.data, stack]);

  // New, since phase 4 -- ObjectEditDialog had no list fields (only single
  // `reference` ones) before this, so no pruning was ever needed: a single
  // field's own cancelled-draft cleanup is closeDraft's own job (nulls the
  // field directly), but a `refList` field's underlying array needs the
  // same two-part cleanup FamilyEditDialog.tsx's child_ref_list effect
  // does, generalized across however many refList fields this type has.
  useEffect(() => {
    if (!spec) return;
    const data = draft.data as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    let changed = false;

    const listFields = allFields(draft.type).filter(
      (f): f is Extract<FieldSpec, { kind: "refList" }> => f.kind === "refList"
    );
    const fieldPrefixes = listFields.map((f) => `__${f.key}_`);
    for (const key of Object.keys(data)) {
      if (fieldPrefixes.some((p) => key.startsWith(p)) && data[key] !== undefined) {
        patch[key] = undefined;
        changed = true;
      }
    }

    for (const f of listFields) {
      const cancelled = cancelledNewDraftHandles(stack, draft.handle, f.refType, `__${f.key}_`);
      if (cancelled.length === 0) continue;
      const entries = refListEntries(data, f);
      if (entries.some((e) => cancelled.includes(entryHandle(e)))) {
        patch[f.key] = entries.filter((e) => !cancelled.includes(entryHandle(e)));
        changed = true;
      }
    }

    if (changed) onChange(patch);
  }, [stack, draft.handle, draft.data, draft.type, onChange]);

  if (draft.status === "loading") {
    return (
      <Modal opened={opened} onClose={onCancel} title={title} stackId={draft.handle} size={modalSize}>
        <Group justify="center" py="md">
          <Loader size="sm" />
        </Group>
      </Modal>
    );
  }
  if (draft.status === "error") {
    return (
      <Modal opened={opened} onClose={onCancel} title={title} stackId={draft.handle} size={modalSize}>
        <Stack gap="md">
          <Alert color="red" title={t("Could not load")}>{draft.loadError}</Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={onCancel}>{t("Close")}</Button>
          </Group>
        </Stack>
      </Modal>
    );
  }
  function findNestedDraft(field: string): DraftEntry | undefined {
    return stack.find((d) => d.active && d.openedFrom?.handle === draft.handle && d.openedFrom.field === field);
  }

  // A brand-new Place, never yet given a title either way -- ask "how do
  // you want to add this?" before showing any field at all, rather than
  // burying "Look up on Wikidata…" as just the first of many manual-entry
  // fields (see the wikidataLookup case above). Reopening the *same* still-
  // pending draft after a Cancel (placeTitleBlank still true) shows this
  // again unless manualChosen already flipped it -- a Wikidata Apply flips
  // placeTitleBlank itself, by patching the title.
  if (draft.type === "place" && draft.mode === "new" && !manualChosen && !startedOnMap) {
    const placeName = (draft.data.name ?? {}) as Record<string, unknown>;
    const placeTitleBlank =
      !(placeName.value as string | undefined)?.trim() && !(draft.data.title as string | undefined)?.trim();
    if (placeTitleBlank) {
      return (
        <Modal opened={opened} onClose={onCancel} title={title} stackId={draft.handle} size={modalSize}>
          <Stack gap="md">
            <NewPlaceChoice
              stackId={`${draft.handle}-wikidata`}
              onChange={onChange}
              onResolved={() => setManualChosen(true)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={onCancel}>{t("Cancel")}</Button>
            </Group>
          </Stack>
        </Modal>
      );
    }
  }

  if (!spec) {
    // Never actually reachable from EditDialogs.tsx (it only routes
    // person/family elsewhere and every other DraftType has a spec here),
    // but keeps this component total rather than crashing if that ever
    // drifts out of sync.
    return (
      <Modal opened={opened} onClose={onCancel} title={title} stackId={draft.handle} size={modalSize}>
        <Alert color="red" title={t("No fields defined")}>{t('Unknown object type "{type}".').replace("{type}", draft.type)}</Alert>
      </Modal>
    );
  }

  function renderField(f: FieldSpec) {
    switch (f.kind) {
      case "text":
        return (
          <TextInput
            key={f.key}
            label={t(f.label)}
            placeholder={f.placeholder}
            value={(draft.data[f.key] as string | undefined) ?? ""}
            onChange={(e) => onChange({ [f.key]: e.currentTarget.value })}
          />
        );
      case "grampsType":
        return (
          <GrampsTypeInput
            key={f.key}
            kind={f.typeKind}
            label={t(f.label)}
            value={(draft.data[f.key] as string | undefined) ?? ""}
            onChange={(v) => onChange({ [f.key]: v })}
          />
        );
      case "level": {
        const current = draft.data[f.key];
        return (
          <Select
            key={f.key}
            label={t(f.label)}
            data={f.levels.map((name, i) => ({ value: String(i), label: t(name) }))}
            value={String(typeof current === "number" ? current : f.fallback)}
            allowDeselect={false}
            onChange={(v) => { if (v != null) onChange({ [f.key]: Number(v) }); }}
          />
        );
      }
      case "switch":
        return (
          <Switch
            key={f.key}
            label={t(f.label)}
            checked={Boolean(draft.data[f.key])}
            onChange={(e) => onChange({ [f.key]: e.currentTarget.checked })}
          />
        );
      case "noteFormat":
        // Note.format is Gramps' NoteFormat number, not a boolean:
        // 0 = Flowed, 1 = Formatted (gramps/gen/lib/note.py). Gramps
        // desktop shows it as this same "Preformatted" checkbox.
        return (
          <Switch
            key="noteFormat"
            label={t("_Preformatted")}
            description={t("Keeps spaces and line breaks as typed, in a fixed-width font; Tab types a tab")}
            checked={draft.data.format === 1}
            onChange={(e) => onChange({ format: e.currentTarget.checked ? 1 : 0 })}
          />
        );
      case "color":
        return (
          <ColorInput
            key={f.key}
            label={t(f.label)}
            value={(draft.data[f.key] as string | undefined) ?? ""}
            onChange={(v) => onChange({ [f.key]: v })}
          />
        );
      case "tagOrder":
        return <TagOrderField key="tagOrder" draft={draft} label={t(f.label)} onChange={onChange} />;
      case "date":
        return (
          <DateInput
            key={f.key}
            id={`${draft.handle}-${f.key}`}
            label={t(f.label)}
            value={(draft.data[f.key] as GrampsDate | undefined) ?? null}
            onChange={(date) => onChange({ [f.key]: date })}
          />
        );
      case "placeName":
        // Name plus the stored Title (with its own/built choice) -- see PlaceTitleFields.
        return <PlaceTitleFields key={`placeName-${draft.session}`} data={draft.data} onChange={onChange} pending={pendingPlaces} />;
      case "placeNameDate": {
        const name = (draft.data.name ?? {}) as Record<string, unknown>;
        const value = (name.date as GrampsDate | undefined) ?? null;
        return (
          <DateInput
            key="placeNameDate"
            id={`${draft.handle}-name-date`}
            label={t(f.label)}
            value={value}
            onChange={(date) => onChange({ name: { _class: "PlaceName", ...name, date: date ?? undefined } })}
          />
        );
      }
      case "placeNameLang": {
        const name = (draft.data.name ?? {}) as Record<string, unknown>;
        const value = (name.lang as string | undefined) ?? "";
        return (
          <TextInput
            key="placeNameLang"
            label={t(f.label)}
            placeholder={t("e.g. en, fr, la")}
            value={value}
            onChange={(e) => {
              const v = e.currentTarget.value;
              onChange({ name: { _class: "PlaceName", ...name, lang: v } });
            }}
          />
        );
      }
      case "wikidataLookup":
        // A brand-new place resolves this up front instead (see
        // showPlaceChoice) -- offering it again here would put "fill in
        // manually" and "look up on Wikidata" side by side as if they were
        // both meant to be used, the exact mixed signal that choice screen
        // replaces. An already-saved place being edited has no such
        // up-front step (it was already added, somehow), so it keeps this
        // as a plain enrichment action.
        if (draft.mode === "new" && !startedOnMap) return null;
        return (
          <Group key="wikidataLookup" gap="xs">
            <WikidataPlaceLookupButton
              stackId={`${draft.handle}-wikidata`}
              data={draft.data}
              onChange={onChange}
            />
            {/* Writes to the place itself, so only once it's saved. */}
            {draft.mode === "edit" && (
              <GovPlaceLookupButton
                stackId={`${draft.handle}-gov`}
                handle={draft.handle}
                data={draft.data}
                onChange={onChange}
              />
            )}
          </Group>
        );
      case "citationPaste":
        return (
          <CitationPasteField
            key="citationPaste"
            draft={draft}
            stack={stack}
            onChange={onChange}
            onCloseDraft={onCloseDraft}
            onFilled={() => setShowDetails(true)}
          />
        );
      case "coordinates":
        return (
          <CoordinateFields
            key="coordinates"
            lat={(draft.data.lat as string | undefined) ?? ""}
            long={(draft.data.long as string | undefined) ?? ""}
            onChange={onChange}
            picker={{
              stackId: `${draft.handle}-pick-location`,
              placeType: draft.data.place_type,
              parentHandles: ((draft.data.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : [])),
            }}
          />
        );
      case "styledText": {
        // Rich text: the editor reads and writes the whole StyledText
        // (string *and* formatting tags), so formatting made in Gramps
        // desktop stays on the right characters when the text is edited.
        const text = (draft.data[f.key] ?? null) as StyledText | null;
        return (
          <Stack key={f.key} gap={4}>
            <Text size="sm" fw={500}>{t(f.label)}</Text>
            <NoteEditor
              value={text}
              onChange={(next) => onChange({ [f.key]: { ...(text ?? {}), ...next } })}
              minHeight={260}
              maxHeight="55vh"
              preformatted={draft.type === "note" && draft.data.format === 1}
            />
          </Stack>
        );
      }
      case "storyEditor": {
        // Same {_class: "StyledText", string} shape as "styledText" -- just
        // a StorySpec JSON-stringified into it rather than free text. Parsed
        // back into a spec for StoryEditor to render as a slide list; falls
        // back to an empty spec if the stored JSON is somehow missing or
        // invalid (only reachable at all in edit mode on an already-created
        // story note, so this is a defensive fallback, not a real path).
        const text = (draft.data[f.key] ?? {}) as Record<string, unknown>;
        // Through its links, so a merged event or photo is the one kept.
        const raw = recordLinkedJson(text as unknown as StyledText);
        let spec: StorySpec;
        try {
          const parsed = JSON.parse(raw);
          // Everything else the spec has (language, map) is kept as is.
          spec = { ...parsed, title: typeof parsed.title === "string" ? parsed.title : "", points: Array.isArray(parsed.points) ? parsed.points : [] };
        } catch {
          spec = { title: "", points: [] };
        }
        return (
          <StoryEditor
            key={f.key}
            spec={spec}
            onChange={(next) => onChange({ [f.key]: { _class: "StyledText", ...storyNoteText(next) } })}
            previewStackId={`${draft.handle}-story-preview`}
          />
        );
      }
      case "reference": {
        const handle = (draft.data[f.key] as string | undefined) ?? null;
        const nestedDraft = f.nestedType ? findNestedDraft(f.key) : undefined;
        // Labelled on each render, not when picked: a place's automatic
        // title may only be known once the Places cache has loaded.
        const pickedItem = handle ? pickedItems[handle] : undefined;
        return (
          <RefSlot
            // A new session starts with its picker closed.
            key={`${f.key}-${draft.session}`}
            label={t(f.label)}
            required={f.required}
            handle={handle}
            pickedLabel={pickedItem ? pickerResultLabel(f.refView.key, pickedItem) : null}
            renderLabel={(item) => pickerResultLabel(f.refView.key, item)}
            onPick={(item) => {
              setPickedItems((prev) => ({ ...prev, [item.handle]: item }));
              setPickedLabels((prev) => ({
                ...prev,
                [item.handle]: pickerResultLabel(f.refView.key, item),
              }));
              onChange({ [f.key]: item.handle });
            }}
            onRemovePicked={() => onChange({ [f.key]: null })}
            nestedDraft={nestedDraft}
            onReopenNested={() => nestedDraft && onShowDraft(nestedDraft.handle)}
            onCancelNested={() => nestedDraft && onCloseDraft(nestedDraft.handle)}
            onOpenNew={f.nestedType ? () => onOpenDraft(f.nestedType!, f.key) : undefined}
            onOpenEdit={f.nestedType && handle ? () => onOpenEditDraft(f.nestedType!, handle, f.key) : undefined}
            createLabel={f.nestedType ? DRAFT_TYPE_LABELS[f.nestedType] : undefined}
            view={f.refView}
            searchField={f.refField}
            placeholder={t("Search by {field}…").replace("{field}", t(f.refField))}
          />
        );
      }
      case "attributeList":
        return (
          <AttributeListField
            key={f.key}
            owner={f.owner}
            items={(draft.data[f.key] as Attribute[] | undefined) ?? []}
            onChange={(items) => onChange({ [f.key]: items })}
          />
        );
      case "addressList":
        return (
          <AddressListField
            key={f.key}
            idPrefix={`${draft.handle}-${f.key}`}
            items={(draft.data[f.key] as Address[] | undefined) ?? []}
            onChange={(items) => onChange({ [f.key]: items })}
          />
        );
      case "placeAltNames":
        return (
          <PlaceAltNamesField
            key="placeAltNames"
            idPrefix={`${draft.handle}-alt-name`}
            items={(draft.data.alt_names as PlaceNameItem[] | undefined) ?? []}
            onChange={(items) => onChange({ alt_names: items })}
          />
        );
      case "placeLocations":
        return (
          <PlaceLocationsField
            key="placeLocations"
            items={(draft.data.alt_loc as PlaceLocation[] | undefined) ?? []}
            onChange={(items) => onChange({ alt_loc: items })}
          />
        );
      case "urlList":
        return (
          <UrlListField
            key={f.key}
            items={(draft.data[f.key] as Url[] | undefined) ?? []}
            onChange={(items) => onChange({ [f.key]: items })}
          />
        );
      case "refList": {
        const entries = refListEntries(draft.data, f);
        const refs = entries.map(entryHandle);
        const fieldPrefix = `__${f.key}_`;
        const editFieldPrefix = `__${f.key}_edit_`;
        return (
          <RefListField
            key={f.key}
            label={t(f.label)}
            refs={refs}
            displayOrder={f.refType === "tag" ? orderTags : undefined}
            onMove={f.refType === "tag" ? undefined : (from, to) => onChange({ [f.key]: moveItem(entries, from, to) })}
            labels={pickedLabels}
            newDraftsByHandle={newDraftsByHandle(stack, draft.handle, f.refType, fieldPrefix)}
            findEditDraft={(h) => findEditDraft(stack, draft.handle, editFieldPrefix, h)}
            rowNote={f.key === "placeref_list" ? (i) => formatDisplayDate((entries[i] as { date?: GrampsDate }).date) : undefined}
            onAddExisting={async (item) => {
              // Nothing can be inside a new place, except one being edited
              // alongside it.
              if (f.key === "placeref_list" && (draft.mode === "edit" || pendingPlaces.size > 0)
                && !(await canEnclose(draft.handle, item.handle, pendingPlaces))) return;
              setPickedLabels((prev) => ({ ...prev, [item.handle]: pickerResultLabel(f.refType, item) }));
              const now = refListEntries(latestData.current, f);
              if (now.some((e) => entryHandle(e) === item.handle)) return;
              onChange({ [f.key]: [...now, wrapEntry(f, item.handle)] });
            }}
            onAddNew={() => {
              const patch = openNewListItemPatch(onOpenDraft, f.refType, fieldPrefix, f.key, refs);
              const handles = patch[f.key] as string[];
              const added = handles[handles.length - 1];
              onChange({ ...patch, [f.key]: [...entries, wrapEntry(f, added)] });
            }}
            onRemoveExisting={(h, index) => onChange({
              [f.key]: entries.filter((e, i) => (index === undefined ? entryHandle(e) !== h : i !== index)),
            })}
            onOpenEditDraft={(h) => {
              // Already open from another editor (two enclosing places in
              // the same state): opening it afresh would drop its changes.
              if (stack.some((d) => d.active && d.handle === h)) onShowDraft(h);
              else onOpenEditDraft(f.refType, h, `${editFieldPrefix}${h}`);
            }}
            onReopenDraft={onShowDraft}
            onCancelDraft={onCloseDraft}
            view={f.refView}
            searchField={f.searchField}
            buildExpr={f.refView.simpleSearch?.buildExpr}
            renderLabel={(item) => pickerResultLabel(f.refType, item)}
            placeholder={f.refView.simpleSearch?.placeholder}
            createLabel={f.createLabel}
          />
        );
      }
      case "mediaList": {
        const refsRaw = (draft.data[f.key] as { _class: "MediaRef"; ref: string }[] | undefined) ?? [];
        return (
          <MediaListField
            key={f.key}
            label={t(f.label)}
            refs={refsRaw.map((r) => r.ref)}
            labels={pickedLabels}
            onAddExisting={(item) => {
              setPickedLabels((prev) => ({ ...prev, [item.handle]: pickerResultLabel("media", item) }));
              onChange({ [f.key]: [...refsRaw, { _class: "MediaRef", ref: item.handle }] });
            }}
            onAdded={(handle, label) => {
              setPickedLabels((prev) => ({ ...prev, [handle]: label }));
              onChange({ [f.key]: [...refsRaw, { _class: "MediaRef", ref: handle }] });
            }}
            onRemove={(h) => onChange({ [f.key]: refsRaw.filter((r) => r.ref !== h) })}
            onMove={(from, to) => onChange({ [f.key]: moveItem(refsRaw, from, to) })}
          />
        );
      }
    }
  }

  const missingRequired = allFields(draft.type).some(
    (f) => f.kind === "reference" && f.required && !draft.data[f.key]
  );
  // A story needs a title and at least one slide -- StoryEditor can't
  // produce invalid JSON (it writes a JSON.stringify'd object, not
  // hand-typed text), so this replaces the old "json" field kind's
  // parse-validity check with the structural minimum StoryActions.tsx's
  // Present button and storyHydration.ts both expect.
  const invalidStory = draft.type === "story" && (() => {
    const f = allFields(draft.type).find((field): field is Extract<FieldSpec, { kind: "storyEditor" }> => field.kind === "storyEditor");
    if (!f) return false;
    const text = (draft.data[f.key] as { string?: string } | undefined)?.string ?? "";
    try {
      const spec = JSON.parse(text);
      return !(typeof spec.title === "string" && spec.title.trim() && Array.isArray(spec.points) && spec.points.length > 0);
    } catch {
      return true;
    }
  })();

  return (
    <Modal opened={opened} onClose={onCancel} title={title} stackId={draft.handle} size={modalSize}>
      <Stack gap="md">
        {draft.type === "place" && <PendingOutlineNote data={draft.data} onChange={onChange} />}
        {spec.quick.map(renderField)}

        {spec.details.length > 0 && (
          <>
            <Anchor component="button" type="button" size="sm" onClick={() => setShowDetails((v) => !v)}>
              {showDetails ? "▾" : "▸"} {t("Details")}
            </Anchor>
            <Collapse in={showDetails}>
              <Stack gap="md">{spec.details.map(renderField)}</Stack>
            </Collapse>
          </>
        )}

        {error && (
          <Alert color="red" title={t("Could not save")}>
            {error}
          </Alert>
        )}

        <DialogActions>
          <Button variant="default" onClick={onCancel} disabled={saving}>
            {t("Cancel")}
          </Button>
          <Button onClick={onPrimary} loading={saving} disabled={missingRequired || invalidStory || checking}>
            {primaryLabel}
          </Button>
        </DialogActions>
      </Stack>
    </Modal>
  );
}
