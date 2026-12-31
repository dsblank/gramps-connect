// "About Frederick": a person's life in a few sentences, put together from
// their records each time it's shown and never saved. Which sentences there
// are and what goes in them; loading is in lifeInBriefApi.ts, showing in
// components/related/LifeInBrief.tsx.
//
// Most sentences are Gramps' own (its reports' libnarrate.py), so they come
// translated in every language Gramps has. They are looked up by their exact
// English, so what's built here has to match Gramps' to the letter. The rest
// are ours, with {name} placeholders instead of %(name)s.
//
// A family's paragraph is in familyInBrief.ts, which uses the parts here.
//
// Pure module (no network, no DOM).
import { gregorianYmd, Modifier, type GrampsDate } from "@gramps-connect/gramps-date";
import { N_ } from "../i18n/marker";
import { storedOn } from "./lifeEstimate/attributes";
import { dateDays, type Days } from "./lifeEstimate/estimate";
import { shortFullName, shortGivenName, type RawName } from "./nameDisplay";

export interface BriefEvent {
  handle: string;
  type?: string;
  date?: GrampsDate | null;
  place?: string;
  description?: string;
}
export interface BriefPerson {
  handle: string;
  gender?: number;
  primary_name?: RawName;
  event_ref_list?: { ref: string; role?: string }[];
  birth_ref_index?: number;
  death_ref_index?: number;
  attribute_list?: unknown[];
}
export interface BriefFamily {
  handle: string;
  type?: string;
  father_handle?: string | null;
  mother_handle?: string | null;
  event_ref_list?: { ref: string; role?: string }[];
  child_ref_list?: { ref: string; frel?: string; mrel?: string }[];
}
export interface LifeRecords {
  person: BriefPerson;
  parentFamilies: BriefFamily[];
  families: BriefFamily[];
  /** Parents and partners. */
  people: ReadonlyMap<string, BriefPerson>;
  /** The person's events, their families', their parents' births and deaths. */
  events: ReadonlyMap<string, BriefEvent>;
}

/** What fills a placeholder. */
export type Part =
  | { kind: "text"; text: string }
  | { kind: "person"; handle: string; name: string }
  | { kind: "date"; event: string; date: GrampsDate }
  | { kind: "place"; handle: string; date?: GrampsDate | null; event: string }
  | { kind: "age"; years: number; about: boolean; /** "31 years", in English too. */ words?: boolean }
  /** Things with when each was recorded in brackets: "farmer (1860, 1870)". */
  | { kind: "list"; items: ListItem[]; more: number };

export interface ListItem {
  what: Exclude<Part, { kind: "list" }>;
  when: { event: string; date: GrampsDate }[];
}

export interface Sentence {
  english: string;
  /** Gramps' own, with %(name)s placeholders. */
  gramps: boolean;
  parts: Record<string, Part>;
  /** The whole sentence is a link to this family. */
  family?: string;
}

const DAYS_IN_YEAR = 365.2425;
const NOT_BY_BIRTH = new Set(["Adopted", "Stepchild", "Sponsored", "Foster", "None"]);
const AFTER_DEATH = new Set(["Burial", "Cremation"]);
export const HOMES = new Set(["Residence", "Census"]);
/** More than this many places or occupations are only counted. */
const MOST_LISTED = 5;
/** Longer than this, an occupation is a story about it. */
const LONGEST_OCCUPATION = 60;
export const MARRIAGES = ["Marriage", "Alternate Marriage"];

export const MALE = 1, FEMALE = 0;
const pick = <T,>(gender: number | undefined, male: T, female: T, unknown: T): T =>
  gender === MALE ? male : gender === FEMALE ? female : unknown;

/** Their name in a sentence, without commas left at its ends ("Munderic,"). */
export const nameOf = (who: BriefPerson | undefined) => trimmed(shortFullName(who?.primary_name ?? {}));
export const givenNameOf = (who: BriefPerson | undefined) => trimmed(shortGivenName(who?.primary_name ?? {}));
const trimmed = (name: string) => name.replace(/^[,\s]+|[,\s]+$/g, "");

/** The placeholder Gramps' sentences have for the person's name. */
const nameKey = (gender: number | undefined) => pick(gender, "male_name", "female_name", "unknown_gender_name");

/** A date someone can read as one: not empty, not just text. */
export function usable(date: GrampsDate | null | undefined): date is GrampsDate {
  return !!date && date.modifier !== Modifier.TEXTONLY && (date.dateval?.[2] ?? 0) !== 0;
}

