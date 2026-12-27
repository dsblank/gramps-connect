// What do the people marked in an image say about it? When it could have
// been made (while all of them were alive), where, and which events in
// their lives it might show, each with the reason.
//
// Recorded births and deaths set the limits. Where one is missing, the
// person's stored estimate (lifeEstimate/) or the tree's longest lifetime
// (Preferences' Living age limit) stands in, and is said to be only probable.
//
// The idea comes from Shoebox (https://github.com/Enthropic-Data-LLC/shoebox,
// Enthropic Data LLC). The code, formulas and numbers here are our own.
//
// Pure module (no network, no DOM): loadImageFacts.ts gathers the records.
import { gregorianYmd, makeDate, Modifier, Quality, type GrampsDate } from "@gramps-connect/gramps-date";
import { estimateDate, type StoredEstimate } from "../lifeEstimate/attributes";
import { dateDays, type Days } from "../lifeEstimate/estimate";
import { DEFAULT_LIVING } from "../lifeEstimate/limits";

export interface FactPerson {
  handle: string;
  name: string;
  birth: GrampsDate | null;
  death: GrampsDate | null;
  burial: GrampsDate | null;
  estimates: StoredEstimate[];
}
export interface FactEvent {
  handle: string;
  type: string;
  date: GrampsDate | null;
  place: string | null;
  /** The marked people who took part. */
  people: string[];
}

/** Why the image can't be from before, or after, a year. */
export interface Limit {
  year: number;
  person: FactPerson;
  /** The last two are only probable: nobody is taken to live past the
   * tree's Living age limit. */
  because: "born" | "died" | "buried" | "estimated" | "lifetime";
  /** The date that says so. */
  date: GrampsDate;
}
export interface ImageFacts {
  notBefore: Limit | null;
  notAfter: Limit | null;
  /** They contradict each other: not everyone was alive at once. */
  impossible: boolean;
  /** The image's own date is outside the limits, by recorded dates. */
  dateContradicts: boolean;
  /** When it was probably made, if it has no date of its own. */
  likely: GrampsDate | null;
  /** Where at least two of them were. */
  place: { handle: string; people: string[] } | null;
  events: FactEvent[];
}

const YEAR = 365.2425;
export const EVENTS_SHOWN = 5;
/** An image dated within this many days shows events this close to it. A
 * wider date (such as a likely one that was saved) is no better than none. */
const DATED_WITHIN = 3 * 366;
const NEARBY = 366;
/** Not something people have their picture taken at. */
export const NOT_AN_OCCASION = new Set(["Death", "Probate", "Will", "Cause Of Death"]);

const yearOf = (day: number) => gregorianYmd(Math.round(day))[0];

function earliest(p: FactPerson, maxAge: number): Limit | null {
  const born = dateDays(p.birth);
  if (born) return Number.isFinite(born.min) ? { year: yearOf(born.min), person: p, because: "born", date: p.birth! } : null;
  const estimate = estimateDate(p.estimates, "birth");
  const from = dateDays(estimate);
  if (from && Number.isFinite(from.min)) return { year: yearOf(from.min), person: p, because: "estimated", date: estimate! };
  const died = dateDays(p.death);
  return died && Number.isFinite(died.min) ? { year: yearOf(died.min - maxAge * YEAR), person: p, because: "lifetime", date: p.death! } : null;
}

function latest(p: FactPerson, thisYear: number, maxAge: number): Limit | null {
  const at = (because: Limit["because"], date: GrampsDate | null, add = 0): Limit | null => {
    const days = dateDays(date);
    if (!days || !Number.isFinite(days.max)) return null;
    const year = yearOf(days.max + add * YEAR);
    // "By now" is no limit.
    return year < thisYear ? { year, person: p, because, date: date! } : null;
  };
  if (dateDays(p.death)) return at("died", p.death);
  if (dateDays(p.burial)) return at("buried", p.burial);
  return at("estimated", estimateDate(p.estimates, "death")) ?? at("lifetime", p.birth, maxAge);
}

export const isFirm = (limit: Limit | null): boolean => !!limit && limit.because !== "estimated" && limit.because !== "lifetime";

/** The tighter of two limits; a recorded one on a tie. */
const tightest = (limits: (Limit | null)[], sign: 1 | -1): Limit | null =>
  limits.filter((l): l is Limit => !!l).sort((a, b) => sign * (b.year - a.year) || Number(isFirm(b)) - Number(isFirm(a)))[0] ?? null;

