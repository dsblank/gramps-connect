// Dated moves in the Places hierarchy: recording a boundary change
// (BULK_BOUNDARY_CHANGES_PLAN.md). "From 1 April 1840, these places are in
// North Holland instead": for each place, the link to where it was ends the
// day before, and a link to the new place starts on that date. Many places
// at once, as one move (placeMoves.ts): one transaction, one Undo.
//
// Which link ends:
// - moved out of a real place (the one it was shown in): its links to
//   that place in effect on the date;
// - moved out of a tag folder, a search, or the top level (`from` null):
//   its links in effect on the date to places of the same type as the
//   target (county for county), so church, court and other parallel
//   hierarchies are never touched. With none, the new link is only added.
// Organizing links ("1/1/1", placeAsOf.ts) are never ended.
//
// How it ends: an undated link becomes "to" the day before; "from X",
// "to Y" and "from X to Y" get that day as their end. Any other date in
// effect then (a single date, before, a range, a text date, another
// calendar), and any "about" or estimated date, can't be cut cleanly, so the place is left as it
// is, to be checked by hand. The day before has the date's own precision:
// from 1840, to 1839; from April 1840, to March 1840.
import {
  Calendar, Modifier, Quality, dateToSdn, getStartDate, gregorianYmd, julianYmd, makeDate,
  type DatePart, type GrampsDate,
} from "@gramps-connect/gramps-date";
import { blank } from "./board/records";
import { dateSpan, isOrganizingDate } from "./placeAsOf";
import { isEmptyDate } from "./placeDisplay";
import type { RawPlaceRef } from "./placeHierarchy";
import type { MoveMode } from "./placeMoves";

/** Whether `date` can start a dated move: one plain day, month or year,
 * in the Gregorian or Julian calendar, after year 1. */
export function isMoveDate(date: GrampsDate | null | undefined): date is GrampsDate {
  if (!date || isEmptyDate(date)) return false;
  if (date.modifier !== Modifier.NONE || date.quality !== Quality.NONE) return false;
  if (date.calendar !== Calendar.GREGORIAN && date.calendar !== Calendar.JULIAN) return false;
  const [day, month, year] = getStartDate(date);
  return year > 1 && !(day && !month);
}

/** The day, month or year before `date`, at its own precision. */
export function dayBefore(date: GrampsDate): DatePart {
  const [day, month, year] = getStartDate(date);
  if (!month) return [0, 0, year - 1, false];
  if (!day) return month === 1 ? [0, 12, year - 1, false] : [0, month - 1, year, false];
  const sdn = dateToSdn(date.calendar, year, month, day) - 1;
  const [y, m, d] = date.calendar === Calendar.JULIAN ? julianYmd(sdn) : gregorianYmd(sdn);
  return [d, m, y, false];
}

/** "From `date`": the new link's date. */
export function startingDate(date: GrampsDate): GrampsDate {
  const [day, month, year] = getStartDate(date);
  return makeDate({ modifier: Modifier.FROM, start: [day, month, year, false], calendar: date.calendar });
}

function covers(date: GrampsDate | null | undefined, day: number): boolean {
  const span = dateSpan(date, 0);
  return !!span && span[0] <= day && day <= span[1];
}

/** A link's date ended the day before the move (`first`, its first day),
 * null when the link isn't in effect then, or "check" when it can't be
 * cut cleanly. */
function endedDate(date: GrampsDate | null | undefined, first: number, move: GrampsDate): GrampsDate | "check" | null {
  const before = dayBefore(move);
  if (isEmptyDate(date)) return makeDate({ modifier: Modifier.TO, start: before, calendar: move.calendar });
  const d = date!;
  // Too vague to cut, or to say whether it's in effect then.
  if (d.modifier === Modifier.ABOUT || d.quality !== Quality.NONE) return "check";
  const span = dateSpan(d, 0);
  if (!span) return "check"; // a text date
  if (span[1] < first || span[0] > first) return null; // over before, or not begun
  if (span[0] === first) return "check"; // begins that day: nothing left before it
  switch (d.modifier) {
    case Modifier.TO:
      return makeDate({ modifier: Modifier.TO, start: before, calendar: move.calendar });
    case Modifier.FROM:
    case Modifier.SPAN:
      if (d.calendar !== move.calendar) return "check";
      return makeDate({ modifier: Modifier.SPAN, start: getStartDate(d), stop: before, calendar: d.calendar });
  }
  return "check";
}

export interface DatedMove {
  /** The place's new enclosing places, or null when nothing changes. */
  refs: RawPlaceRef[] | null;
  /** Left as it is: a link that should end has a date that can't be cut. */
  check: boolean;
  /** How many of its links were ended. */
  ended: number;
}

/** A place's enclosing places after moving it from `from` (a real place,
 * or null: a tag folder, a search or the top level) to `to` (null: out of
 * `from` only) starting on `date`. `typeOf` gives a place's type. */
export function datedMovedRefs(
  refs: RawPlaceRef[], typeOf: (handle: string) => number | null,
  from: string | null, to: string | null, date: GrampsDate, mode: MoveMode,
): DatedMove {
  const unchanged: DatedMove = { refs: null, check: false, ended: 0 };
  const first = dateSpan(date, 0)![0];
  const alreadyIn = to !== null && refs.some((r) => r.ref === to && covers(r.date, first));
  const added = to !== null && !alreadyIn ? [blank("PlaceRef", { ref: to, date: startingDate(date) }) as RawPlaceRef] : [];
  if (mode === "also") return added.length ? { refs: [...refs, ...added], check: false, ended: 0 } : unchanged;

  const type = to !== null ? typeOf(to) : null;
  const ends = (r: RawPlaceRef) => {
    if (r.ref === to || isOrganizingDate(r.date)) return false;
    if (from !== null) return r.ref === from;
    return type !== null && type > 0 && typeOf(r.ref) === type;
  };
  let ended = 0;
  const next: RawPlaceRef[] = [];
  for (const r of refs) {
    const change = ends(r) ? endedDate(r.date, first, date) : null;
    if (change === "check") return { refs: null, check: true, ended: 0 };
    if (change) ended++;
    next.push(change ? { ...r, date: change } : r);
  }
  if (!ended && !added.length) return unchanged;
  return { refs: [...next, ...added], check: false, ended };
}