/** Gramps says "on 27 May 1811", "in May 1811" and "about 1811". */
export function dateForm(date: GrampsDate, bareYears: boolean): "full" | "partial" | "modified" {
  if (date.modifier !== Modifier.NONE || date.quality) return "modified";
  if (bareYears && !date.dateval[1]) return "modified";
  return date.dateval[0] ? "full" : "partial";
}

export function eventAt(who: BriefPerson, index: number | undefined, events: LifeRecords["events"]): BriefEvent | undefined {
  const ref = index !== undefined && index >= 0 ? who.event_ref_list?.[index]?.ref : undefined;
  return ref ? events.get(ref) : undefined;
}

export function ownEvent(who: BriefPerson, types: ReadonlySet<string>, events: LifeRecords["events"]): BriefEvent | undefined {
  for (const { ref, role } of who.event_ref_list ?? []) {
    const event = events.get(ref);
    if (event && types.has(event.type ?? "") && (role ?? "Primary") === "Primary") return event;
  }
  return undefined;
}

/** Whether someone is certainly no longer living, by what's recorded or how
 * long ago they were born. Anyone else might be, and then their age isn't
 * worked out for them. */
export function hasDied(who: BriefPerson, events: LifeRecords["events"], today: number, maxAge: number): boolean {
  if ((who.death_ref_index ?? -1) >= 0 || ownEvent(who, AFTER_DEATH, events)) return true;
  const stored = storedOn(who.attribute_list);
  const latest = (name: string) => Number(stored.find((e) => e.name === name)?.value ?? Infinity);
  if (latest("death_est_max") < today) return true;
  const born = dateDays(eventAt(who, who.birth_ref_index, events)?.date)?.max ?? latest("birth_est_max");
  return born + maxAge * DAYS_IN_YEAR < today;
}

