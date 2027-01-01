// "Known to be living: 12 Mar 1923 (The Gazette, p. 4)": the latest day
// someone without a recorded death was certainly living, when that comes
// from somewhere other than their own events, which are listed anyway.
// Worded so it never suggests they died then (#432). And where a citation
// says they had died by then or earlier, a line saying the two disagree.
import { useEffect, useState, type ReactNode } from "react";
import { Group, Text } from "@mantine/core";
import { gregorianYmd, Modifier, type GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../../i18n/i18n";
import { tNodes } from "../../../i18n/tNodes";
import { conflictOn, readReason, storedOn, type Reason } from "../../../store/lifeEstimate/attributes";
import { dateDays } from "../../../store/lifeEstimate/estimate";
import type { ObjectDetail, RawRef } from "../../../store/objectDetail";
import { formatDisplayDate } from "../../../store/placeIndex";
import classes from "../LifeInBrief.module.css";
import type { OnNavigate } from "../types";
import { AFTER_DEATH } from "./EstimatedDate";
import { keyOf, loadReasonSources, type ReasonSource } from "./reasonSources";

export interface Living {
  reason: Reason;
  /** The day number stored. */
  day: number;
  hidden: boolean;
  /** The event row it goes before; the number of rows for the end. */
  index: number;
}

const SHOWS_LIVING = new Set<Reason["rule"]>(["alive", "marriage", "child's birth"]);

type Rows = readonly { ref: RawRef; target: unknown }[];

/** The row these lines go before, or null for someone with a dated death or
 * burial: that says enough. */
function placeOf(detail: ObjectDetail, rows: Rows): number | null {
  const died = (detail.event_ref_list as RawRef[] | undefined)?.[detail.death_ref_index as number]?.ref;
  const ends = rows.map((r) => r.ref.ref === died || AFTER_DEATH.has((r.target as { type?: string } | null)?.type ?? ""));
  if (rows.some((r, i) => ends[i] && dateDays((r.target as { date?: GrampsDate | null } | null)?.date))) return null;
  const index = ends.indexOf(true);
  return index < 0 ? rows.length : index;
}

/** Null for someone with a dated death or burial, or nothing to tell. */
export function knownLiving(detail: ObjectDetail, rows: Rows): Living | null {
  const min = storedOn(detail.attribute_list).find((e) => e.name === "death_est_min");
  const reason = readReason(min?.why);
  if (!min || !reason?.handle || !SHOWS_LIVING.has(reason.rule)) return null;
  const index = placeOf(detail, rows);
  return index === null ? null : { reason, day: Number(min.value), hidden: min.hidden, index };
}

export type Disagreement = NonNullable<ReturnType<typeof conflictOn>> & { index: number };

export function livingConflict(detail: ObjectDetail, rows: Rows): Disagreement | null {
  const conflict = conflictOn(storedOn(detail.attribute_list));
  const index = conflict && placeOf(detail, rows);
  return conflict && index !== null ? { ...conflict, index } : null;
}

/** When, in words. A child's birth only when it's recorded: an estimated
 * one shows nothing for certain. By the day stored, since a father is only
 * known to have been living nine months before. */
function whenOf({ reason, day }: Living, source: ReasonSource): string {
  const { date } = source;
  if (reason.rule !== "child's birth") return formatDisplayDate(date);
  const days = dateDays(date);
  if (!days || date!.modifier !== Modifier.NONE || date!.quality || Math.abs(days.min - day) > 300) return "";
  return String(gregorianYmd(day)[0]);
}

/** The records some reasons name, by keyOf(); null until they're loaded. */
function useSources(reasons: Reason[]): Map<string, ReasonSource> | null {
  const [found, setFound] = useState<Map<string, ReasonSource> | null>(null);
  const key = JSON.stringify(reasons);
  useEffect(() => {
    const stop = new AbortController();
    setFound(null);
    loadReasonSources(JSON.parse(key) as Reason[], stop.signal).then(setFound, () => {});
    return () => stop.abort();
  }, [key]);
  return found;
}

function SourceLink({ reason, source, onNavigate }: { reason: Reason; source: ReasonSource; onNavigate: OnNavigate }) {
  const link = (
    <button type="button" className={classes.link} onClick={() => onNavigate(reason.type!, reason.handle!)}>
      {reason.type === "event" && source.type ? t(source.type) : source.name}
    </button>
  );
  return reason.rule === "child's birth" ? tNodes("birth of {person}", { person: link }) : link;
}

function Line({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <Group gap={6} w="fit-content">
      <Text size="md" c="dimmed" component="div">{children}</Text>
      {hidden && <Text component="span" size="sm">🔒</Text>}
    </Group>
  );
}

/** "Sources disagree: deceased by 1920 (The Gazette), but living 1930 (The
 * Herald)". Nothing when either can't be seen. */
export function LivingConflict({ conflict, onNavigate }: { conflict: Disagreement; onNavigate: OnNavigate }) {
  const { deceased, living } = conflict;
  const sources = useSources([deceased, living]);
  const [by, later] = [deceased, living].map((r) => sources?.get(keyOf(r)));
  if (!by || !later) return null;
  return (
    <Line hidden={conflict.hidden}>
      {tNodes("Sources disagree: deceased by {died} ({source}), but living {lived} ({other})", {
        died: formatDisplayDate(by.date),
        source: <SourceLink reason={deceased} source={by} onNavigate={onNavigate} />,
        lived: formatDisplayDate(later.date),
        other: <SourceLink reason={living} source={later} onNavigate={onNavigate} />,
      })}
    </Line>
  );
}

export function KnownLiving({ living, onNavigate }: { living: Living; onNavigate: OnNavigate }) {
  const source = useSources([living.reason])?.get(keyOf(living.reason));
  const date = source && whenOf(living, source);
  if (!source || !date) return null;
  return (
    <Line hidden={living.hidden}>
      {tNodes("Known to be living: {date} ({source})", { date, source: <SourceLink reason={living.reason} source={source} onNavigate={onNavigate} /> })}
    </Line>
  );
}
