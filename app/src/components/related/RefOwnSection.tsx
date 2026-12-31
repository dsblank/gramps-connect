import { useEffect, useState } from "react";
import { Anchor, Group, Loader, Stack, Text } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { fetchCitationsWithSources, type CitationWithSource } from "../../store/citationsApi";
import { fetchNoteRaw } from "../../store/notesApi";
import { fetchObjectsByHandle } from "../../store/objectsByHandle";
import { fetchPlainObject } from "../../store/objectsApi";
import type { RawRef, RefMeta } from "../../store/objectDetail";
import { VIEWS } from "../../store/views";
import { RefEditDialog, type RefEditType } from "./RefEditDialog";
import { RefMetaRow } from "./RefBadges";
import { citationLabel } from "./sections/CitationsSection";
import { useSection } from "./useSection";
import { RefRow, SectionShell } from "./sections/shared";
import { summaryText } from "./summary";
import type { Attribute } from "../EmbeddedListFields";
import { MediaThumbnail } from "./MediaThumbnail";
import type { OnNavigate, RefOwner } from "./types";
import { t } from "../../i18n/i18n";

/** One end of the heading: the records it names, of one type. */
interface Named {
  type: string;
  handles: string[];
}

/** The kinds of reference this block handles, by the list they live in.
 * `named` picks the records the heading names, from the holding record and
 * the reference; `heading` words it. What each kind may carry (citations,
 * notes, attributes) is RefEditDialog's PARTS. Adding a kind here (and
 * passing `refOwner` from the rows that show it) is all it takes. */
interface RefKind {
  /** Which RefEditDialog "Edit relationship" opens. */
  change: RefEditType;
  named: (holder: Record<string, unknown>, owner: RefOwner) => { first: Named; second: Named };
  /** Heading templates, translated whole: [with both, when `second` has
   * no one]. {first}/{second} become the names, in bold. */
  heading: () => [string, string];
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
  },
  // Any record's MediaRef: "<record> in <photo or document>", with the
  // selected region as a thumbnail. Citations, notes and attributes all.
  media_list: {
    change: "media",
    named: (_holder, owner) => ({
      first: { type: owner.type, handles: [owner.handle] },
      second: { type: "media", handles: [owner.ref] },
    }),
    heading: () => [t("{first} in {second}"), t("{first} in this media")],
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
 * the record under Referenced by on the media's page).
 *
 * In Gramps these belong to the relationship itself, not to either
 * record: e.g. the evidence that this person is this couple's child (and
 * whether by birth, adoption, ...).
 *
 * Kept short: a heading naming what the link connects, its type (role,
 * Birth/Adopted, ...) and "Edit relationship", then only the citations,
 * notes and attributes the link actually has. Most links have none (an
 * event's sources are usually on the Event), so an empty link costs one
 * line above the record. Everything is edited in RefEditDialog -- the type
 * and its supporting evidence together, saved as one transaction -- the
 * same dialog as the row's 🔗 shortcut.
 *
 * Reads the holding record fresh rather than trusting the clicked row's
 * `refMeta`, which may be stale, and re-reads it after each change. */
export function RefOwnSection({ owner, refMeta, gallery, onNavigate, onChanged }: {
  owner: RefOwner;
  refMeta?: RefMeta;
  /** For a photo: the record's photos (see OnNavigate). */
  gallery?: string[];
  onNavigate: OnNavigate;
  /** After any change saved here -- see ReferenceDetail's onRefChanged. */
  onChanged?: () => void;
}) {
  const ownerView = VIEWS.find((v) => v.key === owner.type);
  const kind = KINDS[owner.listField];
  const citationsSection = useSection(owner.type, "relationshipCitations");
  const notesSection = useSection(owner.type, "relationshipNotes");
  const attributesSection = useSection(owner.type, "relationshipAttributes");
  const [editing, setEditing] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const canEdit = hasPermissions("EditObject");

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

  const entry = loaded?.entry ?? refMeta;
  const attributes = (loaded?.entry.attribute_list as Attribute[] | undefined) ?? [];
  const heading = loaded && (
    <>
      {/* The rows' 🔗 ("Edit relationship") marks this block as being
          about the link itself. A plain glyph, not a button: "Edit
          relationship" below is the control. */}
      <Text span aria-hidden mr={6}>🔗</Text>
      {(loaded.second ? withBoth : firstOnly).split(/(\{first\}|\{second\})/).map((part, i) =>
        part === "{first}" ? <Text span fw={700} key={i}>{loaded.first}</Text>
        : part === "{second}" ? <Text span fw={700} key={i}>{loaded.second}</Text>
        : part
      )}
    </>
  );

  return (
    <Stack gap="sm">
      {heading && <Text size="md">{heading}</Text>}
      {(entry || (canEdit && loaded)) && (
        <Group gap="xs">
          {kind.change === "media" && loaded && (
            <MediaThumbnail handle={owner.ref} mime={loaded.mime} size={48} rect={loaded.entry.rect} zoomable gallery={gallery} />
          )}
          <RefMetaRow refMeta={entry} counts={false} />
          {canEdit && loaded && (
            <Anchor component="button" type="button" size="sm" onClick={() => setEditing(true)}>
              {t("Edit relationship")}
            </Anchor>
          )}
        </Group>
      )}
      {editing && loaded && (
        <RefEditDialog
          opened
          onClose={() => setEditing(false)}
          refType={kind.change}
          view={ownerView}
          objectHandle={owner.handle}
          listField={owner.listField}
          targetHandle={owner.ref}
          refMeta={loaded.entry}
          mime={loaded.mime}
          heading={heading}
          onSaved={() => {
            setEditing(false);
            setReload((n) => n + 1);
            onChanged?.();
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
          {loaded.citations.length > 0 && (
            <SectionShell label={t("Citations for this relationship")} {...citationsSection.shell(loaded.citations.length)}>
              {loaded.citations.map((citation) => {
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
                  />
                );
              })}
            </SectionShell>
          )}
          {loaded.notes.length > 0 && (
            <SectionShell label={t("Notes on this relationship")} {...notesSection.shell(loaded.notes.length)}>
              {loaded.notes.map((note) => (
                <RefRow key={note.handle as string} type="note" handle={note.handle as string} obj={note} onNavigate={onNavigate} />
              ))}
            </SectionShell>
          )}
          {attributes.length > 0 && (
            <SectionShell label={t("Attributes for this relationship")} {...attributesSection.shell(attributes.length)}>
              {attributes.map((attr, i) => (
                <Group key={i} gap={6}>
                  <Text size="md" fw={500}>{attr.type}:</Text>
                  <Text size="md">{attr.value}</Text>
                  {attr.private && <Text component="span" size="sm">🔒</Text>}
                </Group>
              ))}
            </SectionShell>
          )}
        </>
      )}
    </Stack>
  );
}
