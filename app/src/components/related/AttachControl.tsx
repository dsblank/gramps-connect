import type { StartingName } from "../../store/surnameGuess";
import { useState } from "react";
import { Modal } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { attachRefListEntry, setRefField, type RefListEntry } from "../../store/refListApi";
import { CircleGlyphButton } from "../CircleGlyphButton";
import { RecordPicker, type ExtraCreateAction } from "../RecordPicker";
import { ChangeButton, pickerResultLabel } from "../RefPickerField";
import type { QueryItem } from "../../store/api";
import type { ViewConfig } from "../../store/views";
import { DRAFT_TYPE_LABELS, type DraftType, type UseDraftStack } from "../../store/draftStack";
import { useDraftStackContext } from "../../store/draftStackContext";


import { N_, t } from "../../i18n/i18n";
import { toThis } from "../../i18n/typePhrases";
/** Whole phrases for each `itemLabel`: "Add a citation", "Adding a
 * citation". Built from the item's English name they couldn't be
 * translated: other languages change the words around a noun. */
const ADD: Record<string, string> = {
  "a child": N_("Add a child"),
  "a citation": N_("Add a citation"),
  "a family": N_("Add a family"),
  "a father": N_("Add a father"),
  "a mother": N_("Add a mother"),
  "an association": N_("Add an association"),
  "an event": N_("Add an event"),
  "a note": N_("Add a note"),
  "a person": N_("Add a person"),
  "a place": N_("Add a place"),
  "a repository": N_("Add a repository"),
  "a source": N_("Add a source"),
  "a tag": N_("Add a tag"),
  "map overlay": N_("Add map overlay"),
  "media": N_("Add media"),
};
const ADDING: Record<string, string> = {
  "a child": N_("Adding a child"),
  "a citation": N_("Adding a citation"),
  "a family": N_("Adding a family"),
  "a father": N_("Adding a father"),
  "a mother": N_("Adding a mother"),
  "an association": N_("Adding an association"),
  "an event": N_("Adding an event"),
  "a note": N_("Adding a note"),
  "a person": N_("Adding a person"),
  "a place": N_("Adding a place"),
  "a repository": N_("Adding a repository"),
  "a source": N_("Adding a source"),
  "a tag": N_("Adding a tag"),
  "map overlay": N_("Adding map overlay"),
  "media": N_("Adding media"),
};
const SET: Record<string, string> = {
  "a child": N_("Set a child"),
  "a citation": N_("Set a citation"),
  "a family": N_("Set a family"),
  "a father": N_("Set a father"),
  "a mother": N_("Set a mother"),
  "an association": N_("Set an association"),
  "an event": N_("Set an event"),
  "a note": N_("Set a note"),
  "a person": N_("Set a person"),
  "a place": N_("Set a place"),
  "a repository": N_("Set a repository"),
  "a source": N_("Set a source"),
  "a tag": N_("Set a tag"),
  "map overlay": N_("Set map overlay"),
  "media": N_("Set media"),
};
const SETTING: Record<string, string> = {
  "a child": N_("Setting a child"),
  "a citation": N_("Setting a citation"),
  "a family": N_("Setting a family"),
  "a father": N_("Setting a father"),
  "a mother": N_("Setting a mother"),
  "an association": N_("Setting an association"),
  "an event": N_("Setting an event"),
  "a note": N_("Setting a note"),
  "a person": N_("Setting a person"),
  "a place": N_("Setting a place"),
  "a repository": N_("Setting a repository"),
  "a source": N_("Setting a source"),
  "a tag": N_("Setting a tag"),
  "map overlay": N_("Setting map overlay"),
  "media": N_("Setting media"),
};

/** "Add a citation", "Adding a citation", "Set a place", "Setting a place". */
export function attachWords(itemLabel: string): { add: string; adding: string; set: string; setting: string } {
  const pick = (table: Record<string, string>, verb: string) => (table[itemLabel] ? t(table[itemLabel]) : `${verb} ${itemLabel}`);
  return { add: pick(ADD, "Add"), adding: pick(ADDING, "Adding"), set: pick(SET, "Set"), setting: pick(SETTING, "Setting") };
}

const PERM_ADD_OBJ = "AddObject";

/** Looks up the surname a new relative starts with (surnameGuess.ts). */
export type StartName = () => Promise<StartingName | null>;

/** The picker's "Create <type>" for a `createType`: opens a top-level New
 * <type> dialog, and saving it also runs `link` with the new handle
 * (draftStack.ts's DraftEntry.afterSave). Undefined -- no Create option --
 * outside App (no draft stack) or without permission to add records. */
