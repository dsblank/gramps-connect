// "Alive" and "Deceased" facts on citations (#432): an obituary naming who
// survived someone and who had died before them, say. "Alive (I0012, I0013)"
// means both were living on the citation's date, so one shared citation does
// for everyone it names. One marked as doubtful stays on the citation but
// counts for nothing here. Pure module.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { ALIVE_FACT, DECEASED_FACT, factsOf, isDoubtful, type Fact } from "../board/facts";
import type { GrampsRecord } from "../board/records";
import { dateDays, type Days } from "./estimate";

export interface CitationFacts {
  handle: string;
  private?: boolean;
  date?: GrampsDate | null;
  attribute_list?: unknown;
}

/** A citation cut down to who it shows living or dead, and when. */
export interface SmallCitation {
  /** Gramps IDs. */
  people: { id: string; hidden: boolean; dead: boolean }[];
  days: Days;
}

/** What citations say about one person: the days each was living, and the
 * days by which they had died. */
export interface Shown {
  alive: Days[];
  deceased: Days[];
}

const is = (fact: Fact, name: string) => fact.name.toLowerCase() === name.toLowerCase();

/** Null for one that says so of nobody, or has no date to say when. */
export function smallCitation(c: CitationFacts): SmallCitation | null {
  const days = dateDays(c.date);
  if (!days) return null;
  const list = (c.attribute_list ?? []) as { private?: unknown }[];
  const people = factsOf(c as unknown as GrampsRecord)
    .filter(({ fact }) => (is(fact, ALIVE_FACT) || is(fact, DECEASED_FACT)) && !isDoubtful(fact))
    .flatMap(({ index, fact }) => fact.people.map((id) => ({ id, hidden: !!c.private || !!list[index]?.private, dead: is(fact, DECEASED_FACT) })));
  return people.length ? { people, days: { ...days, citation: c.handle } } : null;
}

/** Whether any such fact is on it, dated or not, doubtful or not. */
export const saysIfLiving = (c: unknown): boolean =>
  factsOf((c ?? undefined) as GrampsRecord | undefined).some(({ fact }) => is(fact, ALIVE_FACT) || is(fact, DECEASED_FACT));

/** What these say about each person, by Gramps ID. */
export function shownBy(citations: Iterable<SmallCitation>): Map<string, Shown> {
  const out = new Map<string, Shown>();
  for (const { people, days } of citations) {
    for (const { id, hidden, dead } of people) {
      if (!out.has(id)) out.set(id, { alive: [], deceased: [] });
      out.get(id)![dead ? "deceased" : "alive"].push({ ...days, hidden });
    }
  }
  return out;
}
