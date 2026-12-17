import { useEffect, useState } from "react";
import { Anchor, Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { getToken, hasPermissions } from "../../auth/auth";
import { confirmDialog } from "../../store/confirmDialog";
import { fetchCitationsWithSources, type CitationWithSource } from "../../store/citationsApi";
import { fetchNoteRaw } from "../../store/notesApi";
import { fetchObjectsByHandle } from "../../store/objectsByHandle";
import { fetchPlainObject } from "../../store/objectsApi";
import type { RawRef, RefMeta } from "../../store/objectDetail";
import { updateRefListEntry } from "../../store/refListApi";
import { CITATION_VIEW, NOTE_VIEW, VIEWS } from "../../store/views";
import { AttachControl } from "./AttachControl";
import { CitationPasteDialog } from "./CitationPasteDialog";
import { RefEditDialog, type RefEditType } from "./RefEditDialog";
import { RefMetaRow } from "./RefBadges";
import { citationLabel } from "./sections/CitationsSection";
import { RefRow, SectionShell } from "./sections/shared";
import { summaryLine, summaryText } from "./summary";
import { CircleGlyphButton } from "../CircleGlyphButton";
import { AttributeListField, type Attribute, type AttributeOwner } from "../EmbeddedListFields";
import { MediaRegionDialog } from "./MediaRegionDialog";
import { MediaThumbnail } from "./MediaThumbnail";
import type { OnNavigate, RefOwner } from "./types";
import { t } from "../../i18n/i18n";

import { thisOne } from "../../i18n/typePhrases";
type SubList = "citation_list" | "note_list";
type Part = "citations" | "notes" | "attributes";

/** One end of the heading: the records it names, of one type. */
interface Named {
  type: string;
  handles: string[];
}

/** The kinds of reference this block handles, by the list they live in.
 * `named` picks the records the heading names, from the holding record and
 * the reference; `heading` words it; `parts` are what Gramps lets this kind
 * of reference carry. Adding a kind here (and passing `refOwner` from the
 * rows that show it) is all it takes. */
interface RefKind {
  /** What "Change" edits: RefEditDialog's type fields, or (media) the
   * selected region of an image. */
  change: RefEditType | "region";
  named: (holder: Record<string, unknown>, owner: RefOwner) => { first: Named; second: Named };
  /** Heading templates, translated whole: [with both, when `second` has
   * no one]. {first}/{second} become the names, in bold. */
  heading: () => [string, string];
  parts: Part[];
  /** Which custom attribute types the attribute editor suggests. */
  attributeOwner?: AttributeOwner;
}

function handleList(...values: unknown[]): string[] {
  return values.filter((h): h is string => typeof h === "string" && h !== "");
}

const KINDS: Record<string, RefKind> = {
  // A family's ChildRef: "<child> as a child of <father & mother>".
  child_ref_list: {
    change: "child",
    named: (holder, owner) => ({
      first: { type: "person", handles: [owner.ref] },
      second: { type: "person", handles: handleList(holder.father_handle, holder.mother_handle) },
    }),
    heading: () => [t("{first} as a child of {second}"), t("{first} as a child of this family")],
    parts: ["citations", "notes"],
  },
  // A person's PersonRef: "<person>'s association with <other>". Worded
  // without a direction: the description is free text, and people write
  // it either way round.
  person_ref_list: {
    change: "person",
    named: (_holder, owner) => ({
      first: { type: "person", handles: [owner.handle] },
      second: { type: "person", handles: [owner.ref] },
    }),
    heading: () => [t("{first}'s association with {second}"), t("{first}'s association")],
    parts: ["citations", "notes"],
  },
  // A person's or family's EventRef: "<person>'s part in <event>", its role
  // as the badge. Citations, notes and attributes (often "Age" at the
  // event, from a GEDCOM import).
  event_ref_list: {
    change: "event",
    named: (_holder, owner) => ({
      first: { type: owner.type, handles: [owner.handle] },
      second: { type: "event", handles: [owner.ref] },
    }),
    heading: () => [t("{first}'s part in {second}"), t("{first}'s part in this event")],
    parts: ["citations", "notes", "attributes"],
    attributeOwner: "event",
  },
  // Any record's MediaRef: "<record> in <photo or document>", with the
  // selected region as a thumbnail. Citations, notes and attributes all.
  media_list: {
    change: "region",
    named: (_holder, owner) => ({
      first: { type: owner.type, handles: [owner.handle] },
      second: { type: "media", handles: [owner.ref] },
    }),
    heading: () => [t("{first} in {second}"), t("{first} in this media")],
    parts: ["citations", "notes", "attributes"],
    attributeOwner: "media",
  },
};

/** Heading name for a record from fetchObjectsByHandle: people and
 * families from their profile (the user's name format, a family's
 * parents) and citations (their source), everything else from its own
 * fields (an event's type and date, a media's description). */
function nameOf(type: string, record: Record<string, unknown> & { profile?: Record<string, unknown> }): string {
  const fromProfile = type === "person" || type === "family" || type === "citation";
  return summaryText(type, fromProfile ? record.profile ?? record : record);
}

interface Loaded {
  entry: RawRef;
  /** For the heading, e.g. "<child> as a child of <parents>". */
  first: string;
  second: string;
  /** Media only: the referenced file's type, for the region thumbnail and
   * whether a region can be chosen at all (images only). */
  mime?: string;
  citations: CitationWithSource[];
  notes: Record<string, unknown>[];
}

function handlesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((h): h is string => typeof h === "string") : [];
}

