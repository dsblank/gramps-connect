import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Anchor, Button, Group, Loader, Modal, Select, Stack, Text, TextInput } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { confirmDialog } from "../../store/confirmDialog";
import { fetchCitationsWithSources, type CitationWithSource } from "../../store/citationsApi";
import { fetchNoteRaw } from "../../store/notesApi";
import { fetchPlainObject } from "../../store/objectsApi";
import type { RefMeta } from "../../store/objectDetail";
import { updateRefListEntry } from "../../store/refListApi";
import { CITATION_VIEW, NOTE_VIEW, type ViewConfig } from "../../store/views";
import { AttachControl } from "./AttachControl";
import { CitationPasteDialog } from "./CitationPasteDialog";
import { citationLabel } from "./sections/CitationsSection";
import { RefRow, SectionShell } from "./sections/shared";
import { MediaRegionDialog } from "./MediaRegionDialog";
import { MediaThumbnail } from "./MediaThumbnail";
import { AttributeListField, type Attribute, type AttributeOwner } from "../EmbeddedListFields";
import { t, N_ } from "../../i18n/i18n";

// ChildRefType/EventRoleType/SourceMediaType built-ins (gramps/gen/lib/
// childreftype.py, eventroletype.py, srcmediatype.py) as plain English
// strings, "Custom" excluded -- same fix_object_dict()-on-save convention
// FamilyEditDialog's REL_TYPE_OPTIONS doc comment already explains for
// FamilyRelType, applied here to a *ref's* own frel/mrel/role/media_type
// instead of a whole object's type.
// Exported for FamilyEditDialog.tsx's own "add child" Selects (set frel/mrel
// up front, rather than only after the fact via this dialog) -- same
// built-in values, no reason to duplicate the list for a second "new
// ChildRef" spot rather than an "edit an existing one" dialog.
export const CHILD_REL_OPTIONS = ["Birth", "Adopted", "Stepchild", "Sponsored", "Foster", "Unknown"];
// Exported for RefPickerField.tsx's own EventsField (the per-row Role
// select in the Person/Family editors) -- same built-in values, no reason
// to keep a second copy of the list.
export const EVENT_ROLE_OPTIONS = [
  "Primary", "Clergy", "Celebrant", "Aide", "Bride", "Groom", "Witness", "Family",
  "Informant", "Godparent", "Father", "Mother", "Parent", "Child", "Multiple birth",
  "Friend", "Neighbor", "Officiator",
];
const REPO_MEDIA_TYPE_OPTIONS = [
  "Audio", "Book", "Card", "Electronic", "Fiche", "Film", "Magazine", "Manuscript",
  "Map", "Newspaper", "Photo", "Tombstone", "Video",
];

export type RefEditType = "child" | "event" | "person" | "repo" | "media";

const TITLES: Record<RefEditType, string> = {
  child: N_("Edit child relationship"),
  event: N_("Edit role"),
  person: N_("Edit association"),
  repo: N_("Edit repository reference"),
  media: N_("Edit relationship"),
};

type Part = "citations" | "notes" | "attributes";

/** What each kind of reference may carry besides its own type fields, as
 * Gramps' data model allows: ChildRef and PersonRef have citations and
 * notes, EventRef and MediaRef attributes too. A RepoRef's notes aren't
 * offered (none of this app's lists show them). */
const PARTS: Record<RefEditType, Part[]> = {
  child: ["citations", "notes"],
  person: ["citations", "notes"],
  event: ["citations", "notes", "attributes"],
  media: ["citations", "notes", "attributes"],
  repo: [],
};

const ATTRIBUTE_OWNER: Partial<Record<RefEditType, AttributeOwner>> = { event: "event", media: "media" };

function handlesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((h): h is string => typeof h === "string") : [];
}

