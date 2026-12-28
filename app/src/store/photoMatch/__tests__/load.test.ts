import { beforeEach, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
const detail = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock("../../apiFetch", async (original) => ({ ...(await original<object>()), apiFetch }));
vi.mock("../../objectDetail", async (original) => ({
  ...(await original<object>()),
  fetchObjectExtended: async () => detail.current,
}));

import { dateToSdn } from "@gramps-connect/gramps-date";
import { estimateSpan, loadEvent, loadPeople, loadPhotoContext, placesWithin } from "../load";

const dated = (year: number) => ({ modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, year, false], text: "", newyear: 0 });
const estimate = (name: string, year: number) => ({ type: { string: name }, value: String(dateToSdn(0, year, 1, 1)), private: false });
const row = (handle: string, events: string[] = [], birth = -1, families: string[] = []) => ({
  handle, gender: 0, primary_name: { first_name: handle, surname_list: [] }, birth_ref_index: birth, death_ref_index: -1,
  family_list: families, parent_family_list: [],
  event_ref_list: events.map((ref) => ({ ref, role: { value: 1 } })),
});

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockImplementation(async (url: string, init: { body: string }) => {
    const { where_expr: where } = JSON.parse(init.body) as { where_expr: string };
    let items: unknown[] = [];
    if (url.includes("/events/")) {
      items = [
        { handle: "born", date: dated(1890), type: { value: 12 }, place: null },
        { handle: "baptized", date: dated(1892), type: { value: 15 }, place: "ohio" },
        { handle: "wedding", date: dated(1912), type: { value: 1 }, place: null },
      ];
    } else if (url.includes("/families/")) items = [{ handle: "f", father_handle: "uncle", mother_handle: "anna", child_ref_list: [], event_ref_list: [{ ref: "wedding" }] }];
    else if (where.startsWith("handle in [")) items = [row("anna", ["born"], 0, ["f"])];
    else if (where.startsWith("handle in ancestors") && where.includes("generations=1) or handle in descendants")) items = [row("sister", ["baptized"])];
    else if (where.startsWith("handle in ancestors")) items = [row("sister", ["baptized"]), { ...row("uncle"), attribute_list: [estimate("birth_est_min", 1870), estimate("birth_est_max", 1900), estimate("death_est_min", 1912)] }];
    return new Response(JSON.stringify({ items }), { status: 200 });
  });
});

it("finds the family of the people marked, the nearer relationship counting", async () => {
  const { marked, candidates } = await loadPeople("tok", ["anna"], []);
  expect(marked.map((p) => [p.handle, p.birth])).toEqual([["anna", { min: 1890, max: 1891 }]]);
  expect(candidates.map((p) => [p.handle, p.kin.get("anna")])).toEqual([["sister", 1], ["uncle", 0.4]]);
  expect(candidates[0].gender).toBe(0);
  // Baptism stands in for a missing birth.
  expect(candidates[0].birth).toEqual({ min: 1892, max: 1893 });
  expect([...candidates[0].places]).toEqual(["ohio"]);
});

it("fills in missing dates with the stored estimates, recorded ones coming first", async () => {
  const { candidates } = await loadPeople("tok", ["anna"], []);
  expect(candidates[1].birth).toEqual({ min: 1870, max: 1900, estimated: true });
  expect(candidates[1].death).toEqual({ min: 1912, max: Infinity, estimated: true, open: true });
  const both = [estimate("birth_est_min", 1700), estimate("birth_est_max", 1720)];
  apiFetch.mockImplementation(async (url: string) => {
    const items = url.includes("/people/") ? [{ ...row("anna", ["born"], 0), attribute_list: both }] : url.includes("/events/") ? [{ handle: "born", date: dated(1890), type: { value: 12 }, place: null }] : [];
    return new Response(JSON.stringify({ items }), { status: 200 });
  });
  expect((await loadPeople("tok", ["anna"], [])).marked[0].birth).toEqual({ min: 1890, max: 1891 });
});

it("closes an estimated birth with one limit", () => {
  expect(estimateSpan([{ name: "birth_est_max", value: String(dateToSdn(0, 1900, 1, 1)), hidden: false }], "birth")).toEqual({ min: 1860, max: 1900, estimated: true, open: true });
  expect(estimateSpan([], "birth")).toBeNull();
});

it("has nobody born in the future", () => {
  const ends = [["birth_est_min", 1990], ["birth_est_max", 2300]].map(([name, y]) => ({ name: name as string, value: String(dateToSdn(0, y as number, 1, 1)), hidden: false }));
  expect(estimateSpan(ends, "birth")!.max).toBeLessThan(new Date().getFullYear() + 1);
});

it("knows who married in when, and what the family took part in", async () => {
  const { candidates, events } = await loadPeople("tok", ["anna"], []);
  const joined = (h: string) => candidates.find((p) => p.handle === h)!.joined!.get("anna");
  expect([joined("uncle"), joined("sister")]).toEqual([{ min: 1912, max: 1913 }, null]);
  expect(events.map((e) => [e.type, e.people])).toEqual([["Marriage", ["uncle", "anna"]], ["Birth", ["anna"]], ["Baptism", ["sister"]]]);
});

it("reads who took part in an event", async () => {
  detail.current = { type: "Marriage", date: dated(1912), extended: { backlinks: { person: [{ handle: "witness" }], family: [{ father_handle: "karl", mother_handle: "anna" }] } } };
  expect((await loadEvent("tok", "wedding"))!.people).toEqual(["witness", "karl", "anna"]);
});

it("asks nothing for a photo with nobody in it", async () => {
  expect(await loadPeople("tok", [], [])).toEqual({ marked: [], candidates: [], families: [], events: [] });
  expect(apiFetch).not.toHaveBeenCalled();
});

it("reads the photo's date and place from its event, and who has it unmarked", async () => {
  detail.current = {
    desc: "",
    path: "scans/picnic.jpg",
    date: dated(0),
    extended: {
      backlinks: {
        event: [{ handle: "wedding", type: "Marriage", date: dated(1921), place: "ohio" }],
        person: [
          { handle: "anna", media_list: [{ ref: "photo", rect: [1, 1, 9, 9] }] },
          { handle: "karl", media_list: [{ ref: "photo", rect: [] }] },
        ],
      },
    },
  };
  expect(await loadPhotoContext("tok", "photo")).toEqual({ title: "picnic.jpg", own: dated(0), date: dated(1921), places: ["ohio"], ownPlaces: [], attached: ["karl"], events: [{ handle: "wedding", type: "Marriage", date: dated(1921), place: "ohio", people: [] }] });
});

it("finds which places are the one chosen or lie inside it", async () => {
  const asked: string[] = [];
  apiFetch.mockImplementation(async (_url: string, init: { body: string }) => {
    asked.push((JSON.parse(init.body) as { where_expr: string }).where_expr);
    return new Response(JSON.stringify({ items: [{ handle: "cemetery" }] }), { status: 200 });
  });
  expect(await placesWithin("tok", ["dayton"], ["dayton", "cemetery", "paris"])).toEqual(new Map([["dayton", "dayton"], ["cemetery", "dayton"]]));
  expect(asked).toEqual(['handle in ["cemetery","paris"] and handle in enclosed_by(handle="dayton")']);
});
