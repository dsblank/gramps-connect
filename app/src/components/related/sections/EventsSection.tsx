import { Fragment, useState } from "react";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { sortByEventDate } from "../../../store/eventOrder";
import { zipRefs, type RawRef } from "../../../store/objectDetail";
import { displayPlaceTitle } from "../../../store/placeIndex";
import { detachRefListEntry } from "../../../store/refListApi";
import { EVENT_VIEW } from "../../../store/views";
import { AttachControl } from "../AttachControl";
import { RefEditDialog } from "../RefEditDialog";
import { displayDate, summaryLine } from "../summary";
import { EstimatedDate, placeEstimates } from "./EstimatedDate";
import { KnownLiving, knownLiving, LivingConflict, livingConflict } from "./KnownLiving";
import { SectionShell, RefRow } from "./shared";
import { useSection } from "../useSection";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

import { thisOne, fromThis } from "../../../i18n/typePhrases";
/** The row's link: "Type: date, place" (#382), with "Type: place" for an
 * event without a date. The place is titled as the display settings say, as
 * of the event's date; until the Places cache can do that (or with automatic
 * titles off), `serverPlace`, the server's own title from the same
 * response. */
function eventLabel(target: unknown, serverPlace: string | undefined): string {
  const event = target as { place?: string; date?: GrampsDate | null } | null | undefined;
  const summary = summaryLine("event", target);
  const place = event?.place ? displayPlaceTitle(event.place, event.date) ?? serverPlace : "";
  if (!place) return summary;
  return `${summary}${displayDate(event?.date) ? ", " : ": "}${place}`;
}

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
 * after it. The stored event_ref_list is left as is.
 *
 * A person's estimated birth or death is listed where the missing event
 * would be, or under the event if it's there without a date.
 *
 */
export function EventsSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  // The profile's events are in stored order too: matched up before sorting.
  const profiles = detail.profile?.events as { place?: string }[] | undefined;
  const rows = sortByEventDate(
    zipRefs(detail.event_ref_list, detail.extended?.events).map((row, i) => ({ ...row, serverPlace: profiles?.[i]?.place })),
  );
  const canEdit = hasPermissions("EditObject");
  const section = useSection(view.key, "events");
  const [editingRef, setEditingRef] = useState<RawRef | null>(null);
  const estimates = view.key === "person" ? placeEstimates(detail, rows) : [];
  const living = view.key === "person" ? knownLiving(detail, rows) : null;
  const conflict = view.key === "person" ? livingConflict(detail, rows) : null;
  if (rows.length === 0 && estimates.length === 0 && !living && !conflict && !canEdit) return null;
  // A birth, then when they're known to have been living, then a death.
  const estimatesAt = (index: number) => {
    const shown = (what: string) => estimates.filter((e) => e.index === index && e.what === what).map((e) => <EstimatedDate key={e.what} {...e} onNavigate={onNavigate} />);
    return <>{shown("birth")}{living?.index === index && <KnownLiving living={living} onNavigate={onNavigate} />}{conflict?.index === index && <LivingConflict conflict={conflict} onNavigate={onNavigate} />}{shown("death")}</>;
  };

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
      // Estimates aren't events, so they aren't counted.
      {...section.shell(rows.length + estimates.length > 0 || !!living || !!conflict)}
      count={rows.length}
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
          onAttached={() => {
            section.show();
            onRefetch?.();
          }}
        />
      )}
    >
      {rows.map(({ ref, target, serverPlace }, i) => (
        <Fragment key={ref.ref}>
          {estimatesAt(i)}
          <RefRow
            type="event"
            handle={ref.ref}
            obj={target}
            label={eventLabel(target, serverPlace)}
            details={(target as { description?: string } | null | undefined)?.description?.trim()}
            refMeta={ref}
            refOwner={{ type: view.key, handle: detail.handle, listField: "event_ref_list", ref: ref.ref }}
            countTarget={target}
            onNavigate={onNavigate}
            onEdit={canEdit ? () => setEditingRef(ref) : undefined}
            onRemove={canEdit ? () => handleRemove(ref.ref, target) : undefined}
          />
        </Fragment>
      ))}
      {estimatesAt(rows.length)}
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
