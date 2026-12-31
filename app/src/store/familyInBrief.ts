// "About Frederick and Susanna": a couple's life together in a few sentences,
// on their family's page. What their own paragraphs (lifeInBrief.ts) don't
// say: how old they were at the wedding, who the children are, where the
// family lived, and how long the marriage lasted. Their births, parents,
// work and burials are left to those.
//
// Gramps' reports only tell a marriage from one person's side ("He married
// ..."), so all the sentences are the app's own.
//
// Pure module (no network, no DOM).
import { Modifier } from "@gramps-connect/gramps-date";
import { N_ } from "../i18n/marker";
import { dateDays } from "./lifeEstimate/estimate";
import {
  ageAt, dateForm, eventAt, FEMALE, givenNameOf, hasDied, HOMES, listOf, MALE, MARRIAGES, nameOf, ownEvent, usable, yearsOnly,
  type BriefEvent, type BriefFamily, type BriefPerson, type ListItem, type Part, type Sentence,
} from "./lifeInBrief";

export interface FamilyRecords {
  family: BriefFamily;
  /** The parents and the children. */
  people: ReadonlyMap<string, BriefPerson>;
  /** The family's events, the parents' own, and the children's births. */
  events: ReadonlyMap<string, BriefEvent>;
}

/** Of a child without a birth, how many events are looked through for a
 * baptism. */
export const FIRST_EVENTS = 3;
/** More children than this are only counted. */
const MOST_CHILDREN = 12;
const BAPTISMS = new Set(["Baptism", "Christening"]);
/** Also a type someone made up, such as "Separation". */
const ENDINGS = /divorc|annul|separat/i;

/** The couple, when both are recorded with a name. */
function coupleOf({ family, people }: FamilyRecords): [BriefPerson, BriefPerson] | null {
  const father = people.get(family.father_handle ?? "");
  const mother = people.get(family.mother_handle ?? "");
  return father && mother && nameOf(father) && nameOf(mother) ? [father, mother] : null;
}

/** What the two are called, for the paragraph's title. */
export function coupleNames(records: FamilyRecords): { father: string; mother: string } | null {
  const couple = coupleOf(records);
  return couple && { father: givenNameOf(couple[0]), mother: givenNameOf(couple[1]) };
}

const personPart = (who: BriefPerson, name: string): ListItem["what"] => ({ kind: "person", handle: who.handle, name });

function weddingSentence(wedding: BriefEvent | undefined, bareYears: boolean): Sentence {
  const parts: Record<string, Part> = {};
  const form = wedding && usable(wedding.date) ? dateForm(wedding.date, bareYears) : "none";
  if (wedding && form !== "none") parts.date = { kind: "date", event: wedding.handle, date: wedding.date! };
  if (wedding?.place) parts.place = { kind: "place", handle: wedding.place, date: wedding.date, event: wedding.handle };
  const english = wedding?.place
    ? {
        full: N_("{father} and {mother} were married on {date} in {place}."),
        partial: N_("{father} and {mother} were married in {date} in {place}."),
        modified: N_("{father} and {mother} were married {date} in {place}."),
        none: N_("{father} and {mother} were married in {place}."),
      }[form]
    : {
        full: N_("{father} and {mother} were married on {date}."),
        partial: N_("{father} and {mother} were married in {date}."),
        modified: N_("{father} and {mother} were married {date}."),
        none: N_("{father} and {mother} were married."),
      }[form];
  return { english, gramps: false, parts };
}

function childrenSentence({ family, people, events }: FamilyRecords): Sentence | null {
  const count = family.child_ref_list?.length ?? 0;
  if (!count) return null;
  const parts: Record<string, Part> = { count: { kind: "text", text: String(count) } };
  // In the family's own order, as in the list of children.
  const items = (family.child_ref_list ?? []).flatMap(({ ref }): ListItem[] => {
    const child = people.get(ref);
    const name = givenNameOf(child);
    if (!child || !name) return [];
    const born = eventAt(child, child.birth_ref_index, events) ?? ownEvent(child, BAPTISMS, events);
    return [{ what: personPart(child, name), when: born && usable(born.date) ? [{ event: born.handle, date: yearsOnly(born.date) }] : [] }];
  }).slice(0, MOST_CHILDREN);
  if (!items.length) {
    return { english: count === 1 ? N_("One child is recorded.") : N_("{count} children are recorded."), gramps: false, parts };
  }
  parts.children = { kind: "list", items, more: count - items.length };
  return { english: count === 1 ? N_("One child is recorded: {children}.") : N_("{count} children are recorded: {children}."), gramps: false, parts };
}

