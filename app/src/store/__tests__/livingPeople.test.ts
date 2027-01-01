import { describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("../../auth/auth", () => ({ getToken: async () => "tok", getTreeId: () => null, hasPermissions: () => true, getCurrentUsername: () => null }));
vi.mock("../apiFetch", () => ({
  apiFetch: async (url: string, init?: { body?: string }) => {
    calls.push(url);
    const where = init?.body ? String(JSON.parse(init.body).where_expr) : "";
    const person = (handle: string, gramps_id: string) => ({ handle, gramps_id, primary_name: { first_name: handle, surname_list: [] }, event_ref_list: handle === "dad" ? [{ ref: "death" }] : [], birth_ref_index: -1, death_ref_index: handle === "dad" ? 0 : -1 });
    const all: Record<string, object[]> = {
      people: [person("ann", "I1"), person("dad", "I2"), person("mum", "I3"), person("kid", "I4"), person("guest", "I5"), person("wife", "I6"), person("named", "I7"), person("step", "I8")],
      families: [{ handle: "F", father_handle: "dad", mother_handle: "mum", child_ref_list: [{ ref: "kid" }] }, { handle: "G", father_handle: null, mother_handle: "wife", child_ref_list: [{ ref: "step" }] }],
      events: [{ handle: "death", date: { dateval: [0, 0, 1915, false] } }],
    };
    if (url.includes("/api/events/?")) return { ok: true, json: async () => [{ handle: "E", backlinks: { person: ["guest"], family: ["G"] } }] };
    const kind = Object.keys(all).find((k) => url.includes(`/api/${k}/`))!;
    const items = all[kind].filter((r) => [...where.matchAll(/"([^"]+)"/g)].some((m) => Object.values(r).includes(m[1])));
    return { ok: true, json: async () => ({ items }) };
  },
}));

import { parseFact, factsOf, formatFact, withFact } from "../board/facts";
import { contradicts, livingOn, peopleTiedTo, withLiving, type LivingState } from "../livingPeople";

const facts = (...values: string[]) => values.reduce<unknown[]>((list, v) => withFact(list, null, parseFact(v)), []);
const said = (list: unknown) => factsOf({ attribute_list: list } as never).map((f) => formatFact(f.fact));
const set = (list: unknown[], ...changes: [string, LivingState | null][]) => said(withLiving(list, new Map(changes)));

describe("withLiving", () => {
  it("makes one fact for everyone alike", () => {
    expect(set(facts("Birth date; Primary"), ["I1", "living"], ["I2", "deceased"], ["I3", "living"])).toEqual(["Birth date; Primary", "Alive (I1, I3)", "Deceased (I2)"]);
  });
  it("adds to a fact that's there, and keeps how it's known", () => {
    expect(set(facts("Alive (I1); Direct"), ["I2", "living"])).toEqual(["Alive (I1, I2); Direct"]);
  });
  it("moves someone, taking out a fact left with nobody", () => {
    expect(set(facts("Alive (I1)", "Age", "Alive (I1, I2); Direct"), ["I1", "deceased"])).toEqual(["Age", "Alive (I2); Direct", "Deceased (I1)"]);
    expect(set(facts("Deceased (I1)"), ["I1", null])).toEqual([]);
  });
  it("adds to neither a doubtful fact nor a private one", () => {
    expect(set(facts("Alive (I1); Low"), ["I2", "living"])).toEqual(["Alive (I1); Low", "Alive (I2)"]);
    const list = facts("Alive (I1)") as { private?: boolean }[];
    list[0].private = true;
    expect(set(list, ["I2", "living"])).toEqual(["Alive (I1)", "Alive (I2)"]);
  });
  it("leaves the list it was given alone", () => {
    const list = facts("Alive (I1)");
    withLiving(list, new Map([["I1", null]]));
    expect(said(list)).toEqual(["Alive (I1)"]);
  });
});

it("livingOn goes by a fact that isn't doubted first", () => {
  expect(livingOn(facts("Deceased (I1, I2); Low", "Alive (I1)"))).toEqual(new Map([["I1", { state: "living", doubtful: false }], ["I2", { state: "deceased", doubtful: true }]]));
});

it("contradicts only where the dates leave no doubt", () => {
  const died = { modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, 1915, false], text: "", sortval: 2420499, newyear: 0 } as never;
  const on = (day: number) => ({ min: day, max: day });
  expect([contradicts("living", died, on(2421000)), contradicts("living", died, on(2420600)), contradicts("deceased", died, on(2420000)), contradicts(null, died, on(2421000)), contradicts("living", null, on(2421000))]).toEqual([true, false, true, false, false]);
});

describe("peopleTiedTo", () => {
  it("takes in families, events and those named, but not the children of a couple whose event it is", async () => {
    const found = await peopleTiedTo({ person: ["ann", "dad"], family: ["F"], event: ["E"] }, ["I7"]);
    expect(found.map((p) => p.handle)).toEqual(["ann", "dad", "guest", "kid", "mum", "named", "wife"]);
    expect(found.find((p) => p.handle === "dad")!.death).toMatchObject({ dateval: [0, 0, 1915, false] });
  });
});