export function createViaDraft(
  draftStack: UseDraftStack | null,
  createType: DraftType | undefined,
  createData: ((query: string) => Record<string, unknown>) | undefined,
  targetLabel: string,
  link: (handle: string) => Promise<void>,
  startName?: StartName,
): ((query: string) => void) | undefined {
  if (!createType || !draftStack || !hasPermissions(PERM_ADD_OBJ)) return undefined;
  return (query) => {
    draftStack.openDraft(createType, undefined, {
      data: createData?.(query),
      startName: startName?.(),
      afterSave: { run: link, failureTitle: t("Saved, but couldn't add it {to}.").replace("{to}", toThis(targetLabel)) },
    });
  };
}

/** Lowercase type name for the picker's "Create X"/"Select existing X". */
export function typeLabel(type: DraftType | undefined): string | undefined {
  return type && DRAFT_TYPE_LABELS[type].toLowerCase();
}

interface AttachControlProps {
  /** The currently-displayed record's own view -- attach PUTs back to
   * *this* object (via `targetHandle`), not the picked one. */
  targetView: ViewConfig;
  targetHandle: string;
  /** Which type's records this control searches -- NOTE_VIEW/CITATION_VIEW/
   * TAG_VIEW/MEDIA_VIEW/PERSON_VIEW/EVENT_VIEW/REPOSITORY_VIEW. */
  pickerView: ViewConfig;
  /** e.g. "note_list"/"citation_list"/"tag_list"/"media_list"/
   * "child_ref_list"/"event_ref_list"/"person_ref_list"/"reporef_list". */
  listField: string;
  /** Builds the entry appended to `listField` from the picked handle --
   * omit for a plain handle list (note_list/citation_list/tag_list); for a
   * *Ref-struct list, wrap it with sensible metadata defaults, e.g.
   * `(h) => ({_class: "MediaRef", ref: h})` or `(h) => ({_class:
   * "ChildRef", ref: h, frel: "Birth", mrel: "Birth"})` -- the section's
   * own RefEditDialog (if it has one) is the fix-up path for anything
   * other than the default. */
  buildEntry?: (handle: string) => RefListEntry;
  /** e.g. "a note" / "a citation" / "a tag" / "media" -- builds both the
   * trigger's tooltip ("Attach a note") and the dialog's own heading
   * ("Adding a note"). */
  itemLabel: string;
  /** Ignored (and may be omitted) when `onPick` is given -- the default
   * pick behavior calls this after a successful attach; a custom `onPick`
   * is responsible for its own equivalent refetch call instead. */
  onAttached?: () => void;
  /** Overrides `pickerView.simpleSearch?.buildExpr` -- e.g.
   * MapOverlaysSection.tsx narrows MEDIA_VIEW's own picker down to just KML
   * files, which that view's default search expr has no notion of. */
  buildExpr?: (term: string) => string | null;
  /** Replaces the default "attachRefListEntry then onAttached" behavior for
   * a picked item -- e.g. MapOverlaysSection.tsx needs to no-op when the
   * picked item is already attached to this same target (a map overlay can
   * be on several places at once, but shouldn't end up with a duplicate ref
   * on the same one). Must trigger its own caller-side refetch when done,
   * same as the default path does via `onAttached`. */
  onPick?: (item: QueryItem) => void | Promise<void>;
  /** When given, the picker also offers a "+ Create new <createLabel>…"
   * bridge inline in its results (RecordPicker.tsx's own `onCreateNew`) --
   * for a type whose "attach an existing one" control should also let you
   * create a brand new one without leaving this same dialog, e.g.
   * MapOverlaysSection.tsx's "+ Add map overlay" offering both "pick an
   * existing overlay" and "draw a new one" behind one trigger. This
   * control's own Modal closes first, since the caller's creation flow
   * (typically a full editor) needs the screen to itself. Every existing
   * attach-only caller (Notes/Citations/Tags/Media/...) omits this, so the
   * "not finding it?" bridge simply never renders for them, same as today. */
  onCreateNew?: (query: string) => void;
  /** Paired with `onCreateNew` -- e.g. "map overlay". Ignored (and may be
   * omitted) without `onCreateNew`. */
  createLabel?: string;
  /** RecordPicker.tsx's own `extraCreateActions` -- each closes this dialog
   * first, like `onCreateNew`. */
  extraCreateActions?: ExtraCreateAction[];
  /** Offers "Create <type>" in the picker: a New <type> dialog whose save
   * also appends the new record to `listField` here (built with
   * `buildEntry`, same as a pick). Shown only to someone who may add
   * records; ignored when `onCreateNew` is given. */
  createType?: DraftType;
  /** For `createType`: fields the new record starts with, from the text
   * typed in the search box -- e.g. a Tag's name. */
  createData?: (query: string) => Record<string, unknown>;
  /** For creating a person: their guessed surname. */
  startName?: StartName;
  /** RecordPicker.tsx's own `createButtonLabel`, e.g. "Upload files". */
  createButtonLabel?: string;
  /** Replaces appending to `targetHandle`'s `listField`, for both a picked
   * and a newly created record -- e.g. RefOwnSection.tsx adds to a
   * reference's own citation_list, inside another list's entry. */
  attach?: (handle: string) => Promise<void>;
}

