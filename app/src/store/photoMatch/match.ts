// Who could this be? Ranks people for a face in a photo from what the tree
// says about them: whether they were alive when the photo was taken, how old
// they'd have been, and how closely they're related to the people already
// marked in it. No face recognition: the only things said about the face
// itself are an age and a gender, when someone gives them.
//
// The idea comes from Shoebox (https://github.com/Enthropic-Data-LLC/shoebox,
// Enthropic Data LLC). The code, formulas and numbers here are our own.
//
// Pure module (no network, no DOM): load.ts gathers the people.
import { Calendar, getStopDate, gregorianYmd, isCompound, Modifier, Quality, type GrampsDate } from "@gramps-connect/gramps-date";
import { DEFAULT_LIVING } from "../lifeEstimate/limits";
import { togetherIn } from "./family";

/** A stretch of time in years, with fractions (1921.5 is mid-1921). */
export interface Span {
  min: number;
  max: number;
  /** Worked out from their family's dates (lifeEstimate/), not recorded. */
  estimated?: boolean;
  /** An estimate with a limit at one end only. */
  open?: boolean;
}

/** How far a loosely worded date reaches, in years. */
const ABOUT_YEARS = 5;
const ESTIMATED_YEARS = 3;
/** "before 1900" and "after 1900" are open at one end; this closes it. */
export const OPEN_YEARS = 40;

/** The years a Gramps date could mean, or null when it names none. */
export function dateSpan(date: GrampsDate | null | undefined): Span | null {
  if (!date?.dateval || date.modifier === Modifier.TEXTONLY) return null;
  const [day, month, year] = date.dateval;
  if (!year) return null;
  // Other calendars are converted through the day number Gramps keeps.
  const gregorian = date.calendar === Calendar.GREGORIAN || !date.sortval;
  const start = gregorian ? year + (Math.min(month || 1, 12) - 1) / 12 : gregorianYmd(date.sortval!)[0];
  let min = start;
  let max = start + (gregorian && day ? 0 : gregorian && month ? 1 / 12 : 1);
  if (isCompound(date)) {
    const [, stopMonth, stopYear] = getStopDate(date);
    if (stopYear) max = Math.max(max, start + (stopYear - year) + (gregorian && stopMonth ? (stopMonth - (month || 1) + 1) / 12 : 1));
  }
  if (date.modifier === Modifier.BEFORE || date.modifier === Modifier.TO) min -= OPEN_YEARS;
  if (date.modifier === Modifier.AFTER || date.modifier === Modifier.FROM) max += OPEN_YEARS;
  const loose = date.modifier === Modifier.ABOUT ? ABOUT_YEARS : date.quality & Quality.ESTIMATED ? ESTIMATED_YEARS : 0;
  return { min: min - loose, max: max + loose };
}

/** An age as someone typed it: at least `min`, at most `max`. */
export interface AgeRange {
  min: number;
  max: number;
}

export interface MatchPerson {
  handle: string;
  name: string;
  /** What they're called, for "Anna's sister". */
  given: string;
  /** Recorded, or else estimated. */
  birth: Span | null;
  death: Span | null;
  /** Person.gender; see GENDER in board/records.ts. */
  gender: number;
  /** Places in their life, by handle. */
  places: ReadonlySet<string>;
}

/** Someone who might be the face. */
export interface Candidate extends MatchPerson {
  /** How closely they're related to each marked person (by handle), as a
   * weight: see CLOSENESS. */
  kin: ReadonlyMap<string, number>;
  /** For relatives by marriage only: when they joined the marked person's
   * family. */
  joined?: ReadonlyMap<string, Span | null>;
  /** The photo is among their own, with no part of it marked as them. */
  attached?: boolean;
}

/** Something in the family's life an image might show. */
export interface FamilyEvent {
  handle: string;
  /** Gramps' own name for it, "Marriage". */
  type: string;
  date: GrampsDate | null;
  place: string | null;
  /** Its stored title, when the event was loaded by itself. */
  placeTitle?: string;
  /** Who took part. */
  people: string[];
}
/** What the image is said to show: one event, or any of a kind. */
export interface OccasionFit {
  events: readonly FamilyEvent[];
  /** Everyone's closest family. */
  familyOf: (handle: string) => ReadonlySet<string>;
}

/** How much a relative counts: the nearest family (parents, children,
 * partners, brothers and sisters), the next circle, then cousins. */
export const CLOSENESS = [1, 0.4, 0.15] as const;
/** Having the photo on their own page counts more than any one relation. */
const ATTACHED = 3;
/** Having taken part in the occasion, and being the family of those who did. */
const TOOK_PART = 3;
const GUEST = 1.6;
/** With a kind of occasion said, a year without one is still possible: not
 * every event is in the tree. */