/** `own` is the image's date; `event` that of the one event it belongs to. */
export function imageFacts(people: readonly FactPerson[], events: readonly FactEvent[], { own = null, event = null, thisYear = new Date().getFullYear(), maxAge = DEFAULT_LIVING.maxAge }: {
  own?: GrampsDate | null;
  event?: GrampsDate | null;
  thisYear?: number;
  maxAge?: number;
} = {}): ImageFacts {
  const from = people.map((p) => earliest(p, maxAge));
  const to = people.map((p) => latest(p, thisYear, maxAge));
  const made = dateDays(own) ?? dateDays(event);
  const dated = dateDays(own);
  const outside = (min: Limit | null, max: Limit | null, days: Days) => ({
    before: !!min && yearOfSafe(days.max, Infinity) < min.year,
    after: !!max && yearOfSafe(days.min, -Infinity) > max.year,
  });

  let notBefore = tightest(from, 1);
  let notAfter = tightest(to, -1);
  let dateContradicts = false;
  if (dated) {
    // Only what's recorded can say a date is wrong.
    const [min, max] = [tightest(from.filter(isFirm), 1), tightest(to.filter(isFirm), -1)];
    const { before, after } = outside(min, max, dated);
    dateContradicts = before || after;
    notBefore = before ? min : null;
    notAfter = after ? max : null;
  }
  const impossible = !dated && !!notBefore && !!notAfter && notBefore.year > notAfter.year;

  let likely: GrampsDate | null = null;
  if (!dated && !impossible) {
    const byEvent = dateDays(event);
    const fits = byEvent && !Object.values(outside(tightest(from.filter(isFirm), 1), tightest(to.filter(isFirm), -1), byEvent)).some(Boolean);
    likely = fits ? event : between(notBefore, notAfter);
  }

  // Events of the people in it. Without a date, almost any event in
  // someone's life would do, so only those that brought them together.
  const inTime = (e: FactEvent) => {
    const days = dateDays(e.date);
    if (!days) return false;
    if (made && days.max < made.min - NEARBY) return false;
    if (made && days.min > made.max + NEARBY) return false;
    if (made && made.max - made.min <= DATED_WITHIN) return true;
    return e.people.length > 1 && !(notBefore && yearOfSafe(days.max, Infinity) < notBefore.year) && !(notAfter && yearOfSafe(days.min, -Infinity) > notAfter.year);
  };
  const wrong = impossible || dateContradicts;
  const near = wrong ? [] : events.filter((e) => !NOT_AN_OCCASION.has(e.type) && !e.type.startsWith("_") && inTime(e));
  near.sort((a, b) => b.people.length - a.people.length || a.date!.sortval! - b.date!.sortval!);

  return { notBefore, notAfter, impossible, dateContradicts, likely, place: wrong ? null : sharedPlace(events, near), events: near.slice(0, EVENTS_SHOWN) };
}

const yearOfSafe = (day: number, open: number) => (Number.isFinite(day) ? yearOf(day) : open);

function between(min: Limit | null, max: Limit | null): GrampsDate | null {
  const quality = Quality.ESTIMATED;
  if (min && max) return min.year === max.year ? makeDate({ quality, start: [0, 0, min.year] }) : makeDate({ quality, modifier: Modifier.RANGE, start: [0, 0, min.year], stop: [0, 0, max.year] });
  // "After 1890" leaves out 1890 itself.
  if (min) return makeDate({ quality, modifier: Modifier.AFTER, start: [0, 0, min.year - 1] });
  if (max) return makeDate({ quality, modifier: Modifier.BEFORE, start: [0, 0, max.year + 1] });
  return null;
}

/** The place most of them had events at: two people or more. Events that
 * fit the image's time decide between equals. */
function sharedPlace(events: readonly FactEvent[], near: readonly FactEvent[]): ImageFacts["place"] {
  const places = new Map<string, { people: Set<string>; near: number }>();
  for (const e of events) {
    if (!e.place) continue;
    const at = places.get(e.place) ?? { people: new Set<string>(), near: 0 };
    e.people.forEach((p) => at.people.add(p));
    if (near.includes(e)) at.near++;
    places.set(e.place, at);
  }
  const [best] = [...places].filter(([, at]) => at.people.size > 1).sort(([, a], [, b]) => b.people.size - a.people.size || b.near - a.near);
  return best ? { handle: best[0], people: [...best[1].people] } : null;
}
