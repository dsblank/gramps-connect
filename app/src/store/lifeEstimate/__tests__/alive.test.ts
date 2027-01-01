import { describe, expect, it } from "vitest";
import { parseFact, withFact } from "../../board/facts";
import { withKeptPerson } from "../../factPeople";
import { shownBy, saysIfLiving, smallCitation } from "../alive";
import { conflictOn, notFuture, readReason, storedOn, toStore, withEstimates } from "../attributes";
import { estimateLives, type LifeFamily } from "../estimate";
import { lifePerson, smallEvent, smallPerson } from "../facts";
import { matters } from "../onSave";

const DAY = 2423490; // in March 1923
const date = (modifier = 0) => ({ modifier, quality: 0, calendar: 0, dateval: [12, 3, 1923, false], text: "", sortval: DAY, newyear: 0 }) as never;
const facts = (...values: string[]) => values.reduce<unknown[]>((list, v) => withFact(list, null, parseFact(v)), []);
const obituary = (more: object = {}) => ({ handle: "C", date: date(), attribute_list: facts("Death date; Primary", "Alive (I1, I2); Direct"), ...more });
const bare = (handle: string, gramps_id: string) => ({ handle, gramps_id, birth_ref_index: -1, death_ref_index: -1, event_ref_list: [] });

describe("Alive facts", () => {
  it("say when everyone they name was living", () => {
    const living = shownBy([smallCitation(obituary())!]);
    expect([...living.keys()]).toEqual(["I1", "I2"]);
    const life = estimateLives([lifePerson(smallPerson(bare("a", "I1")), new Map(), living)], []).get("a")!;
    expect([life.birth.max, life.death.min]).toEqual([DAY, DAY]);
    const why = toStore(life).find((e) => e.name === "death_est_min")!.why;
    expect(why).toBe("alive; Citation C");
    expect(readReason(why)).toEqual({ rule: "alive", type: "citation", handle: "C" });
  });
  it("say nothing without a date, or without anyone named", () => {
    expect(smallCitation(obituary({ date: null }))).toBeNull();
    expect(smallCitation(obituary({ attribute_list: facts("Alive", "Birth date (I1)") }))).toBeNull();
  });
  it("are private when the citation or the fact is", () => {
    expect(smallCitation(obituary({ private: true }))!.people.every((p) => p.hidden)).toBe(true);
    const list = facts("Alive (I1)", "Alive (I2)") as { private?: boolean }[];
    list[1].private = true;
    const living = shownBy([smallCitation(obituary({ attribute_list: list }))!]);
    expect([living.get("I1")!.alive[0].hidden, living.get("I2")!.alive[0].hidden]).toEqual([false, true]);
  });
  it("bring estimates up to date when saved, unlike other facts", () => {
    const update = (a: object, b: object) => ({ type: "update", _class: "Citation", handle: "C", old: a, new: b }) as never;
    const plain = obituary({ attribute_list: facts("Birth date") });
    expect(matters(update(plain, obituary()))).toBe(true);
    expect(matters(update(obituary(), plain))).toBe(true);
    expect(matters(update(plain, { ...plain, date: null }))).toBe(false);
    expect(saysIfLiving(null)).toBe(false);
  });
});