/** Shown in the Reference-detail pane above a record reached through a
 * reference that carries citations, notes or attributes of its own (see
 * KINDS): a ChildRef (a family's Children row, or a person's Parents row),
 * a PersonRef (a person's Associations row, or the other person's
 * Referenced by row), an EventRef (a person's or family's Events row, or
 * the event's Participants row) or a MediaRef (a record's Media row, or
 * the record under Referenced by on the media's page). "Change" opens
 * RefEditDialog for the reference's own type (Birth/Adopted, the
 * association's description, the role), the same dialog as the row's 🔗
 * shortcut; for a MediaRef, "Change region" opens MediaRegionDialog, as
 * the row's ✂ does.
 *
 * In Gramps these belong to the relationship itself, not to either
 * record: e.g. the evidence that this person is this couple's child (and
 * whether by birth, adoption, ...).
 *
 * Reads the holding record fresh rather than trusting the clicked row's
 * `refMeta`, which may be stale, and re-reads it after each change. Each
 * add or remove is one GET+PUT of the holding record (updateRefListEntry),
 * so one undoable transaction in its History, the same as the record's own
 * Citations/Notes sections. */
export function RefOwnSection({ owner, refMeta, onNavigate, onChanged }: {
  owner: RefOwner;
  refMeta?: RefMeta;
  onNavigate: OnNavigate;
  /** After any change saved here -- see ReferenceDetail's onRefChanged. */
  onChanged?: () => void;
}) {
  const ownerView = VIEWS.find((v) => v.key === owner.type);
  const kind = KINDS[owner.listField];
  const [changing, setChanging] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [pasting, setPasting] = useState(false);
  const canEdit = hasPermissions("EditObject");
  const canCreate = canEdit && hasPermissions("AddObject");

  useEffect(() => {
    if (!ownerView || !kind) return;
    let cancelled = false;
    const controller = new AbortController();
    setError(null);
    (async () => {
      try {
        const token = await getToken();
        const obj = await fetchPlainObject(token, ownerView, owner.handle);
        const list = (obj[owner.listField] as RawRef[] | undefined) ?? [];
        const entry = list.find((e) => e.ref === owner.ref);
        if (!entry) throw new Error(t("This relationship no longer exists."));
        const citationHandles = handlesOf(entry.citation_list);
        const noteHandles = handlesOf(entry.note_list);
        const named = kind.named(obj, owner);
        const [firstRecords, secondRecords, citations, notes] = await Promise.all([
          fetchObjectsByHandle(token, named.first.type, named.first.handles),
          named.second.handles.length ? fetchObjectsByHandle(token, named.second.type, named.second.handles) : Promise.resolve(new Map()),
          citationHandles.length ? fetchCitationsWithSources(token, citationHandles, controller.signal) : Promise.resolve([]),
          // A private note this user can't see fails on its own; leave it out.
          Promise.all(noteHandles.map((h) => fetchNoteRaw(token, h).catch(() => null))),
        ]);
        if (cancelled) return;
        const byHandle = new Map(citations.map((c) => [c.handle, c]));
        const names = (side: Named, records: Map<string, Record<string, unknown>>) =>
          side.handles.filter((h) => records.has(h)).map((h) => nameOf(side.type, records.get(h)!)).join(" & ");
        setLoaded({
          entry,
          first: names(named.first, firstRecords),
          second: names(named.second, secondRecords),
          mime: named.second.type === "media" ? (secondRecords.get(owner.ref)?.mime as string | undefined) : undefined,
          citations: citationHandles.map((h) => byHandle.get(h)).filter((c): c is CitationWithSource => !!c),
          notes: notes.filter((n): n is Record<string, unknown> => !!n),
        });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [ownerView, kind, owner.handle, owner.listField, owner.ref, reload]);

  if (!ownerView || !kind) return null;
  const [withBoth, firstOnly] = kind.heading();

  // After any change saved here: re-read the link, and let the pane above
  // refresh the row that shows it.
  function saved() {
    setReload((n) => n + 1);
    onChanged?.();
  }

  async function change(field: SubList, update: (handles: string[]) => string[]) {
    const token = await getToken();
    await updateRefListEntry(token, ownerView!, owner.handle, owner.listField, owner.ref, (entry) => ({
      ...entry,
      [field]: update(handlesOf(entry[field])),
    }));
    saved();
  }

  async function add(field: SubList, handle: string) {
    try {
      await change(field, (list) => (list.includes(handle) ? list : [...list, handle]));
    } catch (e) {
      notifications.show({ color: "red", title: t("Couldn't add it to this relationship"), message: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }

  async function saveAttributes(items: Attribute[]) {
    const token = await getToken();
    await updateRefListEntry(token, ownerView!, owner.handle, owner.listField, owner.ref, (entry) => ({
      ...entry,
      attribute_list: items,
    }));
    saved();
  }

  async function remove(field: SubList, handle: string, summary: string, kind: string) {
    if (!(await confirmDialog((kind === "note" ? t("Remove {item} from this relationship? This does not delete the note itself.") : t("Remove {item} from this relationship? This does not delete the citation itself.")).replace("{item}", summary)))) return;
    try {
      await change(field, (list) => list.filter((h) => h !== handle));
    } catch (e) {
      notifications.show({ color: "red", title: t("Couldn't remove it from this relationship"), message: e instanceof Error ? e.message : String(e) });
    }
  }

  const entry = loaded?.entry ?? refMeta;

  return (
    <Stack gap="sm">
      {loaded && (
        <Text size="md">
          {/* The rows' 🔗 ("Edit relationship") marks this block as being
              about the link itself. A plain glyph, not a button: Change
              below is the control. */}
          <Text span aria-hidden mr={6}>🔗</Text>
          {(loaded.second ? withBoth : firstOnly).split(/(\{first\}|\{second\})/).map((part, i) =>
            part === "{first}" ? <Text span fw={700} key={i}>{loaded.first}</Text>
            : part === "{second}" ? <Text span fw={700} key={i}>{loaded.second}</Text>
            : part
          )}
        </Text>
      )}
      {(entry || (canEdit && loaded)) && (
        <Group gap="xs">
          {kind.change === "region" && loaded && (
            <MediaThumbnail handle={owner.ref} mime={loaded.mime} size={48} rect={loaded.entry.rect} zoomable />
          )}
          <RefMetaRow refMeta={entry} counts={false} />
          {canEdit && loaded && (kind.change !== "region" || loaded.mime?.startsWith("image/")) && (
            <Anchor component="button" type="button" size="sm" onClick={() => setChanging(true)}>
              {kind.change === "region" ? t("Change region") : t("Change")}
            </Anchor>
          )}
        </Group>
      )}
      {changing && loaded && kind.change === "region" && (
        <MediaRegionDialog
          opened
          handle={owner.ref}
          initialRect={loaded.entry.rect}
          onClose={() => setChanging(false)}
          onSave={async (rect) => {
            const token = await getToken();
            await updateRefListEntry(token, ownerView, owner.handle, owner.listField, owner.ref, (e) => ({ ...e, rect }));
            setChanging(false);
            saved();
          }}
        />
      )}
      {changing && loaded && kind.change !== "region" && (
        <RefEditDialog
          opened
          onClose={() => setChanging(false)}
          refType={kind.change}
          view={ownerView}
          objectHandle={owner.handle}
          listField={owner.listField}
          targetHandle={owner.ref}
          refMeta={loaded.entry}
          onSaved={() => {
            setChanging(false);
            saved();
          }}
        />
      )}
      {error ? (
        <Group gap="xs">
          <Text size="sm" c="red">{error}</Text>
          <Anchor component="button" type="button" size="sm" onClick={() => setReload((n) => n + 1)}>{t("Retry")}</Anchor>
        </Group>
      ) : !loaded ? (
        <Loader size="xs" />
      ) : (
        <>
          {kind.parts.includes("citations") && <SectionShell
            label={t("Citations for this relationship")}
            action={canEdit && (
              <>
                <AttachControl
                  targetView={ownerView}
                  targetHandle={owner.handle}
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
            )}
          >
            {loaded.citations.length === 0 && canEdit ? (
              <Text size="sm" c="dimmed">{t("Nothing yet says how we know this. Add a citation to show where it comes from.")}</Text>
            ) : loaded.citations.map((citation) => {
              const source = citation.extended?.source?.title;
              const label = citationLabel(citation);
              return (
                <RefRow
                  key={citation.handle}
                  type="citation"
                  handle={citation.handle}
                  obj={citation}
                  label={source ? `${source}: ${label}` : label}
                  onNavigate={onNavigate}
                  onRemove={canEdit ? () => remove("citation_list", citation.handle, summaryLine("citation", citation) || thisOne("citation"), "citation") : undefined}
                />
              );
            })}
          </SectionShell>}
          {kind.parts.includes("notes") && (loaded.notes.length > 0 || canEdit) && (
            <SectionShell
              label={t("Notes on this relationship")}
              action={canEdit && (
                <AttachControl
                  targetView={ownerView}
                  targetHandle={owner.handle}
                  pickerView={NOTE_VIEW}
                  listField="note_list"
                  itemLabel="a note"
                  createType="note"
                  attach={(handle) => add("note_list", handle)}
                />
              )}
            >
              {loaded.notes.map((note) => {
                const handle = note.handle as string;
                return (
                  <RefRow
                    key={handle}
                    type="note"
                    handle={handle}
                    obj={note}
                    onNavigate={onNavigate}
                    onRemove={canEdit ? () => remove("note_list", handle, summaryLine("note", note) || thisOne("note"), "note") : undefined}
                  />
                );
              })}
            </SectionShell>
          )}
          {kind.parts.includes("attributes") && (
            <RefAttributes
              items={(loaded.entry.attribute_list as Attribute[] | undefined) ?? []}
              canEdit={canEdit}
              owner={kind.attributeOwner ?? "event"}
              onSave={saveAttributes}
            />
          )}
        </>
      )}
    </Stack>
  );
}

/** A reference's own attribute_list (an EventRef's, e.g. "Age: 34" for
 * this person at this event, or a MediaRef's). Attributes are inline values, not records,
 * so there's nothing to pick: "+" / "✎" opens the same attribute editor
 * the full record forms use, and Save writes the whole list at once -- one
 * transaction however many rows changed. */
function RefAttributes({ items, canEdit, owner, onSave }: {
  items: Attribute[];
  canEdit: boolean;
  owner: AttributeOwner;
  onSave: (items: Attribute[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Attribute[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (items.length === 0 && !canEdit) return null;

  function open() {
    setError(null);
    setDraft(items.length ? items : [{ _class: "Attribute", type: "", value: "" }]);
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      // A row left with neither a type nor a value is dropped, not saved.
      await onSave(draft.filter((a) => (a.type ?? "").trim() || (a.value ?? "").trim()));
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionShell
      label={t("Attributes for this relationship")}
      action={canEdit && (
        <CircleGlyphButton
          glyph={items.length ? "✎" : "+"}
          label={items.length ? t("Edit attributes") : t("Add an attribute")}
          onClick={open}
        />
      )}
    >
      {items.map((attr, i) => (
        <Group key={i} gap={6}>
          <Text size="md" fw={500}>{attr.type}:</Text>
          <Text size="md">{attr.value}</Text>
          {attr.private && <Text component="span" size="sm">🔒</Text>}
        </Group>
      ))}
      {draft && (
        <Modal opened onClose={() => setDraft(null)} title={t("Attributes for this relationship")} size="lg">
          <Stack gap="sm">
            <AttributeListField owner={owner} items={draft} onChange={setDraft} />
            {error && <Text size="sm" c="red">{error}</Text>}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDraft(null)}>{t("Cancel")}</Button>
              <Button onClick={save} loading={saving}>{t("Save")}</Button>
            </Group>
          </Stack>
        </Modal>
      )}
    </SectionShell>
  );
}