const NO_SUCH_EVENT = 0.05;
/** Having lived where the photo belongs. In a trial on two trees this put the
 * right person first 3 to 5 points more often; 2 and 3 did worse. */
const SAME_PLACE = 1.5;
/** Without a birth date nobody is ruled out, but someone whose dates fit
 * comes first. */
const NO_BIRTH = 0.5;
/** What an estimated birth counts for beside a recorded one. The same as no
 * date at all, so on the year alone an estimate can only move someone down:
 * any higher and a family's undated children crowd out those with dates.
 * Tried on two trees with known dates hidden: 0.5 to 0.8 find the right
 * person about equally often, and more often than without estimates. */
const ESTIMATE_COUNTS = NO_BIRTH;
/** A few real births fall outside their estimate, so that makes someone
 * unlikely, not impossible. */
const OUTSIDE_ESTIMATE = 0.05;
/** Births tried across an estimate, to see how well a typed age suits it. */
const ESTIMATE_STEPS = 12;
/** Past this age a missing death date more likely means it's unknown. */
const OLD = 80;
/** Ages judged by eye are off by about this much either side. */
const AGE_SLACK = 6;
/** How far back an undated image could be from: it may be a painting. */
const EARLIEST = 1500;

/** How much of `span` lies before `year`, 0 to 1. */
function shareBefore(span: Span, year: number): number {
  if (year >= span.max) return 1;
  if (year <= span.min) return 0;
  return (year - span.min) / (span.max - span.min);
}

const overlaps = (span: Span, year: number) => span.min < year + 1 && Math.max(span.max, span.min + 0.01) > year;

/** How likely someone was alive during `year`, 0 to 1. An estimated death is
 * a range of most of a lifetime, so only its two ends say anything. */
export function aliveIn(person: Pick<MatchPerson, "birth" | "death">, year: number, maxAge: number = DEFAULT_LIVING.maxAge): number {
  const { birth, death } = person;
  let chance = !birth ? NO_BIRTH
    : birth.estimated ? ESTIMATE_COUNTS * Math.max(OUTSIDE_ESTIMATE, shareBefore(birth, year + 1))
    : shareBefore(birth, year + 1);
  if (death && !death.estimated) {
    chance *= 1 - shareBefore(death, year);
    // Only a death date: they can't have been born more than a lifetime before.
    if (!birth && year < death.min - maxAge) chance = 0;
    return chance;
  }
  if (death && year > death.max) chance *= OUTSIDE_ESTIMATE;
  if (birth && !(death && year < death.min)) {
    const youngest = year - birth.max;
    const old = Math.min(OLD, maxAge - 1);
    if (youngest > old) chance *= Math.max(birth.estimated ? OUTSIDE_ESTIMATE : 0, (maxAge - youngest) / (maxAge - old));
  }
  return chance;
}

/** How well a typed age suits someone in `year`, 0 to 1. */
export function ageFit(birth: Span | null, year: number, age: AgeRange | null | undefined): number {
  if (!age) return 1;
  if (!birth) return NO_BIRTH;
  if (birth.estimated) {
    // The average over the births it could be: a wide estimate suits many
    // ages a little, and none as well as a recorded date does. Only births
    // before the photo: aliveIn() has already counted the chance of a later one.
    const step = (Math.max(birth.min, Math.min(birth.max, year + 1)) - birth.min) / ESTIMATE_STEPS;
    let sum = 0;
    for (let i = 0; i < ESTIMATE_STEPS; i++) {
      const born = birth.min + (i + 0.5) * step;
      sum += ageFit({ min: born, max: born }, year, age);
    }
    return Math.max(OUTSIDE_ESTIMATE, sum / ESTIMATE_STEPS);
  }
  // How far the ages they could have been are from the ones typed.
  const youngest = year - birth.max;
  const oldest = year + 1 - birth.min;
  const off = Math.max(0, age.min - oldest, youngest - age.max);
  return Math.max(0, 1 - off / AGE_SLACK);
}

/** What the face looks like to whoever is naming it. */
export type FaceGender = "F" | "M" | "U";
/** Person.gender's numbers (gen/lib/person.py). */
const FEMALE = 0;
const MALE = 1;

/** Rules out only the opposite of what's recorded: someone recorded as
 * unknown or other could be either, but comes after a sure match. */
export function genderFit(gender: number, face: FaceGender): number {
  if (face === "U") return 1;
  if (gender === (face === "M" ? MALE : FEMALE)) return 1;
  return gender === MALE || gender === FEMALE ? 0 : 0.5;
}