describe("Deceased facts", () => {
  const YEAR = 365;
  const on = (handle: string, days: number, ...values: string[]) => ({ handle, date: { ...(date() as object), sortval: DAY + days } as never, attribute_list: facts(...values) });
  /** One person's estimate from these citations, events and families. */
  function life(citations: ReturnType<typeof on>[], { events = [], families = [], more = [] }: { events?: { handle: string; days: number }[]; families?: LifeFamily[]; more?: never[] } = {}) {
    const small = citations.map(smallCitation).filter((c) => c !== null);
    const all = new Map(events.map((e) => [e.handle, smallEvent({ handle: e.handle, type: "Residence", date: on("", e.days).date })]));
    const me = lifePerson(smallPerson({ ...bare("a", "I1"), event_ref_list: events.map((e) => ({ ref: e.handle, role: "Primary" })) }), all, shownBy(small));
    return estimateLives([me, ...more], families).get("a")!;
  }
  it("say they had died by the citation's date", () => {
    const found = life([on("C", 0, "Deceased (I1, I2)")]);
    expect([found.death.min, found.death.max, found.birth.max]).toEqual([-Infinity, DAY, DAY]);
    const why = toStore(found).find((e) => e.name === "death_est_max")!.why;
    expect(readReason(why)).toEqual({ rule: "deceased", type: "citation", handle: "C" });
  });
  it("are private when the citation is", () => {
    const found = life([{ ...on("C", 0, "Deceased (I1)"), private: true } as never]);
    expect(found.death.maxHidden).toBe(true);
  });
  it("count for nothing when doubtful, and nor does Alive", () => {
    for (const how of ["Low", "Very Low"]) expect(smallCitation(on("C", 0, `Deceased (I1); ${how}`, `Alive (I2); Direct; ${how}`))).toBeNull();
    expect(smallCitation(on("C", 0, "Deceased (I1); Normal"))!.people).toHaveLength(1);
    expect(saysIfLiving(on("C", 0, "Deceased (I1); Low"))).toBe(true);
  });
  it("narrow the range together with an earlier Alive", () => {
    const found = life([on("A", 0, "Alive (I1)"), on("D", 5 * YEAR, "Deceased (I1)")]);
    expect([found.death.min, found.death.max, found.conflict]).toEqual([DAY, DAY + 5 * YEAR, undefined]);
  });
  it("aren't believed, nor is a later Alive, when the two disagree", () => {
    for (const order of [["D", "A"], ["A", "D"]]) {
      const each = { D: on("D", 0, "Deceased (I1)"), A: on("A", 5 * YEAR, "Alive (I1)") } as Record<string, ReturnType<typeof on>>;
      const found = life([on("early", -5 * YEAR, "Alive (I1)"), ...order.map((k) => each[k])]);
      expect([found.death.min, found.death.minWhy?.citation]).toEqual([DAY - 5 * YEAR, "early"]);
      expect(found.death.maxWhy?.rule).not.toBe("deceased");
      // Stored, and read back.
      const stored = storedOn(withEstimates([], notFuture(toStore(found), DAY + 100 * YEAR)));
      expect(conflictOn(stored)).toEqual({ deceased: { rule: "deceased", type: "citation", handle: "D" }, living: { rule: "alive", type: "citation", handle: "A" }, hidden: false });
    }
  });
  it("give way to a later event, which backs up an Alive", () => {
    const found = life([on("D", 0, "Deceased (I1)"), on("A", 2 * YEAR, "Alive (I1)")], { events: [{ handle: "e", days: YEAR }] });
    expect(found.death.min).toBe(DAY + 2 * YEAR);
    expect(found.conflict!.deceased.citation).toBe("D");
  });
  it("give way to a later child, but for a father only past nine months", () => {
    const child = (days: number) => ({ handle: "kid", birth: { min: DAY + days, max: DAY + days }, death: null, alive: [], baptism: null, burial: null }) as never;
    const family = (who: "father" | "mother"): LifeFamily => ({ father: null, mother: null, [who]: "a", children: [{ handle: "kid", ofFather: true, ofMother: true }], marriages: [] });
    const at = (who: "father" | "mother", days: number) => life([on("D", 0, "Deceased (I1)")], { families: [family(who)], more: [child(days)] });
    expect(at("mother", 200).conflict!.living).toMatchObject({ rule: "child's birth", who: "kid" });
    expect(at("father", 200).conflict).toBeUndefined();
    expect(at("father", 200).death.max).toBe(DAY);
    expect(at("father", 400).conflict!.living.who).toBe("kid");
  });
});

describe("a witness", () => {
  const events = new Map([["burial", smallEvent({ handle: "burial", type: "Burial", date: date() })]]);
  const at = (role: string) => lifePerson(smallPerson({ ...bare("w", "I9"), event_ref_list: [{ ref: "burial", role }] }), events);
  it("was living then, and isn't taken for the one buried", () => {
    expect(at("Witness").alive).toHaveLength(1);
    expect([at("Witness").burial, at("Witness").dead]).toEqual([null, undefined]);
  });
  it("is told from someone only mentioned", () => expect(at("Unknown").alive).toEqual([]));
});

describe("merging two people", () => {
  const c = obituary({ _class: "Citation" }) as never;
  it("changes facts naming the removed one, once each", () => {
    expect(withKeptPerson(c, "I2", "I7")).toEqual(facts("Death date; Primary", "Alive (I1, I7); Direct"));
    expect(withKeptPerson(c, "I2", "I1")).toEqual(facts("Death date; Primary", "Alive (I1); Direct"));
    expect(withKeptPerson(c, "I5", "I1")).toBeNull();
  });
});
