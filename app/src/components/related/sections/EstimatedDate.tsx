import { useState } from "react";
import { Group, Popover, Text, Tooltip } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../../i18n/i18n";
import { estimateDate, estimateYears, storedOn, type EstimateYears } from "../../../store/lifeEstimate/attributes";
import { dateDays } from "../../../store/lifeEstimate/estimate";
import type { ObjectDetail, RawRef } from "../../../store/objectDetail";
import { formatDisplayDate } from "../../../store/placeIndex";
import classes from "../LifeInBrief.module.css";
import type { OnNavigate } from "../types";
import { EstimateReasons } from "./EstimateReasons";

export interface PlacedEstimate {
  what: "birth" | "death";
  date: GrampsDate;
  years: EstimateYears;
  /** Worked out from something private. */
  hidden: boolean;
  /** The row it goes before; the number of rows for the end. */
  index: number;
}

export const AFTER_DEATH = new Set(["Burial", "Cremation", "Probate"]);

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
    const years = estimateYears(estimates, what);
    if (!date || !years) return [];
    const burial = rows.findIndex((r) => AFTER_DEATH.has(eventOf(r)?.type ?? ""));
    const index = own >= 0 ? own + 1 : what === "birth" ? 0 : burial >= 0 ? burial : rows.length;
    return [{ what, date, years, index, hidden: estimates.some((e) => e.name.startsWith(what) && e.hidden) }];
  });
}

/** "Estimated birth: between 1885 and 1900". Clicking it says what each
 * year rests on, where that's been stored. */
export function EstimatedDate({ what, date, years, hidden, onNavigate }: PlacedEstimate & { onNavigate: OnNavigate }) {
  const [open, setOpen] = useState(false);
  const label = t("Worked out from their family's dates; not a recorded date");
  const text = `${what === "birth" ? t("Estimated birth") : t("Estimated death")}: ${formatDisplayDate(date)}`;
  const explained = !!(years.from?.why || years.to?.why);
  return (
    <Group gap={6} w="fit-content">
      <Popover opened={open} onChange={setOpen} position="bottom-start" withArrow shadow="md" width={360}>
        <Popover.Target>
          <Tooltip label={label} withArrow openDelay={300} disabled={open}>
            <Text size="md" c="dimmed" component="div">
              {explained ? <button type="button" className={classes.link} onClick={() => setOpen(!open)}>{text}</button> : text}
            </Text>
          </Tooltip>
        </Popover.Target>
        <Popover.Dropdown>
          <Text size="sm" mb={4}>{label}</Text>
          {open && <EstimateReasons what={what} years={years} onNavigate={onNavigate} />}
        </Popover.Dropdown>
      </Popover>
      {hidden && <Text component="span" size="sm">🔒</Text>}
    </Group>
  );
}