/** How likely each year is for the photo; weights add up to 1. */
export type PhotoYears = { year: number; weight: number }[];

function scaled(years: PhotoYears): PhotoYears | null {
  const total = years.reduce((sum, y) => sum + y.weight, 0);
  return total > 0 ? years.filter((y) => y.weight > 0).map((y) => ({ year: y.year, weight: y.weight / total })) : null;
}

/** The years a photo could be from: its own date (or its event's) when
 * there is one, narrowed to when everyone marked in it was alive and, where
 * their ages were typed, about that old. A date they contradict (often the
 * day it was scanned) gives way to them, unless it's `sure`: typed by
 * someone looking at the photo. */
export function photoYears(
  date: Span | null,
  marked: readonly Pick<MatchPerson, "handle" | "birth" | "death">[],
  ages: ReadonlyMap<string, AgeRange> = new Map(),
  { sure = false, now = new Date().getFullYear(), maxAge, around = [] }: {
    sure?: boolean;
    now?: number;
    maxAge?: number;
    /** When the kind of occasion it shows took place, each with how much it
     * counts: those years are likelier. */
    around?: readonly { span: Span; weight: number }[];
  } = {},
): PhotoYears {
  const evenly = (from: number, to: number): PhotoYears => {
    const years: PhotoYears = [];
    for (let year = from; year <= to; year++) years.push({ year, weight: 1 });
    return years;
  };
  const occasion = (year: number) =>
    !around.length ? 1 : NO_SUCH_EVENT + around.reduce((sum, { span, weight }) => sum + (overlaps(span, year) ? weight / Math.max(1, span.max - span.min) : 0), 0);
  const narrowed = (years: PhotoYears) =>
    scaled(years.map(({ year, weight }) => ({
      year,
      weight: occasion(year) * marked.reduce((w, p) => w * aliveIn(p, year, maxAge) * ageFit(p.birth, year, ages.get(p.handle)), weight),
    })));
  const ever = evenly(EARLIEST, now);
  // A date that ends exactly on New Year doesn't reach into that year.
  const dated = date && evenly(Math.floor(date.min), Math.max(Math.floor(date.min), Math.ceil(date.max) - 1));
  return (dated && (narrowed(dated) ?? (sure ? scaled(dated) : null))) ?? narrowed(ever) ?? scaled(dated ?? ever)!;
}

/** The middle year, and how many years the likeliest four fifths cover. */
export function yearSummary(years: PhotoYears): { year: number; width: number } {
  const at = (share: number) => {
    let sum = 0;
    for (const y of years) {
      sum += y.weight;
      if (sum >= share - 1e-9) return y.year;
    }
    return years[years.length - 1].year;
  };
  return { year: at(0.5), width: at(0.9) - at(0.1) };
}

export interface Match {
  person: Candidate;
  score: number;
  /** The marked person they're most closely related to. */
  relativeOf: string | null;
  /** A place of theirs the photo belongs to. */
  place: string | null;
  /** The occasion, when they took part in it. */
  event: FamilyEvent | null;
}

/** How much someone belongs in the photo in a given year, not counting what
 * the face looks like, and why. */
function belonging(person: Candidate, occasion: OccasionFit | null | undefined): (year: number) => { near: number; kin: [string, number][]; part: FamilyEvent | null } {
  const events = (occasion?.events ?? []).map((event) => ({ event, span: dateSpan(event.date) }));
  const theirs = events.filter((e) => e.event.people.includes(person.handle));
  const invited = events.filter((e) => e.event.people.some((h) => occasion!.familyOf(h).has(person.handle)));
  return (year) => {
    const kin = [...person.kin].map(([handle, closeness]): [string, number] => [handle, closeness * togetherIn(person.joined?.get(handle), year)]);
    let near = (person.attached ? ATTACHED : 0) + kin.reduce((sum, [, add]) => sum + add, 0);
    const now = (e: { span: Span | null }) => !e.span || overlaps(e.span, year);
    const part = theirs.find(now)?.event ?? null;
    if (part) near += TOOK_PART;
    else if (invited.some(now)) near *= GUEST;
    return { near, kin, part };
  };
}

/** A face in the photo nobody has named yet, by what it looks like. */
export interface OtherFace {
  age: AgeRange | null;
  gender: FaceGender;
}
/** What the other unnamed faces say about this one. */
export interface OtherFaces {
  /** The years, narrowed to those when somebody fits each of them. */
  years: PhotoYears;
  /** How likely someone isn't one of the others, 0 to 1. */
  free: (person: Candidate, year: number) => number;
}
/** The chance a face is somebody who isn't among the candidates at all. */
const STRANGER = 0.05;
/** The ages people in photos mostly are, to say how likely a stranger is to
 * be the one typed. */
