// The Places tree's date control (PlacesTree.tsx): the hierarchy as it was
// in a range of years. Each place keeps only the enclosing places in effect
// at some time in the range, and is labeled with the name it had then.
// Pure, so it can be tested without a store.
//
// "In effect" is Gramps' Date.match(): the two spans overlap, after
// get_start_stop_range() widens the date. With one difference, chosen for
// place names and links: only "about" and estimated dates widen (by the
// about-range setting, behavior.date-about-range); before/after/from/to stay
// open-ended, as they are in Gramps' place titles (match_exact), so
// "from 1945" still holds today and "before 1945" holds back to any year.
// A year-only date covers the whole year, a month the whole month.
// An undated name or link is always in effect; a text-only date never is
// (as in place titles, where it never matches).
//
// A link dated in year 1 or earlier ("1/1/1") is an organizing link: some
// Gramps users date a link that way so it never fits a real date, which
// keeps it out of place titles while the place still sits under it (the
// oceans under "Oceans", Harvard under Cambridge but titled "Harvard").
// Here it counts as always in effect, so the place keeps its folder and
// isn't a hole, and its date doesn't stretch the years back to year 1.
// Titles already leave it out, as Gramps does.
//
// Places that end up with no name in effect, or that are inside other
// places but in none of them during the range, are the holes Gramps would
// show as "?" in a title: they're gathered under one extra folder, GAPS_HANDLE,
// so they can be found and fixed rather than lost at the top level.
import { Calendar, Modifier, Quality, dateToSdn, getStartDate, getStopDate, type DatePart, type GrampsDate } from "@gramps-connect/gramps-date";
import { isEmptyDate, type PlaceNameJson, type PlaceRecord } from "./placeDisplay";
import type { PlaceNode } from "./placeTree";

/** The extra folder holding the places with holes. Never a Gramps handle. */
export const GAPS_HANDLE = "~gaps";

/** A span of days (Julian day numbers), either end open. */
export type DaySpan = [start: number, stop: number];

const ALWAYS: DaySpan = [-Infinity, Infinity];
/** Every date: a window every name and link overlaps (except text-only
 * dates, which are never in effect). */
export const ANY_TIME: DaySpan = ALWAYS;
const DAYS_PER_YEAR = 365.2425;

/** First and last day of a date part: a year-only part is the whole year,
 * a year and month the whole month. */
function partDays(calendar: Calendar, part: DatePart): DaySpan {
  const [day, month, year] = part;
  const start = dateToSdn(calendar, year, Math.max(month, 1), Math.max(day, 1));
  if (day > 0 && month > 0) return [start, start];
  let stop = month > 0 ? (month >= 12 ? dateToSdn(calendar, year + 1, 1, 1) : dateToSdn(calendar, year, month + 1, 1)) - 1 : dateToSdn(calendar, year + 1, 1, 1) - 1;
  // Calendars whose months don't simply run 1-12 (lunar leap months):
  // roughly a month or a year rather than a wrong answer.
  if (!(stop >= start)) stop = start + (month > 0 ? 29 : 364);
  return [start, stop];
}

/** The days a name's or link's date covers (see the header), or null for
 * a date that is never in effect. */
export function dateSpan(date: GrampsDate | null | undefined, aboutRange: number): DaySpan | null {
  if (isEmptyDate(date)) return ALWAYS;
  const d = date!;
  if (d.modifier === Modifier.TEXTONLY) return null;
  const [start, firstStop] = partDays(d.calendar, getStartDate(d));
  switch (d.modifier) {
    case Modifier.BEFORE:
      return [-Infinity, start - 1];
    case Modifier.TO:
      return [-Infinity, firstStop];
    case Modifier.AFTER:
      return [firstStop + 1, Infinity];
    case Modifier.FROM:
      return [start, Infinity];
  }
  let stop = firstStop;
  if (d.modifier === Modifier.RANGE || d.modifier === Modifier.SPAN) {
    const end = getStopDate(d);
    if (end[2] !== 0) stop = Math.max(stop, partDays(d.calendar, end)[1]);
  }
  if (d.modifier === Modifier.ABOUT || d.quality === Quality.ESTIMATED) {
    const widen = Math.round(aboutRange * DAYS_PER_YEAR);
    return [start - widen, stop + widen];
  }
  return [start, stop];
}