/** Whole years from one day number to another. */
function yearsBetween(from: number, to: number): number {
  const [y1, m1, d1] = gregorianYmd(from);
  const [y2, m2, d2] = gregorianYmd(to);
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

/** Dates this far apart in what they allow say too little about an age. */
const WIDEST = 10;

/** An age, "about" when the dates leave more than one possible; null when
 * they leave too many, or can't be right. */
export function ageAt(birth: GrampsDate | null | undefined, then: GrampsDate | null | undefined, least: number, most: number): Part | null {
  const from: Days | null = dateDays(birth);
  const to: Days | null = dateDays(then);
  if (!from || !to || ![from.min, from.max, to.min, to.max].every(Number.isFinite)) return null;
  const low = yearsBetween(from.max, to.min);
  const high = yearsBetween(from.min, to.max);
  if (high - low > WIDEST) return null;
  const years = Math.round((low + high) / 2);
  return years < least || years > most ? null : { kind: "age", years, about: low !== high };
}

/** " in %(place)s" and " on %(date)s", and what goes in them. `names` are
 * the sentence's own names for the date in each form. */
function whenAndWhereIn(bareYears: boolean, event: BriefEvent | undefined, names: Record<"full" | "partial" | "modified", string>, placeName: string) {
  const parts: Record<string, Part> = {};
  let text = "";
  if (event && usable(event.date)) {
    const form = dateForm(event.date, bareYears);
    text += `${{ full: " on", partial: " in", modified: "" }[form]} %(${names[form]})s`;
    parts[names[form]] = { kind: "date", event: event.handle, date: event.date };
  }
  if (event?.place) {
    text += ` in %(${placeName})s`;
    parts[placeName] = { kind: "place", handle: event.place, date: event.date, event: event.handle };
  }
  return { text, parts };
}

/** A date's year or years, keeping "about", "before" and so on. */
export function yearsOnly(date: GrampsDate): GrampsDate {
  const [, , year, slash, , , ...stop] = date.dateval;
  // A compound date's second half: [day, month, year, slash].
  const dateval = (stop.length ? [0, 0, year, slash, 0, 0, ...stop] : [0, 0, year, slash]) as GrampsDate["dateval"];
  return { ...date, dateval };
}

/** The same thing recorded several times is listed once, with each year. */
export function listOf(found: { key: string; what: ListItem["what"]; event?: BriefEvent }[]): Part | null {
  const items = new Map<string, ListItem & { from: number }>();
  for (const { key, what, event } of [...found].sort((a, b) => (sortval(a.event) === sortval(b.event) ? 0 : sortval(a.event) - sortval(b.event)))) {
    const item = items.get(key) ?? { what, when: [], from: sortval(event) };
    items.set(key, item);
    if (!event || !usable(event.date)) continue;
    const date = yearsOnly(event.date);
    if (!item.when.some((w) => String(w.date.dateval) === String(date.dateval) && w.date.modifier === date.modifier)) item.when.push({ event: event.handle, date });
  }
  const all = [...items.values()].map(({ what, when }) => ({ what, when }));
  return all.length ? { kind: "list", items: all.slice(0, MOST_LISTED), more: Math.max(0, all.length - MOST_LISTED) } : null;
}

/** Where they lived and what they did. Not for someone who may be living. */
function homesAndWork(person: BriefPerson, families: BriefFamily[], events: LifeRecords["events"]): Sentence[] {
  const out: Sentence[] = [];
  const own = (person.event_ref_list ?? []).filter((r) => (r.role ?? "Primary") === "Primary").flatMap(({ ref }) => events.get(ref) ?? []);
  const shared = families.flatMap((f) => (f.event_ref_list ?? []).flatMap(({ ref }) => events.get(ref) ?? []));
  const places = listOf([...own, ...shared].filter((e) => e.place && HOMES.has(e.type ?? "")).map((event) => ({
    key: event.place!, event, what: { kind: "place", handle: event.place!, date: event.date, event: event.handle },
  })));
  if (places) {
    out.push({
      english: pick(person.gender, N_("He lived in {places}."), N_("She lived in {places}."), N_("This person lived in {places}.")),
      gramps: false, parts: { places },
    });
  }
  const jobs = [
    ...own.filter((e) => e.type === "Occupation").map((event) => ({ text: event.description, event })),
    ...((person.attribute_list ?? []) as { type?: unknown; value?: string }[]).filter((a) => a.type === "Occupation").map((a) => ({ text: a.value, event: undefined })),
  ].map(({ text, event }) => ({ text: (text ?? "").trim().replace(/[.,;\s]+$/, ""), event }));
  const occupations = listOf(jobs.filter(({ text }) => text && text.length <= LONGEST_OCCUPATION).map(({ text, event }) => ({
    key: text.toLowerCase(), event, what: { kind: "text", text },
  })));
  if (occupations) {
    out.push({
      english: pick(person.gender, N_("His occupation was recorded as {occupations}."), N_("Her occupation was recorded as {occupations}."), N_("This person's occupation was recorded as {occupations}.")),
      gramps: false, parts: { occupations },
    });
  }
  return out;
}

/** The sort value a marriage goes by; without a date, after the others. */
const sortval = (event: BriefEvent | undefined) => (usable(event?.date) && event.date.sortval) || Infinity;

/** `bareYears`: a year alone takes no "in" (grampsSentences.ts's
 * yearsStandAlone). */
export function lifeInBrief({ person, parentFamilies, families, people, events }: LifeRecords, today: number, maxAge: number, bareYears = false): Sentence[] {
  const whenAndWhere = whenAndWhereIn.bind(null, bareYears);
  const out: Sentence[] = [];
  const { gender } = person;
  const pronoun = pick(gender, "He", "She", "This person");
  const name = nameOf(person);
  // The first sentence has their name in it, the others "He" or "She".
  let named = false;
  const subject = (key: string, parts: Record<string, Part>): string => {
    if (named || !name) return pronoun;
    named = true;
    parts[key] = { kind: "text", text: name };
    return `%(${key})s`;
  };
  const gramps = (english: string, parts: Record<string, Part>) => out.push({ english, gramps: true, parts });
  const died = hasDied(person, events, today, maxAge);
  const personPart = (handle: string | null | undefined): Part | null => {
    const who = handle ? people.get(handle) : undefined;
    const text = nameOf(who);
    return who && text ? { kind: "person", handle: who.handle, name: text } : null;
  };

  const birth = eventAt(person, person.birth_ref_index, events);
  const born = whenAndWhere(birth, { full: "birth_date", partial: "month_year", modified: "modified_date" }, "birth_place");
  if (born.text) {
    gramps(`${subject(nameKey(gender), born.parts)} was born${born.text}.`, born.parts);
  } else {
    // Often all an old church register has.
    const baptism = ownEvent(person, new Set(["Baptism"]), events);
    const christening = baptism ? undefined : ownEvent(person, new Set(["Christening"]), events);
    const { text, parts } = baptism
      ? whenAndWhere(baptism, { full: "baptism_date", partial: "month_year", modified: "modified_date" }, "baptism_place")
      : whenAndWhere(christening, { full: "christening_date", partial: "month_year", modified: "modified_date" }, "christening_place");
    if (text) gramps(`${subject(nameKey(gender), parts)} was ${baptism ? "baptized" : "christened"}${text}%(endnotes)s.`, parts);
  }

  // Parents by birth: a stepfather isn't who someone is the son of.
  const parents = parentFamilies.map((family) => {
    const ref = family.child_ref_list?.find((r) => r.ref === person.handle);
    return {
      father: NOT_BY_BIRTH.has(ref?.frel ?? "") ? null : personPart(family.father_handle),
      mother: NOT_BY_BIRTH.has(ref?.mrel ?? "") ? null : personPart(family.mother_handle),
    };
  }).find((p) => p.father || p.mother);
  if (parents) {
    const { father, mother } = parents;
    const ageOf = (part: Part | null) => {
      const who = part?.kind === "person" ? people.get(part.handle) : undefined;
      if (!who || !died || !hasDied(who, events, today, maxAge)) return null;
      return ageAt(eventAt(who, who.birth_ref_index, events)?.date, birth?.date, 10, 90);
    };
    const fatherAge = ageOf(father);
    const motherAge = ageOf(mother);
    if (father && mother && fatherAge && motherAge && named) {
      out.push({
        english: pick(
          gender,
          N_("When he was born, his father, {father}, was {fatherAge} and his mother, {mother}, was {motherAge}."),
          N_("When she was born, her father, {father}, was {fatherAge} and her mother, {mother}, was {motherAge}."),
          N_("When this person was born, their father, {father}, was {fatherAge} and their mother, {mother}, was {motherAge}."),
        ),
        gramps: false,
        parts: { father, mother, fatherAge, motherAge },
      });
    } else {
      const parts: Record<string, Part> = { ...(father && { father }), ...(mother && { mother }) };
      // Gramps' sentences here have %(male_name)s for an unknown gender too.
      const who = subject(pick(gender, "male_name", "female_name", "male_name"), parts);
      const of = [father && "%(father)s", mother && "%(mother)s"].filter(Boolean).join(" and ");
      gramps(`${who} ${died ? "was" : "is"} the ${pick(gender, "son", "daughter", "child")} of ${of}.`, parts);
    }
  }

  const marriages = families
    .map((family) => {
      const own = (family.event_ref_list ?? []).flatMap(({ ref }) => events.get(ref) ?? []);
      const wedding = MARRIAGES.map((type) => own.find((e) => e.type === type)).find(Boolean);
      const other = family.father_handle === person.handle ? family.mother_handle : family.father_handle;
      return { family, wedding, spouse: personPart(other) };
    })
    .sort((a, b) => {
      const [x, y] = [sortval(a.wedding), sortval(b.wedding)];
      return x === y ? 0 : x - y;
    });
  let before = false;
  for (const { family, wedding, spouse } of marriages) {
    const married = !!wedding || family.type === "Married";
    if (spouse && !married && (family.type ?? "Unknown") === "Unknown") {
      // Nobody said what they were to each other.
      out.push({ english: N_("{partner} is recorded as a partner."), gramps: false, parts: { partner: spouse } });
    } else if (spouse) {
      const verb = married ? "married" : family.type === "Unmarried" ? "had an unmarried relationship with" : "had a relationship with";
      const { text, parts } = whenAndWhere(wedding, { full: "full_date", partial: "partial_date", modified: "modified_date" }, "place");
      gramps(`${pronoun} ${before ? "also " : ""}${verb} %(spouse)s${text}%(endnotes)s.`, { ...parts, spouse });
      before = true;
    }
    const count = family.child_ref_list?.length ?? 0;
    if (count) {
      out.push({
        english: count === 1 ? N_("One child is recorded.") : N_("{count} children are recorded."),
        gramps: false,
        parts: { count: { kind: "text", text: String(count) } },
        family: family.handle,
      });
    }
  }

  if (died) out.push(...homesAndWork(person, families, events));

  if (out.length) named = true;
  const death = eventAt(person, person.death_ref_index, events);
  const dying = whenAndWhere(death, { full: "death_date", partial: "month_year", modified: "death_date" }, "death_place");
  const age = death && ageAt(birth?.date, death.date, 2, 125);
  if (age) {
    dying.text += " at the age of %(age)s";
    dying.parts.age = age;
  }
  if (dying.text) gramps(`${subject(nameKey(gender), dying.parts)} died${dying.text}.`, dying.parts);

  const burial = ownEvent(person, new Set(["Burial"]), events);
  const buried = whenAndWhere(burial, { full: "burial_date", partial: "month_year", modified: "modified_date" }, "burial_place");
  if (buried.text) gramps(`${subject(nameKey(gender), buried.parts)} was buried${buried.text}%(endnotes)s.`, buried.parts);

  // Only a count of children isn't worth a paragraph.
  return out.every((s) => s.family) ? [] : out;
}
