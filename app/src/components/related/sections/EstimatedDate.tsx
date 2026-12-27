import { Group, Text, Tooltip } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../../i18n/i18n";
import { estimateDate, storedOn } from "../../../store/lifeEstimate/attributes";
import { dateDays } from "../../../store/lifeEstimate/estimate";
import type { ObjectDetail, RawRef } from "../../../store/objectDetail";
import { formatDisplayDate } from "../../../store/placeIndex";

export interface PlacedEstimate {
  what: "birth" | "death";
  date: GrampsDate;
  /** Worked out from something private. */
  hidden: boolean;
  /** The row it goes before; the number of rows for the end. */
  index: number;
}

const AFTER_DEATH = new Set(["Burial", "Cremation", "Probate"]);

/** The person's estimated birth and death (Tools > Estimate Birth and Death
 * Dates), for whichever has no recorded date, and where among the event
 * rows each goes: just after its own event if that's there without a date,
 * else first for a birth, and last (but before a burial) for a death. */
export function placeEstimates(detail: ObjectDetail, rows: readonly { ref: RawRef; target: unknown }[]): PlacedEstimate[] {
  const estimates = storedOn(detail.attribute_list);
  if (!estimates.length) return [];
  const refs = (detail.event_ref_list as RawRef[] | undefined) ?? [];
  const eventOf = (row: { target: unknown } | undefined) => row?.target as { type?: string; date?: GrampsDate | null } | null | undefined;
  return (["birth", "death"] as const).flatMap((what) => {
    const handle = refs[detail[`${what}_ref_index`] as number]?.ref;
    const own = handle ? rows.findIndex((r) => r.ref.ref === handle) : -1;
    const date = dateDays(eventOf(rows[own])?.date) ? null : estimateDate(estimates, what);
    if (!date) return [];
    const burial = rows.findIndex((r) => AFTER_DEATH.has(eventOf(r)?.type ?? ""));
    const index = own >= 0 ? own + 1 : what === "birth" ? 0 : burial >= 0 ? burial : rows.length;
    return [{ what, date, index, hidden: estimates.some((e) => e.name.startsWith(what) && e.hidden) }];
  });
}

/** "Estimated birth: between 1885 and 1900" */
export function EstimatedDate({ what, date, hidden }: PlacedEstimate) {
  return (
    <Tooltip label={t("Worked out from their family's dates; not a recorded date")} withArrow openDelay={300}>
      <Group gap={6} w="fit-content">
        <Text size="md" c="dimmed">
          {what === "birth" ? t("Estimated birth") : t("Estimated death")}: {formatDisplayDate(date)}
        </Text>
        {hidden && <Text component="span" size="sm">🔒</Text>}
      </Group>
    </Tooltip>
  );
}
