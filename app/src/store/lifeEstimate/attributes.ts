// The attributes an estimate is stored as, and how they're shown: a day
// number for each end of the birth and death ranges, and beside each what
// it rests on, unless that's just the recorded date:
//   birth_est_min     = "2409543"
//   birth_est_min_why = "mother's age; Person <handle>"
// Where a citation says someone had died but something later shows them
// living, both are named in one more:
//   death_est_conflict = "deceased; Citation <handle> | alive; Citation <handle>"
// The reason is kept apart so the day stays a plain number to search by, and
// is private whenever its day is.
// Pure module (no network, no DOM).
import { gregorianYmd, makeDate, Modifier, type GrampsDate } from "@gramps-connect/gramps-date";
import { RULES, type Estimate, type LifeEstimate, type Rule, type Why } from "./estimate";
import { yesterday as dayBefore } from "./facts";

export const ESTIMATE_NAMES = ["birth_est_min", "birth_est_max", "death_est_min", "death_est_max"] as const;
const WHY = "_why";
const CONFLICT = "death_est_conflict";
const NAMES = new Set<string>([...ESTIMATE_NAMES.flatMap((n) => [n, n + WHY]), CONFLICT]);

/** An estimate's name, value (a day number, except a conflict's) and whether it's private. */
export interface StoredEstimate {
  name: string;
  value: string;
  hidden: boolean;
  /** What it rests on, as stored; see readReason(). Missing for a recorded
   * date, and for estimates stored before reasons were. */
  why?: string;
}

/** A reason read back: the rule, and the record it names. */
export interface Reason {
  rule: Rule;
  type?: "person" | "event" | "citation";
  handle?: string;
}

/** Rules about a relative; the rest are about the person's own records. */
const ABOUT_RELATIVE = new Set<Rule>(["mother's age", "father's age", "child's birth", "mother's death", "father's death", "sibling", "partner"]);

function storedReason(why: Why | null): string | undefined {
  if (!why || why.rule === "recorded") return undefined;
  if (ABOUT_RELATIVE.has(why.rule)) return `${why.rule}; Person ${why.who}`;
  if (why.citation) return `${why.rule}; Citation ${why.citation}`;
  return why.event ? `${why.rule}; Event ${why.event}` : why.rule;
}

