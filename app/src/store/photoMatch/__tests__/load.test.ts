import { beforeEach, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
const detail = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock("../../apiFetch", async (original) => ({ ...(await original<object>()), apiFetch }));
vi.mock("../../objectDetail", async (original) => ({
  ...(await original<object>()),
  fetchObjectExtended: async () => detail.current,
}));

import { loadPeople, loadPhotoContext } from "../load";

const dated = (year: number) => ({ modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, year, false], text: "", newyear: 0 });
const row = (handle: string, events: string[] = [], birth = -1) => ({
  handle, gender: 0, primary_name: { first_name: handle, surname_list: [] }, birth_ref_index: birth, death_ref_index: -1,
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
      ];
    } else if (where.startsWith("handle in [")) items = [row("anna", ["born"], 0)];
    else if (where.startsWith("handle in ancestors") && where.includes("generations=1) or handle in descendants")) items = [row("sister", ["baptized"])];
    else if (where.startsWith("handle in ancestors")) items = [row("sister", ["baptized"]), row("uncle")];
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

it("asks nothing for a photo with nobody in it", async () => {
  expect(await loadPeople("tok", [], [])).toEqual({ marked: [], candidates: [] });
  expect(apiFetch).not.toHaveBeenCalled();
});

it("reads the photo's date and place from its event, and who has it unmarked", async () => {
  detail.current = {
    date: dated(0),
    extended: {
      backlinks: {
        event: [{ handle: "wedding", date: dated(1921), place: "ohio" }],
        person: [
          { handle: "anna", media_list: [{ ref: "photo", rect: [1, 1, 9, 9] }] },
          { handle: "karl", media_list: [{ ref: "photo", rect: [] }] },
        ],
      },
    },
  };
  expect(await loadPhotoContext("tok", "photo")).toEqual({ own: dated(0), date: dated(1921), places: ["ohio"], attached: ["karl"] });
});
