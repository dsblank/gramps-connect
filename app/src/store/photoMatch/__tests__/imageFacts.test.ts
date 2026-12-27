import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDate, Modifier, type GrampsDate } from "@gramps-connect/gramps-date";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../../apiFetch", async (o) => ({ ...(await o<object>()), apiFetch }));
vi.mock("../../../auth/auth", async (o) => ({ ...(await o<object>()), getToken: async () => "tok" }));

import type { ObjectDetail } from "../../objectDetail";
import { imageFacts, type FactEvent, type FactPerson } from "../imageFacts";
import { loadImageFacts } from "../loadImageFacts";

const on = (year: number, month = 6, day = 1) => makeDate({ start: [day, month, year] });
const person = (name: string, birth: GrampsDate | null, death: GrampsDate | null, more: Partial<FactPerson> = {}): FactPerson => ({ handle: name, name, birth, death, burial: null, estimates: [], ...more });
const event = (handle: string, type: string, year: number, people: string[], place: string | null = null): FactEvent => ({ handle, type, date: on(year), place, people });
const said = (l: { year: number; because: string; person: FactPerson } | null) => l && [l.year, l.because, l.person.name];
const anna = person("Anna", on(1890), on(1960));
const karl = person("Karl", on(1885), on(1931));

describe("imageFacts: when", () => {
  it("is while everyone was alive, and says who set each limit", () => {
    const f = imageFacts([anna, karl], []);
    expect([said(f.notBefore), said(f.notAfter)]).toEqual([[1890, "born", "Anna"], [1931, "died", "Karl"]]);
    expect(f.likely).toMatchObject({ quality: 1, modifier: Modifier.RANGE, dateval: [0, 0, 1890, false, 0, 0, 1931, false] });
  });
  it("uses a burial for a missing death", () => {
    expect(said(imageFacts([person("Eva", on(1900), null, { burial: on(1950) })], []).notAfter)).toEqual([1950, "buried", "Eva"]);
  });
  it("uses a stored estimate, or a lifetime, where a date is missing", () => {
    const estimates = [{ name: "birth_est_min", value: "2409543", hidden: false }, { name: "birth_est_max", value: "2415020", hidden: false }]; // 1885 to 1899
    expect(said(imageFacts([person("Eva", null, on(1950), { estimates })], []).notBefore)).toEqual([1885, "estimated", "Eva"]);
    const f = imageFacts([person("Eva", null, on(1950)), person("Max", on(1840), null)], [], { maxAge: 100 });
    expect([said(f.notBefore), said(f.notAfter)]).toEqual([[1850, "lifetime", "Eva"], [1940, "lifetime", "Max"]]);
  });
  it("leaves the end open for someone who may be alive", () => {
    const f = imageFacts([person("Eva", on(1980), null)], []);
    expect(f.notAfter).toBeNull();
    expect(f.likely).toMatchObject({ modifier: Modifier.AFTER, dateval: [0, 0, 1979, false] });
  });
  it("takes no limit from the open end of a date", () => {
    expect(imageFacts([person("Eva", makeDate({ modifier: Modifier.BEFORE, start: [0, 0, 1900] }), null)], []).notBefore).toBeNull();
  });
  it("offers nothing when they weren't alive at once", () => {
    const f = imageFacts([karl, person("Eva", on(1950), null)], []);
    expect([f.impossible, f.likely, f.events]).toEqual([true, null, []]);
  });
  it("goes by the image's own event, unless that can't be", () => {
    expect(imageFacts([anna], [], { event: on(1912) }).likely).toEqual(on(1912));
    expect(imageFacts([anna], [], { event: on(1800) }).likely).toMatchObject({ modifier: Modifier.RANGE });
  });
});

describe("imageFacts: an image with a date", () => {
  it("offers no other, and says nothing when it fits", () => {
    const f = imageFacts([anna, karl], [], { own: on(1920) });
    expect([f.likely, f.notBefore, f.notAfter, f.dateContradicts]).toEqual([null, null, null, false]);
  });
  it("says what it contradicts", () => {
    const f = imageFacts([anna, karl], [], { own: on(1998) });
    expect([f.dateContradicts, f.notBefore, said(f.notAfter)]).toEqual([true, null, [1931, "died", "Karl"]]);
  });
  it("isn't called wrong by an estimate", () => {
    expect(imageFacts([person("Eva", on(1840), null)], [], { own: on(1998) }).dateContradicts).toBe(false);
  });
});