/** Where they lived as a family: its own events, and those both are in. */
function homes(family: BriefFamily, [father, mother]: [BriefPerson, BriefPerson], events: FamilyRecords["events"]): Sentence | null {
  const hers = new Set((mother.event_ref_list ?? []).map((r) => r.ref));
  const refs = new Set([...(family.event_ref_list ?? []), ...(father.event_ref_list ?? []).filter((r) => hers.has(r.ref))].map((r) => r.ref));
  const places = listOf([...refs].flatMap((ref) => events.get(ref) ?? []).filter((e) => e.place && HOMES.has(e.type ?? "")).map((event) => ({
    key: event.place!, event, what: { kind: "place", handle: event.place!, date: event.date, event: event.handle },
  })));
  return places && { english: N_("They lived in {places}."), gramps: false, parts: { places } };
}

/** A year that stands on its own: not "about 1877" or "1877 or 1878". */
const exactYear = (event: BriefEvent | undefined): Part | null =>
  event && usable(event.date) && event.date.modifier === Modifier.NONE && !event.date.quality
    ? { kind: "date", event: event.handle, date: yearsOnly(event.date) }
    : null;

/** How the marriage ended, and after how long. */
function ending(family: BriefFamily, couple: [BriefPerson, BriefPerson], wedding: BriefEvent | undefined, events: FamilyRecords["events"]): Sentence | null {
  const own = (family.event_ref_list ?? []).flatMap(({ ref }) => events.get(ref) ?? []);
  const divorce = own.find((e) => e.type === "Divorce");
  if (divorce) {
    const year = exactYear(divorce);
    return year
      ? { english: N_("They were divorced in {year}."), gramps: false, parts: { year } }
      : { english: N_("They were later divorced."), gramps: false, parts: {} };
  }
  if (!wedding || own.some((e) => ENDINGS.test(e.type ?? ""))) return null;
  // Whoever died first, when their dates leave no doubt about it.
  const deaths = couple.map((who) => {
    const event = eventAt(who, who.death_ref_index, events);
    return { who, event, days: dateDays(event?.date) };
  });
  const [a, b] = deaths;
  if (!a.days || !b.days) return null;
  const first = a.days.max < b.days.min ? a : b.days.max < a.days.min ? b : null;
  const lasted = first && ageAt(wedding.date, first.event?.date, 2, 90);
  if (!first || lasted?.kind !== "age") return null;
  const parts: Record<string, Part> = { years: { ...lasted, words: true } };
  const year = exactYear(first.event);
  const [him, her] = [MALE, FEMALE].map((gender) => first.who.gender === gender && couple.filter((p) => p.gender === gender).length === 1);
  if (!year || !(him || her)) return { english: N_("They were married for {years}."), gramps: false, parts };
  return {
    english: him ? N_("They were married for {years}, until his death in {year}.") : N_("They were married for {years}, until her death in {year}."),
    gramps: false, parts: { ...parts, year },
  };
}

/** `bareYears`: a year alone takes no "in" (grampsSentences.ts's
 * yearsStandAlone). Nothing unless both of the couple are recorded: about one
 * person, their own page says it better. */
export function familyInBrief(records: FamilyRecords, today: number, maxAge: number, bareYears = false): Sentence[] {
  const { family, events } = records;
  const couple = coupleOf(records);
  if (!couple) return [];
  const [father, mother] = couple;
  const both = { father: personPart(father, nameOf(father)), mother: personPart(mother, nameOf(mother)) };
  const own = (family.event_ref_list ?? []).flatMap(({ ref }) => events.get(ref) ?? []);
  const wedding = MARRIAGES.map((type) => own.find((e) => e.type === type)).find(Boolean);
  // As in a person's paragraph, for those who may be living: no ages, homes
  // or how it ended.
  const died = couple.every((who) => hasDied(who, events, today, maxAge));
  const out: (Sentence | null)[] = [];

  if (wedding || family.type === "Married") {
    const sentence = weddingSentence(wedding, bareYears);
    out.push({ ...sentence, parts: { ...sentence.parts, ...both } });
  } else {
    out.push({
      english: family.type === "Unmarried" ? N_("{father} and {mother} were partners, but not married.") : N_("{father} and {mother} are recorded as partners."),
      gramps: false, parts: both,
    });
  }
  const man = couple.find((p) => p.gender === MALE);
  const woman = couple.find((p) => p.gender === FEMALE);
  if (died && wedding && man && woman) {
    const [his, her] = [man, woman].map((who) => ageAt(eventAt(who, who.birth_ref_index, events)?.date, wedding.date, 10, 100));
    if (his && her) out.push({ english: N_("He was {his} and she was {her}."), gramps: false, parts: { his, her } });
  }
  out.push(childrenSentence(records));
  if (died) out.push(homes(family, couple, events), ending(family, couple, wedding, events));
  return out.filter((s) => s !== null);
}