export function readReason(why: string | undefined): Reason | null {
  const [rule, about] = (why ?? "").split("; ");
  if (!(RULES as readonly string[]).includes(rule)) return null;
  const named = /^(Person|Event|Citation) (\S+)$/.exec(about ?? "");
  return { rule: rule as Rule, ...(named && { type: named[1].toLowerCase() as Reason["type"], handle: named[2] }) };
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
export function toStore({ birth, death, conflict }: LifeEstimate): StoredEstimate[] {
  const ends = (what: string, range: Estimate): [string, number, boolean, Why | null][] => [
    [`${what}_est_min`, range.min, range.minHidden, range.minWhy],
    [`${what}_est_max`, range.max, range.maxHidden, range.maxWhy],
  ];
  const days = [...ends("birth", birth), ...ends("death", death)]
    .filter(([, day]) => Number.isFinite(day))
    .map(([name, day, hidden, from]) => {
      const why = storedReason(from);
      return { name, value: String(Math.round(day)), hidden, ...(why && { why }) };
    });
  return conflict ? [...days, { name: CONFLICT, value: [conflict.deceased, conflict.living].map(storedReason).join(" | "), hidden: conflict.hidden }] : days;
}

/** What disagrees about whether they had died, if anything does. */
export function conflictOn(stored: readonly StoredEstimate[]): { deceased: Reason; living: Reason; hidden: boolean } | null {
  const found = stored.find((e) => e.name === CONFLICT);
  const [deceased, living] = (found?.value ?? "").split(" | ").map(readReason);
  return found && deceased?.handle && living?.handle ? { deceased, living, hidden: found.hidden } : null;
}

/** Without anything in the future: nobody recorded is yet to be born, so a
 * birth is by today at the latest. A death that could still be to come is
 * left open instead, since by today would say they're known to be dead.
 * "By today" rests on nothing else, so its reason goes. */
export function notFuture(estimates: readonly StoredEstimate[], today: number): StoredEstimate[] {
  return estimates.flatMap((e) => {
    if (e.name === CONFLICT || Number(e.value) <= today) return [e];
    return e.name === "birth_est_max" ? [{ name: e.name, value: String(today), hidden: e.hidden }] : [];
  });
}

/** The estimates a record has now. */
export function storedOn(list: unknown): StoredEstimate[] {
  const own = ((list as AnyAttribute[] | null | undefined) ?? []).filter(isEstimate);
  const whys = new Map(own.filter((a) => typeName(a).endsWith(WHY)).map((a) => [typeName(a), String(a.value ?? "")]));
  return own
    .filter((a) => !typeName(a).endsWith(WHY))
    .map((a) => {
      const name = typeName(a);
      const why = whys.get(name + WHY);
      return { name, value: String(a.value ?? ""), hidden: !!a.private, ...(why && { why }) };
    });
}

const key = (list: readonly StoredEstimate[]) => list.map((e) => `${e.name}=${e.value}${e.hidden ? "!" : ""} ${e.why ?? ""}`).sort().join("\n");
export const sameEstimates = (a: readonly StoredEstimate[], b: readonly StoredEstimate[]): boolean => key(a) === key(b);

/** `next`, but keeping a "died by yesterday" or "born by today" stored
 * within the last year: they move every day, which isn't worth a change. */
export function settled(now: readonly StoredEstimate[], next: readonly StoredEstimate[], yesterday: number): StoredEstimate[] {
  return next.map((e) => {
    const latest = e.name === "death_est_max" ? yesterday : e.name === "birth_est_max" ? yesterday + 1 : null;
    if (latest === null || Number(e.value) !== latest) return e;
    const old = now.find((n) => n.name === e.name && n.hidden === e.hidden);
    return old && Number(old.value) <= latest && Number(old.value) > latest - 366 ? { ...e, value: old.value } : e;
  });
}

const attribute = (name: string, value: string, hidden: boolean) => ({
  _class: "Attribute",
  private: hidden,
  citation_list: [],
  note_list: [],
  type: { _class: "AttributeType", value: 0, string: name },
  value,
});

/** `list` (in Gramps' own form) with these estimates in place of its own. */
export function withEstimates(list: unknown, estimates: readonly StoredEstimate[]): unknown[] {
  return [
    ...((list as AnyAttribute[] | null | undefined) ?? []).filter((a) => !isEstimate(a)),
    ...estimates.flatMap(({ name, value, hidden, why }) => [attribute(name, value, hidden), ...(why ? [attribute(name + WHY, why, hidden)] : [])]),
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

/** The first and last year of a stored range, and what each rests on. */
export interface EstimateYears {
  from: { year: number; why: Reason | null } | null;
  to: { year: number; why: Reason | null } | null;
}

/** A stored range to show, in whole years; null when there is none, or it's
 * no estimate (one exact day: the recorded date). Ones stored before
 * notFuture() was added can still reach past today.
 *
 * A death needs a latest day: without one they may well be living. And its
 * earliest is left out when that's only their earliest birth. */
export function estimateYears(stored: readonly StoredEstimate[], what: "birth" | "death", today = dayBefore() + 1): EstimateYears | null {
  const estimates = notFuture(stored, today);
  const min = estimates.find((e) => e.name === `${what}_est_min`);
  const max = estimates.find((e) => e.name === `${what}_est_max`);
  if (what === "death" && !max?.value) return null;
  // A recorded date is at most a year wide.
  if (min?.value && max?.value && Number(max.value) - Number(min.value) <= 366) return null;
  const born = yearOf(estimates.find((e) => e.name === "birth_est_min")?.value);
  const end = (e: StoredEstimate | undefined) => {
    const year = yearOf(e?.value);
    return year === null ? null : { year, why: readReason(e!.why) };
  };
  const from = end(min);
  const years = { from: what === "death" && from?.year === born ? null : from, to: end(max) };
  return years.from || years.to ? years : null;
}

/** The same as a Gramps date. */
export function estimateDate(stored: readonly StoredEstimate[], what: "birth" | "death", today?: number): GrampsDate | null {
  const years = estimateYears(stored, what, today);
  if (!years) return null;
  const { from, to } = years;
  if (from && to) return makeDate({ modifier: Modifier.RANGE, start: [0, 0, from.year], stop: [0, 0, to.year] });
  if (from) return makeDate({ modifier: Modifier.AFTER, start: [0, 0, from.year] });
  return makeDate({ modifier: Modifier.BEFORE, start: [0, 0, to!.year] });
}