const YEAR_2 = dateToSdn(Calendar.GREGORIAN, 2, 1, 1);

/** Whether a link's date marks it as an organizing link (see the header):
 * a real date that ends before year 2. */
export function isOrganizingDate(date: GrampsDate | null | undefined): boolean {
  if (isEmptyDate(date) || date!.modifier === Modifier.TEXTONLY) return false;
  const span = dateSpan(date, 0);
  return !!span && span[1] < YEAR_2;
}

/** The days from 1 January of `from` to 31 December of `to` (Gregorian). */
export function yearsSpan(from: number, to: number): DaySpan {
  return [dateToSdn(Calendar.GREGORIAN, from, 1, 1), dateToSdn(Calendar.GREGORIAN, to + 1, 1, 1) - 1];
}

function overlaps(a: DaySpan, b: DaySpan): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}

/** Whether a date is in effect at some time in `window`. */
export function inEffect(date: GrampsDate | null | undefined, window: DaySpan, aboutRange: number): boolean {
  const span = dateSpan(date, aboutRange);
  return !!span && overlaps(span, window);
}

export interface NamesInRange {
  /** The name at the end of the range, else the latest one in it; null
   * when no name is in effect at all. */
  name: string | null;
  /** The other names in effect at some time in the range. */
  others: string[];
}

type SpannedName = { value: string; lang: string; span: DaySpan; date: GrampsDate | null | undefined };

function spanNames(names: PlaceNameJson[], aboutRange: number): SpannedName[] {
  const out: SpannedName[] = [];
  for (const n of names) {
    const span = dateSpan(n.date, aboutRange);
    if (span && n.value) out.push({ value: n.value, lang: n.lang ?? "", span, date: n.date });
  }
  return out;
}

function pickNames(names: SpannedName[], window: DaySpan, lang: string): NamesInRange {
  const valid = names.filter((n) => overlaps(n.span, window));
  if (!valid.length) return { name: null, others: [] };
  const end = window[1];
  const pick = (list: SpannedName[]) => list.find((n) => n.lang === lang) ?? list[0];
  const atEnd = valid.filter((n) => n.span[0] <= end && end <= n.span[1]);
  let main = atEnd.length ? pick(atEnd) : null;
  if (!main) {
    const latest = Math.max(...valid.map((n) => n.span[1]));
    main = pick(valid.filter((n) => n.span[1] === latest));
  }
  const others: string[] = [];
  for (const n of valid) if (n.value !== main.value && !others.includes(n.value)) others.push(n.value);
  return { name: main.value, others };
}

/** A place's names in `window`. The main one follows Gramps' rule for
 * titles (location.py's __get_name) at the end of the range: the first
 * name in effect in `lang`, else the first in effect in any language. When
 * none is in effect at the end, the one in effect latest in the range. */
export function namesInRange(names: PlaceNameJson[], window: DaySpan, aboutRange: number, lang: string): NamesInRange {
  return pickNames(spanNames(names, aboutRange), window, lang);
}

/** A place node as of a range of years: `label` is the name it had then,
 * `others` the other names it had in the range. */
export interface DatedPlaceNode extends PlaceNode {
  others?: string[];
}

export interface AsOfResult {
  nodes: DatedPlaceNode[];
  /** The places in the GAPS_HANDLE folder, and why: no name in effect,
   * and/or inside places but in none of them during the range. */
  gaps: Map<string, { noName: boolean; noEnclosing: boolean }>;
}

/** The tree's places with every name's and link's dates already worked
 * out as day spans: built once per change to the places (or the about
 * range), so moving the slider only compares numbers. */
export type PreparedPlace = PreparedPlaces["items"][number];