/** A small, bare circled "+" trigger (CircleGlyphButton.tsx -- meant for a
 * SectionShell's header-row `action` slot, so "Add a note" is only its
 * tooltip/aria-label, not visible text) that opens a proper
 * dialog (Modal, not a Popover) titled "Adding <itemLabel>", with a
 * RecordPicker search box inside scoped to `pickerView`'s own tuned
 * simpleSearch -- the exact same buildExpr *and* placeholder copy
 * FilterBar's plain-text search mode already uses for that type (views.ts's
 * NOTE_VIEW/CITATION_VIEW/TAG_VIEW/MEDIA_VIEW all define one), so this
 * search behaves and reads identically to the search box on that type's own
 * list view. A plain Modal rather than a Popover: nesting a result list
 * inside a Popover's own floating/portal + outside-click-to-close handling
 * made picking a result unreliable (a click on a portaled option could
 * register as "outside the Popover" and close it before the pick
 * registered) -- a Modal has none of that ambiguity.
 *
 * Picking an item appends it to the displayed record's own `listField`
 * (refListApi.ts) and calls `onAttached` so the caller can refetch -- or,
 * with `onPick`, does whatever that caller needs instead (MapOverlaysSection.tsx's
 * move-instead-of-duplicate logic). `buildExpr`/`onCreateNew`/`createLabel`
 * are the same standard "the record picker also offers a create-new bridge"
 * shape as ObjectEditDialog's own reference fields (see
 * RefPickerField.tsx's SearchOrCreate) -- collapsed here into the one
 * trigger this app's Related Pane conventions expect, rather than that
 * component's separate "Select existing…" / "+ New X" pair. Reused by every
 * list-ref section (Notes/Citations/Tags/Media/Children/Events/
 * Associations/Repositories/MapOverlaysSection) -- gating on EditObject and
 * rendering nothing otherwise is this component's own job, not each call
 * site's, so a permission check can't be forgotten at any of them. See
 * SetFieldControl below for the singular-ref-field counterpart. */
export function AttachControl({
  targetView, targetHandle, pickerView, listField, buildEntry, itemLabel, onAttached,
  buildExpr, onPick, onCreateNew, createLabel, extraCreateActions, createType, createData, startName, createButtonLabel, attach,
}: AttachControlProps) {
  const [opened, setOpened] = useState(false);
  const draftStack = useDraftStackContext();
  if (!hasPermissions("EditObject")) return null;

  const createNew = onCreateNew ?? createViaDraft(
    draftStack, createType, createData, targetView.key,
    async (handle) => {
      if (attach) {
        await attach(handle);
      } else {
        const token = await getToken();
        await attachRefListEntry(token, targetView, targetHandle, listField, buildEntry ? buildEntry(handle) : handle);
      }
      onAttached?.();
    },
    startName,
  );

  async function defaultPick(item: QueryItem) {
    if (attach) {
      await attach(item.handle);
      onAttached?.();
      return;
    }
    const token = await getToken();
    const entry = buildEntry ? buildEntry(item.handle) : item.handle;
    await attachRefListEntry(token, targetView, targetHandle, listField, entry);
    onAttached?.();
  }

  async function handlePick(item: QueryItem) {
    setOpened(false);
    await (onPick ?? defaultPick)(item);
  }

  return (
    <>
      <CircleGlyphButton
        glyph="+"
        label={attachWords(itemLabel).add}
        onClick={() => setOpened(true)}
      />
      <Modal opened={opened} onClose={() => setOpened(false)} title={attachWords(itemLabel).adding} size="sm">
        <RecordPicker
          view={pickerView}
          searchField="gramps_id"
          placeholder={pickerView.simpleSearch?.placeholder ?? "Search…"}
          buildExpr={buildExpr ?? pickerView.simpleSearch?.buildExpr}
          renderLabel={(item) => pickerResultLabel(pickerView.key, item)}
          onPick={handlePick}
          confirmWithButton
          createLabel={createLabel ?? typeLabel(createType)}
          createButtonLabel={createButtonLabel}
          onCreateNew={createNew ? (query) => { setOpened(false); createNew(query); } : undefined}
          extraCreateActions={extraCreateActions?.map((action) => ({
            ...action,
            onClick: () => { setOpened(false); action.onClick(); },
          }))}
        />
      </Modal>
    </>
  );
}

