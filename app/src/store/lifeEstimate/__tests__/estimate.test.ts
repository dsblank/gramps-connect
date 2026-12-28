import { describe, expect, it } from "vitest";
import { estimateDate, isEstimate, notFuture, sameEstimates, settled, storedOn, toStore, withEstimates, withoutEstimates } from "../attributes";
import { estimateLives, type Days, type LifeFamily, type LifePerson } from "../estimate";
import { lifePerson, smallEvent, yesterday } from "../facts";

const DAY1 = 2415021; // 1 January 1900
const year = (y: number, hidden = false): Days => ({ min: DAY1 + Math.round((y - 1900) * 365.2425), max: DAY1 + Math.round((y - 1900) * 365.2425) + 364, hidden });
const back = (day: number) => Math.round(1900 + (day - DAY1) / 365.2425);
const person = (handle: string, more: Partial<LifePerson> = {}): LifePerson => ({ handle, birth: null, death: null, alive: [], baptism: null, burial: null, ...more });
const family = (father: string | null, mother: string | null, children: string[], more: Partial<LifeFamily> = {}): LifeFamily => ({
  father, mother, children: children.map((handle) => ({ handle, ofFather: true, ofMother: true })), marriages: [], ...more,
});

describe("estimateLives", () => {
  it("keeps recorded dates as they are", () => {
    const lives = estimateLives([person("a", { birth: year(1900), death: year(1970) })], []);
    expect(lives.get("a")!.birth).toMatchObject({ min: year(1900).min, max: year(1900).max });
  });
  it("works out a mother's birth from her child's, and says why", () => {
    const { birth, death } = estimateLives([person("mother"), person("child", { birth: year(1900) })], [family(null, "mother", ["child"])]).get("mother")!;
    expect([back(birth.min), back(birth.max)]).toEqual([1852, 1887]);
    expect(birth.minWhy).toEqual({ rule: "child's birth", who: "child" });
    expect(back(death.min)).toBe(1900);
  });
  it("uses every clue, not the first", () => {
    const wide = estimateLives([person("a"), person("c", { birth: year(1900) })], [family("a", null, ["c"])]).get("a")!.birth;
    const both = estimateLives([person("a"), person("c", { birth: year(1900) }), person("m", { birth: year(1850) })], [family("a", null, ["c"]), family(null, "m", ["a"])]).get("a")!.birth;
    expect(both.max - both.min).toBeLessThan(wide.max - wide.min);
  });
  it("goes by the tree's own ages", () => {
    const limits = { maxAge: 80, maxSiblingGap: 10, minGeneration: 20, avgGeneration: 30 };
    const spread = (people: LifePerson[], f: LifeFamily, who: string, set?: typeof limits) => {
      const { birth } = estimateLives(people, [f], set && { limits: set }).get(who)!;
      return Math.round((birth.max - birth.min) / 365.2425);
    };
    const brothers = [person("a"), person("b", { birth: year(1900) })];
    expect(spread(brothers, family(null, null, ["a", "b"]), "a", limits)).toBe(21);
    const mother = [person("m"), person("c", { birth: year(1900) })];
    expect(spread(mother, family(null, "m", ["c"]), "m") - spread(mother, family(null, "m", ["c"]), "m", limits)).toBe(6);
    const { death } = estimateLives([person("a", { birth: year(1800) })], [], { limits }).get("a")!;
    expect(Math.round((death.max - death.min) / 365.2425)).toBe(81);
  });

  it("knows brothers and sisters without knowing the parents", () => {
    const { birth } = estimateLives([person("a"), person("b", { birth: year(1900) })], [family(null, null, ["a", "b"])]).get("a")!;
    expect([back(birth.min), back(birth.max)]).toEqual([1866, 1935]);
  });
  it("doesn't use adopted children", () => {
    const f = family(null, "mother", ["child"]);
    f.children[0].ofMother = false;
    expect(estimateLives([person("mother"), person("child", { birth: year(1900) })], [f]).get("mother")!.birth.min).toBe(-Infinity);
  });
  it("doesn't pass on an impossible parent", () => {
    const lives = estimateLives([person("mother", { birth: year(1950) }), person("child", { birth: year(1900) })], [family(null, "mother", ["child"])]);
    expect(lives.get("child")!.birth.max).toBe(year(1900).max);
  });
  it("has someone known to be dead die by yesterday", () => {
    const born = { birth: year(1960) };
    const lives = estimateLives([person("dead", { ...born, dead: true }), person("maybe", born)], [], { yesterday: 2461401 });
    expect(lives.get("dead")!.death.max).toBe(2461401);
    expect(lives.get("maybe")!.death.max).toBeGreaterThan(2461401);
  });
});

describe("privacy", () => {
  const stored = (people: LifePerson[], families: LifeFamily[], who: string) => toStore(estimateLives(people, families).get(who)!);
  it("hides what a private date shows, and only that", () => {
    const list = stored([person("mother"), person("child", { birth: year(1900, true) })], [family(null, "mother", ["child"])], "mother");
    expect(list.every((e) => e.hidden)).toBe(true);
    expect(stored([person("a", { birth: year(1900), death: year(1950, true) })], [], "a").map((e) => [e.name, e.hidden])).toEqual([
      ["birth_est_min", false], ["birth_est_max", false], ["death_est_min", true], ["death_est_max", true],
    ]);
  });
  it("hides what a private person, family or link shows", () => {
    const child = person("child", { birth: year(1900) });
    const f = family(null, "mother", ["child"]);
    for (const [people, families] of [
      [[person("mother"), { ...child, hidden: true }], [f]],
      [[person("mother"), child], [{ ...f, hidden: true }]],
      [[person("mother"), child], [{ ...f, children: [{ ...f.children[0], hidden: true }] }]],
    ] as [LifePerson[], LifeFamily[]][]) {
      expect(stored(people, families, "mother").map((e) => e.hidden)).not.toContain(false);
    }
  });
  it("follows something private through the relatives it reaches", () => {
    const list = stored([person("grandmother"), person("mother"), person("child", { birth: year(1900, true) })], [family(null, "mother", ["child"]), family(null, "grandmother", ["mother"])], "grandmother");
    expect(list.map((e) => e.hidden)).not.toContain(false);
  });
});

