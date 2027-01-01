// Turns records, in Gramps' own form or the REST form, into what
// estimate.ts works from. Pure module (no network, no DOM).
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { EVENT_ROLE_TYPE_VALUES, EVENT_TYPE_VALUES } from "../../data/grampsTypeTables";
import type { Shown } from "./alive";
import { dateDays, type Days, type LifeFamily, type LifePerson } from "./estimate";

type TypeValue = string | { value?: number; string?: string } | null | undefined;

interface Ref {
  ref: string;
  role?: TypeValue;
  private?: boolean;
}
export interface PersonFacts {
  handle: string;
  gramps_id?: string;
  private?: boolean;
  birth_ref_index: number | null;
  death_ref_index: number | null;
  event_ref_list: Ref[] | null;
}
export interface FamilyFacts {
  handle: string;
  private?: boolean;
  father_handle: string | null;
  mother_handle: string | null;
  child_ref_list: { ref: string; frel?: TypeValue; mrel?: TypeValue; private?: boolean }[] | null;
  event_ref_list: Ref[] | null;
}
export interface EventFacts {
  handle: string;
  private?: boolean;
  type: TypeValue;
  date: GrampsDate | null;
}

/** An event cut down to what matters, to keep a large tree small. */
export interface SmallEvent {
  /** Its type's number; 0 for a custom type. */
  type: number;
  days: Days | null;
  hidden: boolean;
}

const EVENT = EVENT_TYPE_VALUES;
const BAPTISMS = new Set([EVENT["Baptism"], EVENT["Christening"]]);
const BURIALS = new Set([EVENT["Burial"], EVENT["Cremation"]]);
/** Events that don't show someone alive: before or after their life, or a
 * custom type, which could be anything (a date a record was changed). */
const NOT_ALIVE = new Set([
  0, -1, EVENT["Birth"], EVENT["Death"], EVENT["Stillbirth"], EVENT["Probate"], EVENT["Cause Of Death"], EVENT["Will"], ...BAPTISMS, ...BURIALS,
].filter((v) => v !== undefined));
const ROLE_PRIMARY = 1;
/** Clergy, Celebrant, Aide and Witness: there in person, at someone else's
 * event, so living then whatever kind of event it was. */
const ROLES_PRESENT = new Set([2, 3, 4, 7]);
const CHILD_BY_BIRTH = 1;

const codeOf = (type: TypeValue, words: Readonly<Record<string, number>>): number =>
  typeof type === "string" ? (words[type] ?? 0) : (type?.value ?? 0);
const isPrimary = (role: TypeValue) => codeOf(role, { Primary: ROLE_PRIMARY }) === ROLE_PRIMARY;
const isPresent = (role: TypeValue) => ROLES_PRESENT.has(codeOf(role, EVENT_ROLE_TYPE_VALUES));
const byBirth = (rel: TypeValue) => codeOf(rel, { Birth: CHILD_BY_BIRTH }) === CHILD_BY_BIRTH;

export function smallEvent(event: EventFacts): SmallEvent {
  return { type: codeOf(event.type, EVENT), days: dateDays(event.date), hidden: !!event.private };
}

/** The same facts without the rest of each reference (its own citations,
 * notes and attributes). */
const smallRefs = (refs: Ref[] | null): Ref[] =>
  (refs ?? []).map(({ ref, role, private: hidden }) => ({ ref, role: isPrimary(role) ? "Primary" : isPresent(role) ? "Witness" : "", private: !!hidden }));

export function smallPerson(p: PersonFacts): PersonFacts {
  return { handle: p.handle, gramps_id: p.gramps_id, private: !!p.private, birth_ref_index: p.birth_ref_index, death_ref_index: p.death_ref_index, event_ref_list: smallRefs(p.event_ref_list) };
}

export function smallFamily(f: FamilyFacts): FamilyFacts {
  return {
    handle: f.handle,
    private: !!f.private,
    father_handle: f.father_handle,
    mother_handle: f.mother_handle,
    child_ref_list: (f.child_ref_list ?? []).map((c) => ({ ref: c.ref, frel: byBirth(c.frel) ? "Birth" : "", mrel: byBirth(c.mrel) ? "Birth" : "", private: !!c.private })),
    event_ref_list: smallRefs(f.event_ref_list),
  };
}

/** An event's days as this reference to it leaves them. */
function daysOf(event: SmallEvent | undefined, ref: Ref): Days | null {
  return event?.days ? { ...event.days, hidden: event.hidden || !!ref.private, event: ref.ref } : null;
}

/** `shown`: what citations say about people, by Gramps ID (alive.ts). */
export function lifePerson(p: PersonFacts, events: ReadonlyMap<string, SmallEvent>, shown?: ReadonlyMap<string, Shown>): LifePerson {
  const refs = p.event_ref_list ?? [];
  const at = (index: number | null) => (index !== null && index >= 0 && refs[index] ? daysOf(events.get(refs[index].ref), refs[index]) : null);
  const said = shown?.get(p.gramps_id ?? "");
  const out: LifePerson = { handle: p.handle, hidden: !!p.private, birth: at(p.birth_ref_index), death: at(p.death_ref_index), alive: [...(said?.alive ?? [])], deceased: said?.deceased ?? [], baptism: null, burial: null };
  const isDead = (hidden: boolean) => {
    if (!hidden) out.dead = true;
    else out.dead ||= "hidden";
  };
  const deathRef = p.death_ref_index !== null && p.death_ref_index >= 0 ? refs[p.death_ref_index] : undefined;
  if (deathRef) isDead(!!deathRef.private || !!events.get(deathRef.ref)?.hidden);
  for (const ref of refs) {
    const event = events.get(ref.ref);
    if (!event) continue;
    const days = daysOf(event, ref);
    if (!isPrimary(ref.role)) {
      // A custom type could be anything, as for their own events below.
      if (days && event.type > 0 && isPresent(ref.role)) out.alive.push(days);
      continue;
    }
    if (BURIALS.has(event.type)) isDead(event.hidden || !!ref.private);
    if (!days) continue;
    if (BAPTISMS.has(event.type)) out.baptism ??= days;
    else if (BURIALS.has(event.type)) out.burial ??= days;
    else if (!NOT_ALIVE.has(event.type)) out.alive.push(days);
  }
  return out;
}

export function lifeFamily(f: FamilyFacts, events: ReadonlyMap<string, SmallEvent>): LifeFamily {
  return {
    father: f.father_handle,
    mother: f.mother_handle,
    hidden: !!f.private,
    children: (f.child_ref_list ?? []).map((c) => ({ handle: c.ref, ofFather: byBirth(c.frel), ofMother: byBirth(c.mrel), hidden: !!c.private })),
    marriages: (f.event_ref_list ?? [])
      .filter((r) => events.get(r.ref)?.type === EVENT["Marriage"])
      .map((r) => daysOf(events.get(r.ref), r))
      .filter((d): d is Days => d !== null),
  };
}

/** The day before today, as a day number. */
export function yesterday(now = new Date()): number {
  // 1 January 1970 is day 2440588.
  return 2440588 + Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000) - 1;
}