export interface PreparedPlaces {
  items: {
    node: PlaceNode;
    /** Null for a place missing from the Places index: left as it is. */
    names: SpannedName[] | null;
    /** Each link's span (null: never in effect). */
    links: { link: PlaceNode["parents"][number]; span: DaySpan | null; enclosing: boolean }[];
    /** Whether it's inside any other place shown, at any date. */
    hasEnclosing: boolean;
  }[];
}

export function prepareAsOf(nodes: PlaceNode[], records: ReadonlyMap<string, PlaceRecord>, aboutRange: number): PreparedPlaces {
  const present = new Set(nodes.map((n) => n.handle));
  return {
    items: nodes.map((node) => {
      const record = records.get(node.handle);
      const links = node.parents.map((link) => ({
        link,
        span: isOrganizingDate(link.date) ? ALWAYS : dateSpan(link.date, aboutRange),
        // A tag folder holds at every date, but being in one isn't being
        // inside a place: it doesn't hide a hole.
        enclosing: present.has(link.ref) && link.ref !== node.handle && !link.folder,
      }));
      return {
        node,
        names: record ? spanNames(record.name ? [record.name, ...record.altNames] : record.altNames, aboutRange) : null,
        links,
        hasEnclosing: links.some((l) => l.enclosing),
      };
    }),
  };
}

/** The tree's nodes as of `window`: each keeps only its links in effect
 * then and takes its name then; a place missing from the Places index is
 * left as it is. Places with holes also go into the GAPS_HANDLE folder,
 * whose node is added (with `gapsLabel`) when there are any. */
/** One place in `window`: its name then, its other names in the range,
 * its links in effect, and its holes (see nodesAsOf). */
export function placeAsOf(item: PreparedPlace, window: DaySpan, lang: string): {
  name: string | null;
  others: string[];
  parents: PlaceNode["parents"];
  noName: boolean;
  noEnclosing: boolean;
} {
  const parents: PlaceNode["parents"] = [];
  let inside = false;
  for (const l of item.links) {
    if (l.span && overlaps(l.span, window)) {
      parents.push(l.link);
      if (l.enclosing) inside = true;
    }
  }
  const { name, others } = item.names ? pickNames(item.names, window, lang) : { name: item.node.label, others: [] };
  return { name, others, parents, noName: name === null, noEnclosing: item.hasEnclosing && !inside };
}

export function nodesAsOf(prepared: PreparedPlaces, window: DaySpan, lang: string, gapsLabel: string): AsOfResult {
  const gaps = new Map<string, { noName: boolean; noEnclosing: boolean }>();
  const out: DatedPlaceNode[] = prepared.items.map((item) => {
    const { node } = item;
    if (!item.names) return node;
    const { name, others, parents, noName, noEnclosing } = placeAsOf(item, window, lang);
    if (noName || noEnclosing) {
      gaps.set(node.handle, { noName, noEnclosing });
      parents.push({ ref: GAPS_HANDLE });
    }
    return { ...node, label: name ?? node.label, others, parents };
  });
  if (gaps.size) out.push({ index: -1, handle: GAPS_HANDLE, label: gapsLabel, type: null, coords: null, parents: [] });
  return { nodes: out, gaps };
}

/** The earliest and latest years any name or link date in `records`
 * mentions (ignoring "about" widening), or null when none is dated. */
export function datedYears(records: Iterable<PlaceRecord>): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  const see = (date: GrampsDate | null | undefined) => {
    if (isEmptyDate(date) || date!.modifier === Modifier.TEXTONLY) return;
    for (const part of [getStartDate(date!), getStopDate(date!)]) {
      const year = part[2];
      if (!year) continue;
      if (year < min) min = year;
      if (year > max) max = year;
    }
  };
  for (const r of records) {
    if (r.name) see(r.name.date);
    for (const n of r.altNames) see(n.date);
    for (const p of r.parents) if (!isOrganizingDate(p.date)) see(p.date);
  }
  return min <= max ? [min, max] : null;
}