describe("records", () => {
  const date = { modifier: 0, quality: 0, calendar: 0, dateval: [1, 1, 1900, false], text: "", sortval: DAY1, newyear: 0 } as never;
  it("reads both forms, and leaves out custom events", () => {
    for (const [type, custom, role] of [["Birth", "_UPD", "Primary"], [{ value: 12, string: "" }, { value: 0, string: "_UPD" }, { value: 1, string: "" }]] as const) {
      const events = new Map([["b", smallEvent({ handle: "b", type, date })], ["u", smallEvent({ handle: "u", type: custom, date })]]);
      const p = lifePerson({ handle: "a", birth_ref_index: 0, death_ref_index: -1, event_ref_list: [{ ref: "b", role }, { ref: "u", role }] }, events);
      expect([p.birth?.min, p.alive]).toEqual([DAY1, []]);
    }
  });
  it("takes a death with no date as known to be dead", () => {
    const events = new Map([["d", smallEvent({ handle: "d", type: "Death", date: null })]]);
    expect(lifePerson({ handle: "a", birth_ref_index: -1, death_ref_index: 0, event_ref_list: [{ ref: "d", role: "Primary" }] }, events).dead).toBe(true);
  });
  it("counts days as Gramps does", () => expect(yesterday(new Date(1900, 0, 2))).toBe(DAY1));
});

describe("attributes", () => {
  const four = [{ name: "birth_est_min", value: "2409543", hidden: false }, { name: "birth_est_max", value: "2415020", hidden: true }];
  const eyes = { _class: "Attribute", type: { _class: "AttributeType", value: 0, string: "Eyes" }, value: "blue", private: false };
  it("replaces its own and leaves the rest", () => {
    const once = withEstimates([eyes], four);
    expect(storedOn(once)).toEqual(four);
    expect(withEstimates(once, [])).toEqual([eyes]);
    expect(once.filter((a) => isEstimate(a as object))).toHaveLength(2);
  });
  it("sees past them when telling whether someone edited a record", () => {
    const strip = (r: object) => JSON.stringify(withoutEstimates(r));
    expect(strip({ change: 1, attribute_list: withEstimates([eyes], four) })).toBe(strip({ change: 2, attribute_list: withEstimates([eyes], [four[0]]) }));
  });
  it("shows whole years, and nothing for an exact date", () => {
    expect(estimateDate(four, "birth")).toMatchObject({ modifier: 4, dateval: [0, 0, 1885, false, 0, 0, 1899, false] });
    expect(estimateDate(four, "death")).toBeNull();
    expect(estimateDate([four[0]], "birth")).toMatchObject({ modifier: 2 });
    expect(estimateDate([{ ...four[0], value: "2415020" }, { ...four[1] }], "birth")).toBeNull();
  });
  it("never reaches past today", () => {
    const today = 2461402; // 27 December 2026
    const e = (name: string, value: number) => ({ name, value: String(value), hidden: false });
    const young = estimateLives([person("child"), person("mother", { birth: year(1990) })], [family(null, "mother", ["child"])], { yesterday: today - 1 }).get("child")!;
    expect(young.birth.max).toBeGreaterThan(today);
    const stored = notFuture(toStore(young), today);
    expect(stored.every((s) => Number(s.value) <= today)).toBe(true);
    expect(stored.map((s) => s.name)).toEqual(["birth_est_min", "birth_est_max", "death_est_min"]);
    expect(notFuture([e("birth_est_min", today + 1), e("death_est_min", today + 1), e("death_est_max", today)], today)).toEqual([e("death_est_max", today)]);
    // Stored before this was checked.
    expect(estimateDate(toStore(young), "birth", today)).toMatchObject({ modifier: 4, dateval: [0, 0, 2004, false, 0, 0, 2026, false] });
  });
  it("shows a death only for someone who can't still be living", () => {
    const today = 2461402;
    const shown = (more: Partial<LifePerson>) => {
      const life = estimateLives([person("a", { birth: { min: year(1931).min, max: year(1965).max }, ...more })], [], { yesterday: today - 1 }).get("a")!;
      return estimateDate(notFuture(toStore(life), today), "death", today);
    };
    expect(shown({})).toBeNull();
    expect(shown({ alive: [year(1990)] })).toBeNull();
    // Known to be dead: not "between 1931 and", which is only their birth.
    expect(shown({ dead: true })).toMatchObject({ modifier: 1, dateval: [0, 0, 2026, false] });
    expect(shown({ dead: true, alive: [year(1990)] })).toMatchObject({ modifier: 4, dateval: [0, 0, 1990, false, 0, 0, 2026, false] });
  });
  it("doesn't move 'by today' every day", () => {
    const e = (value: number) => [{ name: "birth_est_max", value: String(value), hidden: false }];
    expect(settled(e(1000), e(1002), 1001)).toEqual(e(1000));
    expect(settled(e(1000), e(900), 1001)).toEqual(e(900));
  });
  it("doesn't move 'by yesterday' every day", () => {
    const e = (value: number) => [{ name: "death_est_max", value: String(value), hidden: false }];
    expect(sameEstimates(settled(e(1000), e(1001), 1001), e(1000))).toBe(true);
    expect(sameEstimates(settled(e(1000), e(2000), 2000), e(2000))).toBe(true);
  });
});
