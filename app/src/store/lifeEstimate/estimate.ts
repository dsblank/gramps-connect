// When was everyone probably born, and when did they probably die? Works
// out an earliest and latest day for each, from their own dates and, where
// those are missing, from their family's. A replacement for Gramps'
// "probably alive", stored on each person so it can be searched:
//   birth_est_min, birth_est_max, death_est_min, death_est_max
//
// Every rule narrows a range from both sides ("a mother is 14 to 48 when a
// child is born"), and the rules are repeated until nothing changes, so a
// date reaches relatives further away, with a wider range at each step.
//
// Each end of a range also remembers whether anything private went into it,
// so what's stored can be private too.
//
// Pure module (no network, no DOM). Days are Gramps' own day numbers
// (a date's sortval), so estimates compare directly with recorded dates.
import { dateToSdn, getStopDate, isCompound, Modifier, Quality, type GrampsDate } from "@gramps-connect/gramps-date";
import { DEFAULT_LIVING, type LivingSettings } from "./limits";

/** First and last possible day; infinite where nothing says. */
export interface Days {
  min: number;
  max: number;
  /** From a private record. */
  hidden?: boolean;
  /** The event whose date this is. */
  event?: string;
  /** Or the citation, for an "Alive" or "Deceased" fact. */
  citation?: string;
}
/** What an end of a range rests on, and whose record it came from (their
 * own, for "recorded", "baptism", "marriage" and so on). Reads as "mother's
 * age: Anna". */
export const RULES = [
  "recorded", "baptism", "burial", "event", "alive", "deceased", "lifespan", "known dead",
  "mother's age", "father's age", "child's birth", "mother's death", "father's death",
  "sibling", "partner", "marriage",
] as const;
export type Rule = (typeof RULES)[number];
export interface Why {
  rule: Rule;
  who: string;
  /** The event, when it's one that says so. A marriage is named by this and
   * never by the partner, who may be private when the marriage isn't. */
  event?: string;
  /** The citation whose "Alive" or "Deceased" fact says so. */
  citation?: string;
}
export interface Estimate extends Days {
  minWhy: Why | null;
  maxWhy: Why | null;
  /** Something private went into this end. */
  minHidden: boolean;
  maxHidden: boolean;
}
export interface LifeEstimate {
  birth: Estimate;
  death: Estimate;
  conflict?: Conflict;
}
/** A citation says they had died, and something later shows them living. */
export interface Conflict {
  deceased: Why;
  living: Why;
  /** Either is private. */
  hidden: boolean;
}

export interface LifePerson {
  handle: string;
  /** The person is private. */
  hidden?: boolean;
  /** Recorded birth and death. */
  birth: Days | null;
  death: Days | null;
  /** Days they were certainly alive: events they took part in, and
   * citations that say so. */
  alive: Days[];
  /** Days by which citations say they had died. */
  deceased?: Days[];
  /** Baptism: soon after birth. */
  baptism: Days | null;
  /** Burial or cremation: soon after death. */
  burial: Days | null;
  /** A death (or burial) is recorded, dated or not; "hidden" if only
   * privately. */
  dead?: boolean | "hidden";
}
export interface LifeFamily {
  father: string | null;
  mother: string | null;
  /** Children by birth; adopted and step children say nothing about age. */
  children: { handle: string; ofFather: boolean; ofMother: boolean; hidden?: boolean }[];
  marriages: Days[];
  hidden?: boolean;
}

const YEAR = 365.2425;
const years = (n: number) => n * YEAR;

/** Typical ages: about 19 in 20 fall inside. The longest life, the youngest
 * parent and the most between siblings are the tree's settings (limits.ts). */
const AGES = {
  /** The oldest parent. */
  mother: 48,
  father: 66,
  marriage: [13, 65],
  /** Between partners, either way. */
  partners: 40,
  /** Baptism after birth, and burial after death. */
  baptism: 3,
  burial: 0.1,
} as const;

/** Dates before 1500 are often guesses themselves, so what they say about
 * relatives is taken this much more loosely, either way. */