interface SetFieldControlProps {
  /** The currently-displayed record's own view -- set PUTs back to *this*
   * object (via `targetHandle`), not the picked one. */
  targetView: ViewConfig;
  targetHandle: string;
  /** Which type's records this control searches -- PERSON_VIEW/PLACE_VIEW/
   * SOURCE_VIEW. */
  pickerView: ViewConfig;
  /** e.g. "father_handle"/"mother_handle"/"place"/"source_handle" -- a
   * *singular* ref field, overwritten wholesale (not appended to, unlike
   * AttachControl's listField). */
  field: string;
  /** e.g. "a father" / "a place" / "a source" -- builds both the trigger's
   * tooltip and the dialog's own heading, same convention as
   * AttachControl's itemLabel. */
  itemLabel: string;
  onSet: () => void;
  /** A bare "+" (tooltip-only wording) for a SectionShell header-row
   * `action` (Place/Source); omitted, it keeps its visible "+ Add a
   * father" text -- ParentsSection's father/mother slots sit *in* the
   * pair layout as placeholders, where the text says which slot is which. */
  iconOnly?: boolean;
  /** Same as AttachControl's: "Create <type>" in the picker, whose save
   * also sets `field` here to the new record. */
  createType?: DraftType;
  /** For `createType`: fields the new record starts with, e.g. a mother's
   * gender. */
  createData?: Record<string, unknown>;
  /** For creating a person: their guessed surname. */
  startName?: StartName;
  /** For a field that's already set and can't be empty (Citation's source):
   * a "Change…" button in place of the "+". The field keeps `current`
   * until another record is chosen. `title` names the button and dialog. */
  change?: { current: string; title: string };
}

/** AttachControl's counterpart for a *singular* ref field (Family's
 * father_handle/mother_handle, Event's place, Citation's source_handle)
 * instead of a list -- same "+" trigger -> Modal -> RecordPicker shape, but
 * picking an item calls setRefField (refListApi.ts) to overwrite the whole
 * field rather than attachRefListEntry's append. Rendered for an *empty*
 * slot, or with `change` for one that must stay filled. Any other occupied
 * slot shows a plain RefRow with its own "−" to clear it instead, same as
 * every list section shows existing rows above its own AttachControl. */
export function SetFieldControl({
  targetView, targetHandle, pickerView, field, itemLabel, onSet, iconOnly, createType, createData, startName, change,
}: SetFieldControlProps) {
  const [opened, setOpened] = useState(false);
  const draftStack = useDraftStackContext();
  if (!hasPermissions("EditObject")) return null;

  const createNew = createViaDraft(draftStack, createType, createData && (() => createData), targetView.key, async (handle) => {
    const token = await getToken();
    await setRefField(token, targetView, targetHandle, field, handle);
    onSet();
  }, startName);

  async function handlePick(item: QueryItem) {
    setOpened(false);
    if (item.handle === change?.current) return;
    const token = await getToken();
    await setRefField(token, targetView, targetHandle, field, item.handle);
    onSet();
  }

  return (
    <>
      {change ? (
        <ChangeButton label={change.title} onClick={() => setOpened(true)} />
      ) : (
        <CircleGlyphButton
          glyph="+"
          label={iconOnly ? attachWords(itemLabel).add : attachWords(itemLabel).set}
          textLabel={iconOnly ? undefined : attachWords(itemLabel).add}
          onClick={() => setOpened(true)}
        />
      )}
      <Modal opened={opened} onClose={() => setOpened(false)} title={change?.title ?? attachWords(itemLabel).setting} size="sm">
        <RecordPicker
          view={pickerView}
          searchField="gramps_id"
          placeholder={pickerView.simpleSearch?.placeholder ?? "Search…"}
          buildExpr={pickerView.simpleSearch?.buildExpr}
          renderLabel={(item) => pickerResultLabel(pickerView.key, item)}
          onPick={handlePick}
          confirmWithButton
          createLabel={typeLabel(createType)}
          onCreateNew={createNew ? (query) => { setOpened(false); createNew(query); } : undefined}
        />
      </Modal>
    </>
  );
}
