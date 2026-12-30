import { describe, expect, it } from "vitest";
import { dateToSdn, makeDate, Modifier } from "@gramps-connect/gramps-date";
import { ageAt, lifeInBrief, type BriefEvent, type BriefFamily, type BriefPerson, type LifeRecords, type Sentence } from "../lifeInBrief";

const TODAY = dateToSdn(0, 2026, 12, 30);
const day = (y: number, m = 0, d = 0, modifier = Modifier.NONE) => makeDate({ modifier, start: [d, m, y] });
const named = (first: string, surname: string) => ({ first_name: first, surname_list: [{ surname, primary: true }] });

/** A person with a birth, a death, or both. */
function someone(handle: string, first: string, surname: string, gender: number, own: BriefEvent[]): BriefPerson {
  return {
    handle, gender, primary_name: named(first, surname),
    event_ref_list: own.map((e) => ({ ref: e.handle, role: "Primary" })),
    birth_ref_index: own.findIndex((e) => e.type === "Birth"),
    death_ref_index: own.findIndex((e) => e.type === "Death"),
  };
}

const EVENTS: BriefEvent[] = [
  { handle: "b", type: "Birth", date: day(1811, 5, 27), place: "butler" },
  { handle: "d", type: "Death", date: day(1877, 8, 29), place: "clinton" },
  { handle: "u", type: "Burial", place: "cemetery" },
  { handle: "fb", type: "Birth", date: day(1776, 1, 2) }, { handle: "fd", type: "Death", date: day(1840) },
  { handle: "mb", type: "Birth", date: day(1780, 1, 2) }, { handle: "md", type: "Death", date: day(1850) },
  { handle: "m", type: "Marriage", date: day(1846, 2, 26), place: "clinton" },
];
const event = (handle: string) => EVENTS.find((e) => e.handle === handle)!;
const FAMILY: BriefFamily = {
  handle: "F", type: "Married", father_handle: "P", mother_handle: "W",
  event_ref_list: [{ ref: "m" }], child_ref_list: [{ ref: "c1" }, { ref: "c2" }],
};
const PARENTS: BriefFamily = { handle: "PF", father_handle: "FA", mother_handle: "MO", child_ref_list: [{ ref: "P", frel: "Birth", mrel: "Birth" }] };

function records(change: Partial<LifeRecords> = {}): LifeRecords {
  return {
    person: someone("P", "Frederick F", "Scott", 1, [event("b"), event("d"), event("u")]),
    parentFamilies: [PARENTS],
    families: [FAMILY],
    people: new Map([
      someone("FA", "John L", "Scott", 1, [event("fb"), event("fd")]),
      someone("MO", "Catherine", "Havis", 0, [event("mb"), event("md")]),
      someone("W", "Susanna", "Coffman", 0, []),
    ].map((p) => [p.handle, p])),
    events: new Map(EVENTS.map((e) => [e.handle, e])),
    ...change,
  };
}
const english = (list: Sentence[]) => list.map((s) => s.english);
const brief = (change?: Partial<LifeRecords>) => lifeInBrief(records(change), TODAY, 110);