const ROUGH_BEFORE = 2268924; // 1 January 1500
const ROUGH_YEARS = 8;
const rough = (from: Days) => ((Number.isFinite(from.max) ? from.max : from.min) < ROUGH_BEFORE ? years(ROUGH_YEARS) : 0);

/** A father is known to have been living this many days before. */
const BEFORE_BIRTH = 280;

/** Past these a recorded parent and child can't both be right. */
const IMPOSSIBLE = { mother: [10, 60], father: [11, 95] } as const;

/** Whether two recorded births rule out one being the other's parent: a
 * mistake in the tree, which shouldn't be passed on to their relatives. */
export function impossibleParent(parent: Days | null | undefined, child: Days | null | undefined, who: "mother" | "father", minGeneration: number = DEFAULT_LIVING.minGeneration): boolean {
  if (!parent || !child) return false;
  const [tooYoung, oldest] = IMPOSSIBLE[who];
  const youngest = Math.min(tooYoung, minGeneration);
  return child.max - parent.min < years(youngest) || child.min - parent.max > years(oldest);
}

/** The days a Gramps date could mean, or null when it names none. */
export function dateDays(date: GrampsDate | null | undefined): Days | null {
  if (!date?.dateval || date.modifier === Modifier.TEXTONLY || !date.dateval[2] || !date.sortval) return null;
  const [day, month, year] = date.dateval;
  const lengthOf = (d: number, m: number) => (d ? 0 : m ? 30 : 364);
  let min = date.sortval;
  let max = min + lengthOf(day, month);
  if (isCompound(date)) {
    const [stopDay, stopMonth, stopYear] = getStopDate(date);
    if (stopYear) max = Math.max(max, min + (dateToSdn(date.calendar, stopYear, stopMonth || 1, stopDay || 1) - dateToSdn(date.calendar, year, month || 1, day || 1)) + lengthOf(stopDay, stopMonth));
  }
  if (date.modifier === Modifier.BEFORE || date.modifier === Modifier.TO) min = -Infinity;
  if (date.modifier === Modifier.AFTER || date.modifier === Modifier.FROM) max = Infinity;
  const loose = date.modifier === Modifier.ABOUT ? years(5) : date.quality & Quality.ESTIMATED ? years(3) : 0;
  return { min: min - loose, max: max + loose };
}

/** People whom a citation calls deceased before something else shows them
 * living. Neither is believed when both are facts on citations: each is as
 * likely to be the mistake. Against an event in the tree, only the
 * "Deceased" fact is left out. */
function settleConflicts(people: readonly LifePerson[], families: readonly LifeFamily[], minGeneration: number): { people: LifePerson[]; conflicts: Map<string, Conflict> } {
  interface Sign { min: number; hidden: boolean; why: Why }
  const signs = new Map<string, Sign[]>();
  for (const p of people) {
    if (!p.deceased?.length) continue;
    signs.set(p.handle, p.alive.map((d) => ({ min: d.min, hidden: !!d.hidden, why: { rule: d.citation ? "alive" : "event", who: p.handle, event: d.event, citation: d.citation } })));
  }
  const conflicts = new Map<string, Conflict>();
  if (!signs.size) return { people: [...people], conflicts };
  const byHandle = new Map(people.map((p) => [p.handle, p]));
  for (const f of families) {
    for (const [handle, who] of [[f.mother, "mother"], [f.father, "father"]] as const) {
      const own = handle ? signs.get(handle) : undefined;
      if (!own) continue;
      for (const d of f.marriages) own.push({ min: d.min - rough(d), hidden: !!f.hidden || !!d.hidden, why: { rule: "marriage", who: handle!, event: d.event } });
      for (const c of f.children) {
        const child = byHandle.get(c.handle);
        if (!child?.birth || !(who === "mother" ? c.ofMother : c.ofFather) || impossibleParent(byHandle.get(handle!)?.birth, child.birth, who, minGeneration)) continue;
        own.push({ min: child.birth.min - rough(child.birth) - (who === "father" ? BEFORE_BIRTH : 0), hidden: !!f.hidden || !!c.hidden || !!child.hidden || !!child.birth.hidden, why: { rule: "child's birth", who: c.handle } });
      }
    }
  }
  const settled = people.map((p) => {
    const own = signs.get(p.handle);
    if (!own) return p;
    const against = (d: Days) => own.some((s) => s.min > d.max);
    const wrong = p.deceased!.filter(against);
    if (!wrong.length) return p;
    const first = wrong.reduce((a, b) => (b.max < a.max ? b : a));
    const last = own.reduce((a, b) => (b.min > a.min ? b : a));
    conflicts.set(p.handle, { deceased: { rule: "deceased", who: p.handle, citation: first.citation }, living: last.why, hidden: !!first.hidden || last.hidden });
    // Only doubted where no event settles it.
    const disputed = Math.min(...wrong.filter((d) => !own.some((s) => !s.why.citation && s.min > d.max)).map((d) => d.max));
    return { ...p, deceased: p.deceased!.filter((d) => !against(d)), alive: p.alive.filter((a) => !a.citation || a.min <= disputed) };
  });
  return { people: settled, conflicts };
}

