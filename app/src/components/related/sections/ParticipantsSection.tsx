import { useState } from "react";
import { Modal } from "@mantine/core";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { attachRefListEntry, detachRefListEntry } from "../../../store/refListApi";
import { FAMILY_VIEW, PERSON_VIEW, type ViewConfig } from "../../../store/views";
import { CircleGlyphButton } from "../../CircleGlyphButton";
import { RecordPicker } from "../../RecordPicker";
import { pickerResultLabel } from "../../RefPickerField";
import type { QueryItem } from "../../../store/api";
import { RefEditDialog } from "../RefEditDialog";
import { withAttributes } from "../participantAttributes";
import { summaryLine } from "../summary";
import { useSection } from "../useSection";
import { SectionShell, RefRow } from "./shared";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";
import { useDraftStackContext } from "../../../store/draftStackContext";
import type { DraftType } from "../../../store/draftStack";
import { attachWords, createViaDraft, typeLabel } from "../AttachControl";

import { thisOne } from "../../../i18n/typePhrases";
interface EditingParticipant {
  view: ViewConfig;
  objectHandle: string;
  role: string;
}

/** "+" for this section is a reverse write, same shape as FamiliesSection's
 * own AddFamilyControl -- the ref being added lives on the *picked*
 * person/family's own event_ref_list, not on this Event, so `eventHandle`
 * (the attach target) and `pickerView`/`itemLabel` (what's being searched)
 * are two different things, unlike AttachControl where they're the same
 * object. Defaults role to "Primary" for a person and "Family" for a
 * family, same as EventsSection's own forward-direction attach -- fixing
 * it after the fact is this section's existing edit icon (RefEditDialog
 * refType="event"), unchanged by this. "Create person/family" makes a new
 * one and, once saved, adds this event to it the same way. */
function AddParticipantControl({ pickerView, eventHandle, itemLabel, shortLabel, onAdded }: {
  pickerView: ViewConfig;
  eventHandle: string;
  itemLabel: string;
  /** Visible text next to the "+" -- this section's header has two of
   * them side by side (person/family), so unlike every other section's
   * bare "+" each needs a word to tell them apart. */
  shortLabel: string;
  onAdded: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const draftStack = useDraftStackContext();
  if (!hasPermissions("EditObject")) return null;

  async function addEventTo(handle: string) {
    const token = await getToken();
    await attachRefListEntry(token, pickerView, handle, "event_ref_list", {
      _class: "EventRef", ref: eventHandle, role: pickerView.key === "family" ? "Family" : "Primary",
    });
    onAdded();
  }

  async function handlePick(item: QueryItem) {
    setOpened(false);
    await addEventTo(item.handle);
  }

  const createType = pickerView.key as DraftType;
  const createNew = createViaDraft(draftStack, createType, undefined, "event", addEventTo);

  return (
    <>
      <CircleGlyphButton
        glyph="+"
        label={attachWords(itemLabel).add}
        textLabel={shortLabel}
        onClick={() => setOpened(true)}
      />
      <Modal opened={opened} onClose={() => setOpened(false)} title={attachWords(itemLabel).adding} size="sm">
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

/** Event has no forward reference to its participants at all -- only
 * Person/Family point *at* an Event via their own event_ref_list, so this
 * is a server-computed reverse lookup (profile=participants: "event
 * participants (people and families)"), the one piece plain backlinks
 * can't recover (generic backlinks don't carry which ref-list field or
 * role matched -- but this profile section does, participant by
 * participant). Editing a participant's role therefore has to patch the
 * *participant's own* event_ref_list, not this Event -- the reverse of
 * every other section's onEdit wiring, where `detail` already is the
 * record owning the ref. Add/remove (AddParticipantControl above,
 * detachRefListEntry below) follow the same reverse direction.
 *
 * Under each name is what's recorded about their part in the event (age,
 * occupation, ...), and people entered from a form are in the form's order
 * (participantAttributes.ts). */
export function ParticipantsSection({ view: ownView, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(ownView.key, "participants");
  const participants = (detail.profile as any)?.participants;
  const people = withAttributes(detail, "person", ((participants?.people as { person: { handle: string }; role: string }[] | undefined) ?? []).map((p) => ({ ...p, handle: p.person.handle })));
  const families = withAttributes(detail, "family", ((participants?.families as { family: { handle: string }; role: string }[] | undefined) ?? []).map((p) => ({ ...p, handle: p.family.handle })));
  const [editing, setEditing] = useState<EditingParticipant | null>(null);
  const canEdit = hasPermissions("EditObject");
  if (people.length === 0 && families.length === 0 && !canEdit) return null;

  async function handleRemove(view: ViewConfig, participantHandle: string, obj: unknown) {
    const summary = summaryLine(view.key, obj) || thisOne(view.key);
    if (!(await confirmDialog((view.key === "family" ? t("Remove {item} from this event? This does not delete the family itself.") : t("Remove {item} from this event? This does not delete the person themselves.")).replace("{item}", summary)))) return;
    const token = await getToken();
    await detachRefListEntry(token, view, participantHandle, "event_ref_list", detail.handle);
    onRefetch?.();
  }

  function added() {
    section.show();
    onRefetch?.();
  }

  return (
    <SectionShell
      {...section.shell(people.length + families.length)}
      label={t("Participants")}
      action={canEdit && (
        <>
          <AddParticipantControl
            pickerView={PERSON_VIEW}
            eventHandle={detail.handle}
            itemLabel="a person"
            shortLabel={t("Person")}
            onAdded={added}
          />
          <AddParticipantControl
            pickerView={FAMILY_VIEW}
            eventHandle={detail.handle}
            itemLabel="a family"
            shortLabel={t("Family")}
            onAdded={added}
          />
        </>
      )}
    >
      {people.map(({ person, role, attributes }, i) => (
        <RefRow
          key={`${person.handle} ${i}`}
          type="person"
          handle={person.handle}
          obj={person}
          details={attributes}
          refMeta={{ role }}
          refOwner={{ type: "person", handle: person.handle, listField: "event_ref_list", ref: detail.handle }}
          onNavigate={onNavigate}
          onEdit={canEdit ? () => setEditing({ view: PERSON_VIEW, objectHandle: person.handle, role }) : undefined}
          onRemove={canEdit ? () => handleRemove(PERSON_VIEW, person.handle, person) : undefined}
        />
      ))}
      {families.map(({ family, role, attributes }, i) => (
        <RefRow
          key={`${family.handle} ${i}`}
          type="family"
          handle={family.handle}
          obj={family}
          details={attributes}
          refMeta={{ role }}
          refOwner={{ type: "family", handle: family.handle, listField: "event_ref_list", ref: detail.handle }}
          onNavigate={onNavigate}
          onEdit={canEdit ? () => setEditing({ view: FAMILY_VIEW, objectHandle: family.handle, role }) : undefined}
          onRemove={canEdit ? () => handleRemove(FAMILY_VIEW, family.handle, family) : undefined}
        />
      ))}
      {editing && (
        <RefEditDialog
          opened
          onClose={() => setEditing(null)}
          refType="event"
          view={editing.view}
          objectHandle={editing.objectHandle}
          listField="event_ref_list"
          targetHandle={detail.handle}
          refMeta={{ role: editing.role }}
          onSaved={() => {
            setEditing(null);
            onRefetch?.();
          }}
        />
      )}
    </SectionShell>
  );
}
