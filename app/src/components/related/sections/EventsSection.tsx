import { useState } from "react";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { sortByEventDate } from "../../../store/eventOrder";
import { zipRefs, type RawRef } from "../../../store/objectDetail";
import { detachRefListEntry } from "../../../store/refListApi";
import { EVENT_VIEW } from "../../../store/views";
import { AttachControl } from "../AttachControl";
import { RefEditDialog } from "../RefEditDialog";
import { summaryLine } from "../summary";
import { SectionShell, RefRow } from "./shared";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

import { thisOne, fromThis } from "../../../i18n/typePhrases";
/** EventBase.event_ref_list -- shared verbatim by Person and Family (both
 * mix in EventBase), each ref carrying its own role (Primary/Witness/...).
 * Add/remove live here (AttachControl, refListApi.ts), same as every other
 * list-with-metadata section -- a newly attached event defaults to role
 * "Primary". 🔗 on a row edits that entry's role (RefEditDialog), as on
 * the event's own Participants rows; clicking a row shows the reference's
 * own citations, notes and attributes in the Reference-detail pane
 * (RefOwnSection.tsx).
 *
 * Shown in date order (sortByEventDate), not stored order: new events are
 * always appended, so a baptism added after a death would otherwise list
 * after it. The stored event_ref_list is left as is. */
export function EventsSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const rows = sortByEventDate(zipRefs(detail.event_ref_list, detail.extended?.events));
  const canEdit = hasPermissions("EditObject");
  const [editingRef, setEditingRef] = useState<RawRef | null>(null);
  if (rows.length === 0 && !canEdit) return null;

  async function handleRemove(handle: string, target: unknown) {
    const summary = summaryLine("event", target) || thisOne("event");
    if (!(await confirmDialog(t("Remove {item} {from}? This does not delete the event itself.").replace("{item}", summary).replace("{from}", fromThis(view.key))))) return;
    const token = await getToken();
    await detachRefListEntry(token, view, detail.handle, "event_ref_list", handle);
    onRefetch?.();
  }

  return (
    <SectionShell
      label={t("Events")}
      action={canEdit && (
        <AttachControl
          targetView={view}
          targetHandle={detail.handle}
          pickerView={EVENT_VIEW}
          listField="event_ref_list"
          // Gramps' own default role: "Family" for a family's events.
          buildEntry={(handle) => ({ _class: "EventRef", ref: handle, role: view.key === "family" ? "Family" : "Primary" })}
          itemLabel="an event"
          createType="event"
          onAttached={() => onRefetch?.()}
        />
      )}
    >
      {rows.map(({ ref, target }) => (
        <RefRow
          key={ref.ref}
          type="event"
          handle={ref.ref}
          obj={target}
          refMeta={ref}
          refOwner={{ type: view.key, handle: detail.handle, listField: "event_ref_list", ref: ref.ref }}
          countTarget={target}
          onNavigate={onNavigate}
          onEdit={canEdit ? () => setEditingRef(ref) : undefined}
          onRemove={canEdit ? () => handleRemove(ref.ref, target) : undefined}
        />
      ))}
      {editingRef && (
        <RefEditDialog
          opened
          onClose={() => setEditingRef(null)}
          refType="event"
          view={view}
          objectHandle={detail.handle}
          listField="event_ref_list"
          targetHandle={editingRef.ref}
          refMeta={editingRef}
          onSaved={() => {
            setEditingRef(null);
            onRefetch?.();
          }}
        />
      )}
    </SectionShell>
  );
}
