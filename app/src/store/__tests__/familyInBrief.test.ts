import { describe, expect, it } from "vitest";
import { dateToSdn, makeDate, Modifier, Quality } from "@gramps-connect/gramps-date";
import { coupleNames, familyInBrief, type FamilyRecords } from "../familyInBrief";
import type { BriefEvent, BriefFamily, BriefPerson } from "../lifeInBrief";

const TODAY = dateToSdn(0, 2026, 12, 31);
const day = (y: number, m = 0, d = 0, modifier = Modifier.NONE) => makeDate({ modifier, start: [d, m, y] });

const EVENTS: BriefEvent[] = [
  { handle: "fb", type: "Birth", date: day(1811, 5, 27) }, { handle: "fd", type: "Death", date: day(1877, 8, 29) },
  { handle: "mb", type: "Birth", date: day(1818, 12, 1) }, { handle: "md", type: "Death", date: day(1890) },
  { handle: "w", type: "Marriage", date: day(1846, 2, 26), place: "clinton" },
  { handle: "c1b", type: "Birth", date: day(1847, 3, 4) }, { handle: "c2b", type: "Baptism", date: day(1849) },
];

function someone(handle: string, first: string, surname: string, gender: number, own: string[]): BriefPerson {
  const typeAt = (type: string) => own.findIndex((h) => EVENTS.find((e) => e.handle === h)?.type === type);
  return {
    handle, gender, primary_name: { first_name: first, surname_list: [{ surname, primary: true }] },
    event_ref_list: own.map((ref) => ({ ref, role: "Primary" })), birth_ref_index: typeAt("Birth"), death_ref_index: typeAt("Death"),
  };
}
const FAMILY: BriefFamily = {
  handle: "F", type: "Married", father_handle: "FA", mother_handle: "MO",
  event_ref_list: [{ ref: "w" }], child_ref_list: [{ ref: "c1" }, { ref: "c2" }],
};
const FATHER = someone("FA", "Frederick F", "Scott", 1, ["fb", "fd"]);
const MOTHER = someone("MO", "Susanna", "Coffman", 0, ["mb", "md"]);
const CHILDREN = [someone("c1", "Anna", "Scott", 0, ["c1b"]), someone("c2", "John", "Scott", 1, ["c2b"])];

/** The records, with some events changed or added and people replaced. */
function records({ family, people = [], events = [] }: { family?: Partial<BriefFamily>; people?: BriefPerson[]; events?: BriefEvent[] } = {}): FamilyRecords {
  return {
    family: { ...FAMILY, ...family },
    people: new Map([FATHER, MOTHER, ...CHILDREN, ...people].map((p) => [p.handle, p])),
    events: new Map([...EVENTS, ...events].map((e) => [e.handle, e])),
  };
}
const tell = (change?: Parameters<typeof records>[0], bareYears = false) => familyInBrief(records(change), TODAY, 110, bareYears);
const english = (change?: Parameters<typeof records>[0], bareYears = false) => tell(change, bareYears).map((s) => s.english);

