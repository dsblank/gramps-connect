// The four attributes an estimate is stored as, and how they're shown.
// Pure module (no network, no DOM).
import { gregorianYmd, makeDate, Modifier, type GrampsDate } from "@gramps-connect/gramps-date";
import type { LifeEstimate } from "./estimate";
import { yesterday as dayBefore } from "./facts";

export const ESTIMATE_NAMES = ["birth_est_min", "birth_est_max", "death_est_min", "death_est_max"] as const;
const NAMES = new Set<string>(ESTIMATE_NAMES);

/** An estimate's name, value (a day number) and whether it's private. */
export interface StoredEstimate {
  name: string;
  value: string;
  hidden: boolean;
}

interface AnyAttribute {
  type?: unknown;
  value?: unknown;
  private?: unknown;
}

/** An attribute type's name: a word in the REST form, an object in Gramps'
 * own. */
function typeName(attr: AnyAttribute): string {
  const { type } = attr;
  return typeof type === "string" ? type : String((type as { string?: unknown } | null)?.string ?? "");
}

export const isEstimate = (attr: AnyAttribute): boolean => NAMES.has(typeName(attr));

/** What to store; an open end isn't stored. */
export function toStore({ birth, death }: LifeEstimate): StoredEstimate[] {
  const ends: [string, number, boolean][] = [
    ["birth_est_min", birth.min, birth.minHidden],
    ["birth_est_max", birth.max, birth.maxHidden],
    ["death_est_min", death.min, death.minHidden],
    ["death_est_max", death.max, death.maxHidden],
  ];
  return ends.filter(([, day]) => Number.isFinite(day)).map(([name, day, hidden]) => ({ name, value: String(Math.round(day)), hidden }));
}

/** Without anything in the future: nobody recorded is yet to be born, so a
 * birth is by today at the latest. A death that could still be to come is
 * left open instead, since by today would say they're known to be dead. */
export function notFuture(estimates: readonly StoredEstimate[], today: number): StoredEstimate[] {
  return estimates.flatMap((e) => {
    if (Number(e.value) <= today) return [e];
    return e.name === "birth_est_max" ? [{ ...e, value: String(today) }] : [];
  });
}

/** The estimates a record has now. */
export function storedOn(list: unknown): StoredEstimate[] {
  return ((list as AnyAttribute[] | null | undefined) ?? [])
    .filter(isEstimate)
    .map((a) => ({ name: typeName(a), value: String(a.value ?? ""), hidden: !!a.private }));
}

const key = (list: readonly StoredEstimate[]) => list.map((e) => `${e.name}=${e.value}${e.hidden ? "!" : ""}`).sort().join(" ");
export const sameEstimates = (a: readonly StoredEstimate[], b: readonly StoredEstimate[]): boolean => key(a) === key(b);

/** `next`, but keeping a "died by yesterday" or "born by today" stored
 * within the last year: they move every day, which isn't worth a change. */
export function settled(now: readonly StoredEstimate[], next: readonly StoredEstimate[], yesterday: number): StoredEstimate[] {
  return next.map((e) => {
    const latest = e.name === "death_est_max" ? yesterday : e.name === "birth_est_max" ? yesterday + 1 : null;
    if (latest === null || Number(e.value) !== latest) return e;
    const old = now.find((n) => n.name === e.name && n.hidden === e.hidden);
    return old && Number(old.value) <= latest && Number(old.value) > latest - 366 ? old : e;
  });
}

/** `list` (in Gramps' own form) with these estimates in place of its own. */
export function withEstimates(list: unknown, estimates: readonly StoredEstimate[]): unknown[] {
  return [
    ...((list as AnyAttribute[] | null | undefined) ?? []).filter((a) => !isEstimate(a)),
    ...estimates.map(({ name, value, hidden }) => ({
      _class: "Attribute",
      private: hidden,
      citation_list: [],
      note_list: [],
      type: { _class: "AttributeType", value: 0, string: name },
      value,
    })),
  ];
}

/** A record without its estimates and the `change` stamp storing them
 * sets, for telling whether someone edited it. */
export function withoutEstimates(record: unknown): unknown {
  const list = (record as { attribute_list?: unknown } | null)?.attribute_list;
  if (!Array.isArray(list) || !list.some(isEstimate)) return record;
  return { ...(record as object), change: 0, attribute_list: list.filter((a) => !isEstimate(a)) };
}

const yearOf = (day: string | undefined) => (day && Number(day) ? gregorianYmd(Number(day))[0] : null);

/** A stored range as a Gramps date to show, in whole years; null when there
 * is none, or it's no estimate (one exact day: the recorded date). Ones
 * stored before notFuture() was added can still reach past today.
 *
 * A death needs a latest day: without one they may well be living. And its
 * earliest is left out when that's only their earliest birth. */
export function estimateDate(stored: readonly StoredEstimate[], what: "birth" | "death", today = dayBefore() + 1): GrampsDate | null {
  const estimates = notFuture(stored, today);
  const min = estimates.find((e) => e.name === `${what}_est_min`)?.value;
  const max = estimates.find((e) => e.name === `${what}_est_max`)?.value;
  if (what === "death" && !max) return null;
  const born = yearOf(estimates.find((e) => e.name === "birth_est_min")?.value);
  const from = what === "death" && yearOf(min) === born ? null : yearOf(min);
  const to = yearOf(max);
  // A recorded date is at most a year wide.
  if (min && max && Number(max) - Number(min) <= 366) return null;
  if (from !== null && to !== null) return makeDate({ modifier: Modifier.RANGE, start: [0, 0, from], stop: [0, 0, to] });
  if (from !== null) return makeDate({ modifier: Modifier.AFTER, start: [0, 0, from] });
  if (to !== null) return makeDate({ modifier: Modifier.BEFORE, start: [0, 0, to] });
  return null;
}