function sameList(a: unknown[], b: unknown[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The reference's fields this dialog edits, as loaded and as changed. */
interface Fields {
  frel: string;
  mrel: string;
  role: string;
  rel: string;
  call_number: string;
  media_type: string;
  rect: number[] | null;
  citation_list: string[];
  note_list: string[];
  attribute_list: Attribute[];
}

function fieldsOf(entry: RefMeta): Fields {
  return {
    frel: entry.frel ?? "",
    mrel: entry.mrel ?? "",
    role: entry.role ?? "",
    rel: entry.rel ?? "",
    call_number: entry.call_number ?? "",
    media_type: entry.media_type ?? "",
    rect: entry.rect && entry.rect.length === 4 ? entry.rect : null,
    citation_list: handlesOf(entry.citation_list),
    note_list: handlesOf(entry.note_list),
    attribute_list: (entry.attribute_list as Attribute[] | undefined) ?? [],
  };
}

/** The fields `refType` edits that differ from `before`, ready to merge
 * onto the stored entry -- only those, so a field someone else changed
 * meanwhile, and this dialog didn't touch, is kept. */
function changesOf(refType: RefEditType, before: Fields, after: Fields): Record<string, unknown> {
  const own: (keyof Fields)[] =
    refType === "child" ? ["frel", "mrel"] :
    refType === "event" ? ["role"] :
    refType === "person" ? ["rel"] :
    refType === "repo" ? ["call_number", "media_type"] :
    ["rect"];
  const keys: (keyof Fields)[] = [...own];
  if (PARTS[refType].includes("citations")) keys.push("citation_list");
  if (PARTS[refType].includes("notes")) keys.push("note_list");
  if (PARTS[refType].includes("attributes")) keys.push("attribute_list");
  const patch: Record<string, unknown> = {};
  for (const key of keys) {
    const a = before[key];
    const b = after[key];
    const same = Array.isArray(a) || Array.isArray(b) || a === null || b === null
      ? sameList((a ?? []) as unknown[], (b ?? []) as unknown[])
      : a === b;
    if (same) continue;
    patch[key] = b;
  }
  return patch;
}

interface RefEditDialogProps {
  opened: boolean;
  onClose: () => void;
  refType: RefEditType;
  /** Whose listField is being patched -- the record that owns the ref
   * struct. For most sections this is the section's own `detail`, but
   * ParticipantsSection's rows are a reverse lookup (see its own doc
   * comment): the ref actually lives on the *participant's* own
   * event_ref_list, so that section passes the participant's own
   * view/handle here instead of the Event's. */
  view: ViewConfig;
  objectHandle: string;
  listField: string;
  /** The `ref` handle identifying which entry of `objectHandle`'s
   * `listField` to patch. */
  targetHandle: string;
  /** What the row showed, used only until the entry itself is read. */
  refMeta: RefMeta;
  /** Media only: the file's type -- a region can be chosen on images only. */
  mime?: string;
  /** What the reference connects, e.g. "Jane Anderson's part in Birth: 17
   * Jun 1904", shown above the fields. */
  heading?: ReactNode;
  onSaved: () => void;
}

/** Edits one reference -- the link from a record to another, such as a
 * person's part in an event or a child's place in a family -- as a whole:
 * its own type fields (frel/mrel, role, association, call number and media
 * type, a photo's region) together with the citations, notes and
 * attributes Gramps lets that kind of link carry (PARTS). Everything about
 * the link is in one place, the way Gramps' own reference editors keep it,
 * and the Reference-detail pane only lists what a link already has
 * (RefOwnSection.tsx).
 *
 * Reads the entry fresh when it opens (a row's `refMeta` may be stale, or,
 * from ParticipantsSection, only the role), keeps every change here until
 * Save, and then writes only the fields that changed, in one GET+PUT of the
 * holding record: one undoable transaction for the whole edit. A citation
 * or note created from here ("Create…", "Paste a citation…") is saved as a
 * record of its own when its editor saves -- only adding it to this link
 * waits for Save. Mounted fresh each time it opens, so its state always
 * starts from the entry as stored. */
export function RefEditDialog({
  opened, onClose, refType, view, objectHandle, listField, targetHandle, refMeta, mime, heading, onSaved,
}: RefEditDialogProps) {
  const parts = PARTS[refType];
  const [before, setBefore] = useState<Fields | null>(null);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(refMeta));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [citations, setCitations] = useState<Map<string, CitationWithSource>>(new Map());
  const [notes, setNotes] = useState<Map<string, Record<string, unknown>>>(new Map());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [choosingRegion, setChoosingRegion] = useState(false);
  const canCreate = hasPermissions("AddObject");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getToken();
        const obj = await fetchPlainObject(token, view, objectHandle);
        const list = (obj[listField] as RefMeta[] | undefined) ?? [];
        const entry = list.find((e) => (e as { ref?: string }).ref === targetHandle);
        if (!entry) throw new Error(t("This relationship no longer exists."));
        const loaded = fieldsOf(entry);
        const [cits, nts] = await Promise.all([
          parts.includes("citations") && loaded.citation_list.length
            ? fetchCitationsWithSources(token, loaded.citation_list) : Promise.resolve([]),
          // A private note this user can't see fails on its own; leave it out.
          parts.includes("notes")
            ? Promise.all(loaded.note_list.map((h) => fetchNoteRaw(token, h).catch(() => null))) : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setCitations(new Map(cits.map((c) => [c.handle, c])));
        setNotes(new Map(nts.filter((n): n is Record<string, unknown> => !!n).map((n) => [n.handle as string, n])));
        setBefore(loaded);
        setFields(loaded);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, objectHandle, listField, targetHandle, parts]);

  function set(patch: Partial<Fields>) {
    setFields((f) => ({ ...f, ...patch }));
  }

  /** A picked or newly created citation or note: shown here at once, added
   * to the link on Save. */
  async function add(field: "citation_list" | "note_list", handle: string) {
    const token = await getToken();
    if (field === "citation_list") {
      const [citation] = await fetchCitationsWithSources(token, [handle]);
      if (citation) setCitations((m) => new Map(m).set(handle, citation));
    } else {
      const note = await fetchNoteRaw(token, handle).catch(() => null);
      if (note) setNotes((m) => new Map(m).set(handle, note));
    }
    setFields((f) => (f[field].includes(handle) ? f : { ...f, [field]: [...f[field], handle] }));
  }

  function removeFrom(field: "citation_list" | "note_list", handle: string) {
    setFields((f) => ({ ...f, [field]: f[field].filter((h) => h !== handle) }));
  }

  const patch = before ? changesOf(refType, before, fields) : {};
  const changed = Object.keys(patch).length > 0;

  async function cancel() {
    if (changed && !(await confirmDialog(t("Discard your changes? What you've changed here will be lost."), N_("Discard"), { cancelLabel: N_("Keep editing") }))) return;
    onClose();
  }

  async function handleSave() {
    if (!changed) {
      onClose();
      return;
    }
    // A row left with neither a type nor a value is dropped, not saved.
    if (patch.attribute_list) {
      patch.attribute_list = (patch.attribute_list as Attribute[]).filter((a) => (a.type ?? "").trim() || (a.value ?? "").trim());
    }
    setSaving(true);
    setSaveError(null);
    try {
      const token = await getToken();
      await updateRefListEntry(token, view, objectHandle, listField, targetHandle, (entry) => ({ ...entry, ...patch }));
      onSaved();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const ready = before !== null;

  // Escape closes this dialog only when it's the one in use. Mantine's own
  // Escape handling listens on the window, so Escape in a picker or editor
  // opened from here (portaled outside this dialog) would close both.
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      if (rootRef.current?.contains(document.activeElement)) void cancelRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Modal ref={rootRef} opened={opened} onClose={cancel} closeOnEscape={false} title={t(TITLES[refType])} size={parts.length ? "lg" : "sm"}>
      <Stack gap="sm">
        {heading && <Text size="md">{heading}</Text>}
        {loadError ? (
          <Alert color="red">{loadError}</Alert>
        ) : !ready ? (
          <Loader size="sm" />
        ) : (
          <>
            {refType === "child" && (
              <>
                <Select
                  label={t("Relationship to father")}
                  data={CHILD_REL_OPTIONS.map((v) => ({ value: v, label: t(v) }))}
                  value={fields.frel || null}
                  onChange={(next) => set({ frel: next ?? "" })}
                />
                <Select
                  label={t("Relationship to mother")}
                  data={CHILD_REL_OPTIONS.map((v) => ({ value: v, label: t(v) }))}
                  value={fields.mrel || null}
                  onChange={(next) => set({ mrel: next ?? "" })}
                />
              </>
            )}
            {refType === "event" && (
              <Select
                label={t("Role")}
                data={EVENT_ROLE_OPTIONS.map((v) => ({ value: v, label: t(v) }))}
                value={fields.role || null}
                onChange={(next) => set({ role: next ?? "" })}
              />
            )}
            {refType === "person" && (
              <TextInput
                label={t("Relationship")}
                placeholder={t("e.g. Godfather")}
                value={fields.rel}
                onChange={(e) => set({ rel: e.currentTarget.value })}
              />
            )}
            {refType === "repo" && (
              <>
                <TextInput
                  label={t("Call number")}
                  value={fields.call_number}
                  onChange={(e) => set({ call_number: e.currentTarget.value })}
                />
                <Select
                  label={t("Media type")}
                  data={REPO_MEDIA_TYPE_OPTIONS.map((v) => ({ value: v, label: t(v) }))}
                  value={fields.media_type || null}
                  onChange={(next) => set({ media_type: next ?? "" })}
                />
              </>
            )}
            {refType === "media" && mime?.startsWith("image/") && (
              <Group gap="xs">
                <MediaThumbnail handle={targetHandle} mime={mime} size={64} rect={fields.rect ?? undefined} zoomable />
                <Anchor component="button" type="button" size="sm" onClick={() => setChoosingRegion(true)}>
                  {t("Change region")}
                </Anchor>
              </Group>
            )}
            {choosingRegion && (
              <MediaRegionDialog
                opened
                handle={targetHandle}
                initialRect={fields.rect}
                onClose={() => setChoosingRegion(false)}
                onSave={(rect) => {
                  set({ rect });
                  setChoosingRegion(false);
                }}
              />
            )}
            {parts.includes("citations") && (
              <SectionShell
                label={t("Citations for this relationship")}
                action={
                  <>
                    <AttachControl
                      targetView={view}
                      targetHandle={objectHandle}
                      pickerView={CITATION_VIEW}
                      listField="citation_list"
                      itemLabel="a citation"
                      createType="citation"
                      attach={(handle) => add("citation_list", handle)}
                      extraCreateAction={canCreate ? { label: t("Paste a citation…"), glyph: "❝", onClick: () => setPasting(true) } : undefined}
                    />
                    {canCreate && (
                      <CitationPasteDialog
                        opened={pasting}
                        onClose={() => setPasting(false)}
                        afterSave={{
                          run: (handle) => add("citation_list", handle),
                          failureTitle: t("Saved, but couldn't add it to this relationship."),
                        }}
                      />
                    )}
                  </>
                }
              >
                {fields.citation_list.map((handle) => {
                  const citation = citations.get(handle);
                  if (!citation) return null;
                  const source = citation.extended?.source?.title;
                  const label = citationLabel(citation);
                  return (
                    <RefRow
                      key={handle}
                      type="citation"
                      handle={handle}
                      obj={citation}
                      label={source ? `${source}: ${label}` : label}
                      onNavigate={() => {}}
                      onClick={() => {}}
                      onRemove={() => removeFrom("citation_list", handle)}
                    />
                  );
                })}
              </SectionShell>
            )}
            {parts.includes("notes") && (
              <SectionShell
                label={t("Notes on this relationship")}
                action={
                  <AttachControl
                    targetView={view}
                    targetHandle={objectHandle}
                    pickerView={NOTE_VIEW}
                    listField="note_list"
                    itemLabel="a note"
                    createType="note"
                    attach={(handle) => add("note_list", handle)}
                  />
                }
              >
                {fields.note_list.map((handle) => {
                  const note = notes.get(handle);
                  if (!note) return null;
                  return (
                    <RefRow
                      key={handle}
                      type="note"
                      handle={handle}
                      obj={note}
                      onNavigate={() => {}}
                      onClick={() => {}}
                      onRemove={() => removeFrom("note_list", handle)}
                    />
                  );
                })}
              </SectionShell>
            )}
            {parts.includes("attributes") && (
              <AttributeListField
                owner={ATTRIBUTE_OWNER[refType] ?? "event"}
                items={fields.attribute_list}
                onChange={(items) => set({ attribute_list: items })}
              />
            )}
          </>
        )}
        {saveError && <Text size="sm" c="red">{saveError}</Text>}
        <Group justify="flex-end">
          <Button variant="default" onClick={cancel}>{t("Cancel")}</Button>
          <Button onClick={handleSave} loading={saving} disabled={!ready}>{t("Save")}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