const USUAL_AGES = 70;

function stranger({ age, gender }: OtherFace): number {
  return STRANGER * (age ? Math.min(1, (age.max - age.min + AGE_SLACK) / USUAL_AGES) : 1) * (gender === "U" ? 1 : 0.5);
}

/** Judges the faces together: a year counts for as much as the family of
 * that year has someone to suit every face, and nobody is two faces. The
 * second part takes the others one at a time, which is exact for two faces
 * and close enough for more. */
export function weighFaces(
  candidates: readonly Candidate[],
  years: PhotoYears,
  faces: readonly OtherFace[],
  { maxAge, occasion = null }: { maxAge?: number; occasion?: OccasionFit | null } = {},
): OtherFaces {
  const telling = faces.filter((f) => f.age || f.gender !== "U");
  if (!telling.length) return { years, free: () => 1 };
  const belongs = new Map(candidates.map((p) => [p, belonging(p, occasion)]));
  const weights = years.map(({ year }) => candidates
    .map((person) => ({ person, alive: aliveIn(person, year, maxAge) }))
    .filter((c) => c.alive > 0)
    .map(({ person, alive }) => ({ person, weight: alive * belongs.get(person)!(year).near })));
  // Against the year with the most family there, not each year's own: with
  // few of them alive, a face is that much likelier to be a stranger.
  const most = Math.max(...weights.map((all) => all.reduce((sum, w) => sum + w.weight, 0))) || 1;
  /** By year: everyone's share of each face, by handle, and their sum. */
  const shares = new Map(years.map(({ year }, y) => [year, telling.map((face) => {
    const of = new Map<string, number>();
    let sum = 0;
    for (const { person, weight } of weights[y]) {
      const share = (weight / most) * genderFit(person.gender, face.gender) * ageFit(person.birth, year, face.age);
      if (!share) continue;
      of.set(person.handle, share);
      sum += share;
    }
    return { stranger: stranger(face), sum, of };
  })]));
  return {
    years: scaled(years.map(({ year, weight }) => ({ year, weight: shares.get(year)!.reduce((w, s) => w * (s.stranger + s.sum), weight) }))) ?? years,
    free: (person, year) => (shares.get(year) ?? []).reduce((w, s) => (w * (s.stranger + s.sum - (s.of.get(person.handle) ?? 0))) / (s.stranger + s.sum), 1),
  };
}

/** The likeliest people first. People who can't be in it (not yet born,
 * already dead, not yet in the family, nowhere near the typed age, or of the
 * other gender) are left out. */
export function rankPeople(
  candidates: readonly Candidate[],
  years: PhotoYears,
  { age = null, gender = "U", places = [], maxAge, occasion = null, free = () => 1 }: {
    age?: AgeRange | null;
    gender?: FaceGender;
    places?: readonly string[];
    maxAge?: number;
    occasion?: OccasionFit | null;
    /** From weighFaces(), with its years. */
    free?: OtherFaces["free"];
  } = {},
): Match[] {
  const matches: Match[] = [];
  for (const person of candidates) {
    const suits = genderFit(person.gender, gender);
    if (!suits) continue;
    const belongs = belonging(person, occasion);
    let fit = 0;
    let score = 0;
    /** What each relation adds, over the years. */
    const adds = new Map<string, number>();
    /** The likeliest event they were part of. */
    let part: { event: FamilyEvent; weight: number } | null = null;
    for (const { year, weight } of years) {
      const base = weight * aliveIn(person, year, maxAge) * ageFit(person.birth, year, age);
      if (!base) continue;
      fit += base;
      const { near, kin, part: event } = belongs(year);
      for (const [handle, add] of kin) adds.set(handle, (adds.get(handle) ?? 0) + base * add);
      if (event && (!part || base > part.weight)) part = { event, weight: base };
      score += base * near * free(person, year);
    }
    // Dead, unborn, the wrong age, or not in the family yet.
    if (fit < 0.02 || score < 0.002) continue;
    const place = places.find((p) => person.places.has(p)) ?? null;
    const [closest] = [...adds].filter(([, a]) => a > 0).sort((a, b) => b[1] - a[1]);
    matches.push({ person, score: score * suits * (place ? SAME_PLACE : 1), relativeOf: closest?.[0] ?? null, place, event: part?.event ?? null });
  }
  return matches.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
}