describe("imageFacts: where, and what", () => {
  const events = [
    event("wedding", "Marriage", 1912, ["Anna", "Karl"], "bremen"),
    event("job", "Occupation", 1905, ["Karl"], "berlin"),
    event("job2", "Occupation", 1906, ["Karl"], "berlin"),
    event("late", "Residence", 1950, ["Anna", "Karl"]),
    event("d", "Death", 1931, ["Anna", "Karl"]),
    event("u", "_UPD", 1912, ["Anna", "Karl"]),
  ];
  it("lists what brought them together while all were alive", () => {
    const f = imageFacts([anna, karl], events);
    expect(f.events.map((e) => e.handle)).toEqual(["wedding"]);
    expect(f.place).toEqual({ handle: "bremen", people: ["Anna", "Karl"] });
  });
  it("lists one person's events only near the image's date", () => {
    expect(imageFacts([anna, karl], events, { own: on(1905) }).events.map((e) => e.handle)).toEqual(["job", "job2"]);
  });
});

it("treats a wide date like none: only shared events", () => {
  const own = makeDate({ modifier: Modifier.RANGE, start: [0, 0, 1890], stop: [0, 0, 1931] });
  const events = [event("job", "Occupation", 1905, ["Karl"]), event("wedding", "Marriage", 1912, ["Anna", "Karl"], "bremen")];
  expect(imageFacts([anna, karl], events, { own }).events.map((e) => e.handle)).toEqual(["wedding"]);
  expect(imageFacts([anna, karl], events, { own: on(1998) }).place).toBeNull();
});

it("goes by the tree's own longest lifetime", () => {
  const f = imageFacts([person("Max", on(1840), null)], [], { maxAge: 90 });
  expect(said(f.notAfter)).toEqual([1930, "lifetime", "Max"]);
});

describe("loadImageFacts", () => {
  const raw = (handle: string, birth: number, death: number) => ({
    handle, primary_name: { first_name: handle, surname_list: [] }, attribute_list: [], family_list: ["F"], birth_ref_index: 0, death_ref_index: 1,
    event_ref_list: [{ ref: `${handle}b`, role: "Primary" }, { ref: `${handle}d`, role: "Primary" }],
    extended: { events: [{ handle: `${handle}b`, type: "Birth", date: on(birth) }, { handle: `${handle}d`, type: "Death", date: on(death) }] },
  });
  const link = (handle: string, rect: number[]) => ({ handle, media_list: [{ ref: "M", rect }] });
  const detail = (person: object[], more = {}) => ({ handle: "M", extended: { backlinks: { person } }, ...more }) as unknown as ObjectDetail;
  beforeEach(() => {
    apiFetch.mockReset().mockImplementation(async (url: string) => {
      const records: Record<string, object> = {
        Anna: raw("Anna", 1890, 1960), Karl: raw("Karl", 1885, 1931), bremen: { handle: "bremen", title: "Bremen" },
        F: { handle: "F", father_handle: "Karl", mother_handle: "Anna", extended: { events: [{ handle: "w", type: "Marriage", date: on(1912), place: "bremen" }] } },
      };
      const found = records[new URL(url, "http://x").pathname.split("/").pop()!];
      return found ? Response.json(found) : new Response("", { status: 404 });
    });
  });

  it("reads the marked people and their families once each", async () => {
    const f = await loadImageFacts(detail([link("Anna", [1, 1, 9, 9]), link("Karl", [1, 1, 9, 9]), link("Eva", [])]), new AbortController().signal, 110);
    expect([f!.notBefore?.year, f!.notAfter?.year, f!.events.map((e) => [e.handle, e.people]), f!.titles.get("bremen")]).toEqual([1890, 1931, [["w", ["Karl", "Anna"]]], "Bremen"]);
    expect(apiFetch).toHaveBeenCalledTimes(4);
  });
  it("asks for nothing when nobody is marked", async () => {
    expect(await loadImageFacts(detail([link("Eva", [])]), new AbortController().signal, 110)).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