/** Everyone's birth and death. Rules that would leave someone no possible
 * day (their records disagree) are skipped for them. `yesterday` is the
 * latest death for someone known to be dead. */
export function estimateLives(everyone: readonly LifePerson[], families: readonly LifeFamily[], { yesterday = Infinity, limits = DEFAULT_LIVING }: { yesterday?: number; limits?: LivingSettings } = {}): Map<string, LifeEstimate> {
  const lives = new Map<string, LifeEstimate>();
  const { people, conflicts } = settleConflicts(everyone, families, limits.minGeneration);
  const recorded = new Map(people.map((p) => [p.handle, p.birth]));
  const secret = new Set(people.filter((p) => p.hidden).map((p) => p.handle));
  let changed = false;
  /** `minHidden`/`maxHidden`: whether that limit came from something private. */
  const narrow = (range: Estimate, min: number, max: number, rule: Rule, who: string, minHidden: boolean, maxHidden: boolean, event?: string, citation?: string) => {
    const why: Why = { rule, who, ...(event && { event }), ...(citation && { citation }) };
    const lo = Math.max(range.min, min);
    const hi = Math.min(range.max, max);
    if (lo > hi) return;
    if (lo - range.min >= 1) {
      Object.assign(range, { min: lo, minWhy: why, minHidden });
      changed = true;
    }
    if (range.max - hi >= 1) {
      Object.assign(range, { max: hi, maxWhy: why, maxHidden });
      changed = true;
    }
  };

  const start = (days: Days | null, who: string): Estimate => {
    const why: Why | null = days && { rule: "recorded", who, ...(days.event && { event: days.event }) };
    const hidden = !!days?.hidden;
    return { min: days?.min ?? -Infinity, max: days?.max ?? Infinity, minWhy: why, maxWhy: why, minHidden: hidden, maxHidden: hidden };
  };
  for (const p of people) lives.set(p.handle, { birth: start(p.birth, p.handle), death: start(p.death, p.handle), ...(conflicts.has(p.handle) && { conflict: conflicts.get(p.handle) }) });

  const own = () => {
    for (const p of people) {
      const { birth, death } = lives.get(p.handle)!;
      const who = p.handle;
      if (p.baptism) narrow(birth, p.baptism.min - years(AGES.baptism), p.baptism.max, "baptism", who, !!p.baptism.hidden, !!p.baptism.hidden, p.baptism.event);
      if (p.burial) narrow(death, p.burial.min - years(AGES.burial), p.burial.max, "burial", who, !!p.burial.hidden, !!p.burial.hidden, p.burial.event);
      for (const day of p.alive) {
        const rule = day.citation ? "alive" : "event";
        narrow(birth, day.min - years(limits.maxAge), day.max, rule, who, !!day.hidden, !!day.hidden, day.event, day.citation);
        narrow(death, day.min, Infinity, rule, who, !!day.hidden, false, day.event, day.citation);
      }
      for (const day of p.deceased ?? []) narrow(death, -Infinity, day.max, "deceased", who, false, !!day.hidden, undefined, day.citation);
      if (p.dead) narrow(death, -Infinity, yesterday, "known dead", who, false, p.dead === "hidden");
      narrow(death, birth.min, birth.max + years(limits.maxAge), "lifespan", who, birth.minHidden, birth.maxHidden);
      narrow(birth, death.min - years(limits.maxAge), death.max, "lifespan", who, death.minHidden, death.maxHidden);
    }
  };
  const parent = (handle: string | null, childHandle: string, who: "mother" | "father", linkHidden: boolean) => {
    const life = handle ? lives.get(handle) : undefined;
    const child = lives.get(childHandle);
    if (!life || !child || impossibleParent(recorded.get(handle!), recorded.get(childHandle), who, limits.minGeneration)) return;
    const [youngest, oldest] = [limits.minGeneration, AGES[who]];
    // Alive when the child was born (or, for a father, nine months before).
    const after = who === "father" ? BEFORE_BIRTH : 0;
    const c = rough(child.birth);
    const p = rough(life.birth);
    const d = rough(life.death);
    const childHidden = linkHidden || secret.has(childHandle);
    const parentHidden = linkHidden || secret.has(handle!);
    narrow(life.birth, child.birth.min - years(oldest) - c, child.birth.max - years(youngest) + c, "child's birth", childHandle, childHidden || child.birth.minHidden, childHidden || child.birth.maxHidden);
    narrow(child.birth, life.birth.min + years(youngest) - p, life.birth.max + years(oldest) + p, `${who}'s age`, handle!, parentHidden || life.birth.minHidden, parentHidden || life.birth.maxHidden);
    narrow(life.death, child.birth.min - after - c, Infinity, "child's birth", childHandle, childHidden || child.birth.minHidden, false);
    narrow(child.birth, -Infinity, life.death.max + after + d, `${who}'s death`, handle!, false, parentHidden || life.death.maxHidden);
  };
  /** Two people born within some years of each other. */
  const near = (a: string, b: string, apart: number, rule: Rule, linkHidden: boolean) => {
    const one = lives.get(a)?.birth;
    const other = lives.get(b)?.birth;
    if (!one || !other) return;
    const from = (source: Estimate, who: string, target: Estimate) => {
      const slack = years(apart) + rough(source);
      const hidden = linkHidden || secret.has(who);
      narrow(target, source.min - slack, source.max + slack, rule, who, hidden || source.minHidden, hidden || source.maxHidden);
    };
    from(other, b, one);
    from(one, a, other);
  };

  // Each pass carries a date one relative further.
  for (let pass = 0; pass < 40; pass++) {
    changed = false;
    own();
    for (const f of families) {
      const link = !!f.hidden;
      for (const c of f.children) {
        if (c.ofMother) parent(f.mother, c.handle, "mother", link || !!c.hidden);
        if (c.ofFather) parent(f.father, c.handle, "father", link || !!c.hidden);
      }
      const full = f.children.filter((c) => c.ofMother && c.ofFather);
      for (let i = 0; i < full.length; i++) for (let j = i + 1; j < full.length; j++) near(full[i].handle, full[j].handle, limits.maxSiblingGap, "sibling", link || !!full[i].hidden || !!full[j].hidden);
      if (f.father && f.mother) near(f.father, f.mother, AGES.partners, "partner", link);
      for (const day of f.marriages) {
        for (const handle of [f.father, f.mother]) {
          const life = handle ? lives.get(handle) : undefined;
          if (!life) continue;
          const hidden = link || !!day.hidden;
          narrow(life.birth, day.min - years(AGES.marriage[1]) - rough(day), day.max - years(AGES.marriage[0]) + rough(day), "marriage", handle!, hidden, hidden, day.event);
          narrow(life.death, day.min - rough(day), Infinity, "marriage", handle!, hidden, false, day.event);
        }
      }
    }
    if (!changed) break;
  }
  return lives;
}