describe("familyInBrief", () => {
  it("tells of the wedding, their ages, the children and how long it lasted", () => {
    const told = tell();
    expect(told.map((s) => s.english)).toEqual([
      "{father} and {mother} were married on {date} in {place}.",
      "He was {his} and she was {her}.",
      "{count} children are recorded: {children}.",
      "They were married for {years}, until his death in {year}.",
    ]);
    expect(told[0].parts).toMatchObject({ father: { handle: "FA", name: "Frederick Scott" }, mother: { handle: "MO", name: "Susanna Coffman" } });
    expect(told[1].parts).toEqual({ his: { kind: "age", years: 34, about: false }, her: { kind: "age", years: 27, about: false } });
    expect(told[2].parts.children).toMatchObject({ more: 0, items: [
      { what: { handle: "c1", name: "Anna" }, when: [{ event: "c1b" }] },
      { what: { handle: "c2", name: "John" }, when: [{ event: "c2b" }] },
    ] });
    expect(told[3].parts.years).toEqual({ kind: "age", years: 31, about: false, words: true });
    expect(told[3].parts.year).toMatchObject({ kind: "date", event: "fd" });
    expect(coupleNames(records())).toEqual({ father: "Frederick", mother: "Susanna" });
  });

  it("words the wedding by how much of its date is known", () => {
    const wedding = (date?: ReturnType<typeof day>, bare = false) => english({ events: [{ handle: "w", type: "Marriage", date }] }, bare)[0];
    expect(wedding(day(1846, 2))).toBe("{father} and {mother} were married in {date}.");
    expect(wedding(day(1846))).toBe("{father} and {mother} were married in {date}.");
    expect(wedding(day(1846), true)).toBe("{father} and {mother} were married {date}.");
    expect(wedding(day(1846, 0, 0, Modifier.ABOUT))).toBe("{father} and {mother} were married {date}.");
    expect(wedding()).toBe("{father} and {mother} were married.");
  });

  it("doesn't call a couple married who aren't recorded as that", () => {
    const first = (type: string) => english({ family: { type, event_ref_list: [] } })[0];
    expect(first("Married")).toBe("{father} and {mother} were married.");
    expect(first("Unmarried")).toBe("{father} and {mother} were partners, but not married.");
    expect(first("Unknown")).toBe("{father} and {mother} are recorded as partners.");
  });

  it("gives no ages, homes or ending when one of them may be living", () => {
    const change = {
      family: { event_ref_list: [{ ref: "w" }, { ref: "h" }, { ref: "x" }] }, people: [someone("MO", "Susanna", "Coffman", 0, [])],
      events: [{ handle: "h", type: "Residence", place: "clinton" }, { handle: "x", type: "Divorce", date: day(1860) }],
    };
    expect(english(change)).toEqual(["{father} and {mother} were married on {date} in {place}.", "{count} children are recorded: {children}."]);
  });

  it("says where they lived together, not where one of them did", () => {
    const events = [
      { handle: "h", type: "Residence", date: day(1850), place: "clinton" }, { handle: "s", type: "Census", date: day(1860), place: "butler" },
      { handle: "o", type: "Residence", date: day(1830), place: "elsewhere" },
    ];
    const with_ = (who: BriefPerson, ...refs: string[]) => ({ ...who, event_ref_list: [...who.event_ref_list!, ...refs.map((ref) => ({ ref, role: "Primary" }))] });
    const told = tell({ family: { event_ref_list: [{ ref: "w" }, { ref: "h" }] }, people: [with_(FATHER, "s", "o"), with_(MOTHER, "s")], events });
    const homes = told.find((s) => s.english === "They lived in {places}.");
    expect(homes?.parts.places).toMatchObject({ items: [{ what: { handle: "clinton" } }, { what: { handle: "butler" } }] });
  });

  it("tells of a divorce instead of a death", () => {
    const last = (date?: ReturnType<typeof day>) => english({ family: { event_ref_list: [{ ref: "w" }, { ref: "x" }] }, events: [{ handle: "x", type: "Divorce", date }] }).slice(-1)[0];
    expect(last(day(1860, 4, 2))).toBe("They were divorced in {year}.");
    expect(last(day(1860, 0, 0, Modifier.ABOUT))).toBe("They were later divorced.");
    expect(last()).toBe("They were later divorced.");
  });

  it("doesn't guess who died first, or how long it lasted", () => {
    const last = (...events: BriefEvent[]) => english({ events }).slice(-1)[0];
    const children = "{count} children are recorded: {children}.";
    expect(last({ handle: "md", type: "Death", date: day(1877) })).toBe(children);
    expect(last({ handle: "md", type: "Death" })).toBe(children);
    expect(last({ handle: "md", type: "Death", date: day(1870) })).toBe("They were married for {years}, until her death in {year}.");
    expect(last({ handle: "fd", type: "Death", date: day(1870, 0, 0, Modifier.ABOUT) })).toBe(children);
    expect(last({ handle: "fd", type: "Death", date: { ...day(1870), quality: Quality.ESTIMATED } })).toBe("They were married for {years}.");
  });

  it("counts the children it can't name", () => {
    const child_ref_list = [...FAMILY.child_ref_list!, { ref: "private" }];
    expect(tell({ family: { child_ref_list } })[2].parts).toMatchObject({ count: { text: "3" }, children: { more: 1 } });
    expect(english({ family: { child_ref_list: [{ ref: "private" }] } })[2]).toBe("One child is recorded.");
  });

  it("leaves off a comma stored after a name", () => {
    const people = [{ ...CHILDREN[0], primary_name: { first_name: "Adele," } }, { ...FATHER, primary_name: { ...FATHER.primary_name, first_name: "Frederick," } }];
    expect(tell({ people })[2].parts.children).toMatchObject({ items: [{ what: { name: "Adele" } }, { what: { name: "John" } }] });
    expect(coupleNames(records({ people }))?.father).toBe("Frederick");
  });

  it("says nothing when only one of the couple is recorded", () => {
    expect(english({ family: { mother_handle: null } })).toEqual([]);
  });
});