describe("lifeInBrief", () => {
  it("tells a life in order, in Gramps' own sentences where it has them", () => {
    const told = brief();
    expect(english(told)).toEqual([
      "%(male_name)s was born on %(birth_date)s in %(birth_place)s.",
      "When he was born, his father, {father}, was {fatherAge} and his mother, {mother}, was {motherAge}.",
      "He married %(spouse)s on %(full_date)s in %(place)s%(endnotes)s.",
      "{count} children are recorded.",
      "He died on %(death_date)s in %(death_place)s at the age of %(age)s.",
      "He was buried in %(burial_place)s%(endnotes)s.",
    ]);
    expect(told[1].parts.fatherAge).toEqual({ kind: "age", years: 35, about: false });
    expect(told[1].parts.motherAge).toEqual({ kind: "age", years: 31, about: false });
    expect(told[2].parts.spouse).toEqual({ kind: "person", handle: "W", name: "Susanna Coffman" });
    expect(told[3].family).toBe("F");
    expect(told[4].parts.age).toEqual({ kind: "age", years: 66, about: false });
    expect(told[4].parts.death_date).toMatchObject({ kind: "date", event: "d" });
  });

  it("gives no ages for someone who may be living", () => {
    const person = someone("P", "Fred", "Scott", 1, [{ ...event("b"), date: day(1990, 5, 27) }]);
    const events = new Map(records().events).set("b", { ...event("b"), date: day(1990, 5, 27) });
    expect(english(brief({ person, events, families: [] }))).toEqual([
      "%(male_name)s was born on %(birth_date)s in %(birth_place)s.",
      "He is the son of %(father)s and %(mother)s.",
    ]);
  });

  it("gives no parents' ages when a parent may be living", () => {
    const people = new Map(records().people).set("MO", someone("MO", "Catherine", "Havis", 0, []));
    expect(english(brief({ people }))[1]).toBe("He was the son of %(father)s and %(mother)s.");
  });

  it("leaves out a stepfather", () => {
    const parentFamilies = [{ ...PARENTS, child_ref_list: [{ ref: "P", frel: "Stepchild", mrel: "Birth" }] }];
    expect(english(brief({ parentFamilies }))[1]).toBe("He was the son of %(mother)s.");
  });

  it("words dates as they're known", () => {
    const at = (date: BriefEvent["date"]) =>
      english(brief({ events: new Map(records().events).set("b", { handle: "b", type: "Birth", date }) }))[0];
    expect(at(day(1811))).toBe("%(male_name)s was born in %(month_year)s.");
    expect(at(day(1811, 0, 0, Modifier.ABOUT))).toBe("%(male_name)s was born %(modified_date)s.");
  });

  it("can leave a year alone without an 'in', as German needs", () => {
    const events = new Map(records().events).set("b", { handle: "b", type: "Birth", date: day(1811) }).set("d", { handle: "d", type: "Death", date: day(1877, 8) });
    const told = english(lifeInBrief(records({ events }), TODAY, 110, true));
    expect(told[0]).toBe("%(male_name)s was born %(modified_date)s.");
    expect(told.find((s) => s.includes("died"))).toBe("He died in %(month_year)s at the age of %(age)s.");
  });

  it("puts marriages in order, and says 'also' for the later ones", () => {
    const second: BriefFamily = { handle: "G", type: "Married", father_handle: "P", mother_handle: "MO", child_ref_list: [{ ref: "c3" }] };
    const told = english(brief({ families: [second, FAMILY], parentFamilies: [] }));
    expect(told.slice(1, 5)).toEqual([
      "He married %(spouse)s on %(full_date)s in %(place)s%(endnotes)s.",
      "{count} children are recorded.",
      "He also married %(spouse)s%(endnotes)s.",
      "One child is recorded.",
    ]);
  });

  it("doesn't guess what partners were to each other", () => {
    const families = [{ ...FAMILY, type: "Unknown", event_ref_list: [], child_ref_list: [] }];
    expect(english(brief({ families }))[2]).toBe("{partner} is recorded as a partner.");
  });

  it("starts with a baptism or christening when there's no birth", () => {
    const starts = (type: string, own: BriefEvent[] = []) => {
      const baptism = { handle: "x", type, date: day(1811, 6, 2), place: "church" };
      return english(brief({ person: someone("P", "Fred", "Scott", 1, [...own, baptism]), events: new Map(records().events).set("x", baptism) }))[0];
    };
    expect(starts("Baptism")).toBe("%(male_name)s was baptized on %(baptism_date)s in %(baptism_place)s%(endnotes)s.");
    expect(starts("Christening")).toBe("%(male_name)s was christened on %(christening_date)s in %(christening_place)s%(endnotes)s.");
    expect(starts("Baptism", [event("b")])).toContain("was born");
  });

  describe("homes and work", () => {
    const more: BriefEvent[] = [
      { handle: "r2", type: "Census", date: day(1870, 6, 1), place: "township" },
      { handle: "r1", type: "Residence", date: day(1860), place: "township" },
      { handle: "o1", type: "Occupation", date: day(1860), description: "Farmer." },
      { handle: "o2", type: "Occupation", date: day(1870), description: "farmer" },
      { handle: "o3", type: "Occupation", description: "x".repeat(80) },
    ];
    const withMore = (first: BriefEvent[]) => {
      const events = new Map([...EVENTS, ...first, ...more].map((e) => [e.handle, e]));
      return brief({ person: someone("P", "Fred", "Scott", 1, [...first, ...more]), events, families: [], parentFamilies: [] });
    };

    it("lists each once, with every year it was recorded", () => {
      const told = withMore([event("b"), event("d")]);
      expect(english(told)).toEqual([
        "%(male_name)s was born on %(birth_date)s in %(birth_place)s.",
        "He lived in {places}.",
        "His occupation was recorded as {occupations}.",
        "He died on %(death_date)s in %(death_place)s at the age of %(age)s.",
      ]);
      const { places } = told[1].parts;
      const { occupations } = told[2].parts;
      if (places.kind !== "list" || occupations.kind !== "list") throw new Error("not lists");
      expect(places.items).toHaveLength(1);
      expect(places.items[0].when.map((w) => [w.event, w.date.dateval.slice(0, 3)])).toEqual([["r1", [0, 0, 1860]], ["r2", [0, 0, 1870]]]);
      expect(occupations.items.map((i) => i.what)).toEqual([{ kind: "text", text: "Farmer" }]);
      expect(occupations.items[0].when).toHaveLength(2);
    });

    it("leaves them out for someone who may be living", () => {
      expect(english(withMore([{ ...event("b"), handle: "b9", date: day(1990) }]))).toEqual(["%(male_name)s was born in %(month_year)s in %(birth_place)s."]);
    });
  });

  it("drops a comma typed into a name", () => {
    expect(brief({ person: someone("P", "Munderic,", "", 1, [event("b")]) })[0].parts.male_name).toEqual({ kind: "text", text: "Munderic" });
  });

  it("says nothing when only a name, or a child, is known", () => {
    expect(brief({ person: someone("P", "Fred", "Scott", 2, []), parentFamilies: [], families: [{ ...FAMILY, mother_handle: null }] })).toEqual([]);
    expect(brief({ person: someone("P", "Fred", "Scott", 2, []), parentFamilies: [], families: [] })).toEqual([]);
  });
});

describe("ageAt", () => {
  it("says about when only the years are known", () => {
    expect(ageAt(day(1811), day(1877), 0, 125)).toMatchObject({ about: true });
  });
  it("counts whole years up to the birthday", () => {
    expect(ageAt(day(1811, 5, 27), day(1877, 5, 26), 0, 125)).toMatchObject({ years: 65, about: false });
  });
  it("gives none for dates too open, or that can't be right", () => {
    expect(ageAt(day(1811, 0, 0, Modifier.BEFORE), day(1877), 0, 125)).toBeNull();
    expect(ageAt(day(1811), day(1800), 0, 125)).toBeNull();
  });
});
