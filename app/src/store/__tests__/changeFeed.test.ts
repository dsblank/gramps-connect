import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ guest: false }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../apiFetch", async (o) => ({ ...(await o<object>()), apiFetch }));
vi.mock("../../auth/auth", async (o) => ({ ...(await o<object>()), getToken: async () => "tok", hasPermissions: () => !auth.guest }));

import { openChangeFeed, onlyEstimatesChanged } from "../changeFeed";
import { isEstimateMessage } from "../lifeEstimate/messages";

const EST = [{ type: "birth_est_min", value: "5" }];
type Rec = { type: string; handle: string; change: number; attribute_list?: object[] };
let records: Rec[];
let history: { id: number; description: string; timestamp: number; changes: { obj_class: string; obj_handle: string; trans_type: number }[] }[];
let calls: URL[];
const tx = (id: number, description: string, timestamp: number, handles: string[], cls = "Person", trans_type = 1) => ({
  id, description, timestamp, changes: handles.map((obj_handle) => ({ obj_class: cls, obj_handle, trans_type })),
});

beforeEach(() => {
  auth.guest = false;
  calls = [];
  // Four people and an event; the tool ran at 1000, then e was edited.
  records = [
    { type: "event", handle: "e", change: 1100 },
    ...["a", "b", "c", "d"].map((handle, i) => ({ type: "person", handle, change: 1000 - i, attribute_list: EST })),
    { type: "place", handle: "p", change: 500 },
  ];
  history = [tx(5, "Edit Event", 1100, ["e"], "Event"), tx(4, "Estimate birth and death dates", 1000, ["a", "b", "c", "d"]), tx(3, "Edit Person", 700, ["b"]), tx(2, "Delete Person", 650, ["gone"], "Person", 2), tx(1, "Edit Person", 400, ["a", "b"])];
  apiFetch.mockImplementation(async (input: string) => {
    const url = new URL(input, "http://x");
    calls.push(url);
    const q = url.searchParams;
    if (url.pathname.endsWith("/search/")) {
      const types = q.get("type")?.split(",");
      const all = records.filter((r) => !types || types.includes(r.type)).sort((x, y) => y.change - x.change);
      const [page, size] = [Number(q.get("page")), Number(q.get("pagesize"))];
      return Response.json(all.slice((page - 1) * size, page * size).map((r) => ({ object_type: r.type, handle: r.handle, score: null, object: r })), { headers: { "X-Total-Count": String(all.length) } });
    }
    if (url.pathname.includes("/history/objects/")) {
      const handle = url.pathname.split("/").pop();
      return Response.json([{ trans_type: 1, old_data: { change: handle === "c" ? 90 : 100 }, new_data: {} }], { headers: { "X-Total-Count": "1" } });
    }
    if (url.pathname.endsWith("/history/")) {
      const before = Number(q.get("before_id") ?? Infinity);
      return Response.json(history.filter((h) => h.id < before).slice(0, Number(q.get("pagesize"))));
    }
    return Response.json(records.find((r) => url.pathname.endsWith(`/${r.handle}`)));
  });
});

const shown = ({ hits }: { hits: { handle: string; object: object }[] }) => hits.map((h) => `${h.handle}@${(h.object as Rec).change}`);

describe("openChangeFeed", () => {
  it("lists people at their last real edit, then those never edited", async () => {
    const feed = openChangeFeed(null, 10);
    const all = await feed.next();
    expect(shown(all)).toEqual(["e@1100", "b@700", "p@500", "a@400", "d@100", "c@90"]);
    expect(all.more).toBe(false);
  });
  it("goes on from where it was", async () => {
    const feed = openChangeFeed(null, 2);
    expect(shown(await feed.next())).toEqual(["e@1100", "b@700"]);
    expect(shown(await feed.next())).toEqual(["p@500", "a@400"]);
    expect(shown(await feed.next())).toEqual(["d@100", "c@90"]);
  });
  it("does the same for people alone", async () => {
    expect(shown(await openChangeFeed("person", 3).next())).toEqual(["b@700", "a@400", "d@100"]);
  });
  it("leaves a tree without estimates to one search", async () => {
    records.forEach((r) => delete r.attribute_list);
    expect(shown(await openChangeFeed(null, 3).next())).toEqual(["e@1100", "a@1000", "b@999"]);
    expect(calls).toHaveLength(1);
  });
  it("shows a guest, who can't read the history, everything but people", async () => {
    auth.guest = true;
    expect(shown(await openChangeFeed(null, 10).next())).toEqual(["e@1100", "p@500"]);
    expect(calls.some((c) => c.pathname.includes("history"))).toBe(false);
  });
  it("skips a long run of the tool in one step", async () => {
    history = [
      ...Array.from({ length: 200 }, (_, i) => tx(300 - i, `Estimate birth and death dates (${200 - i} of 200)`, 1000, ["a"])),
      tx(3, "Edit Person", 700, ["b"]),
    ];
    expect(shown(await openChangeFeed("person", 1).next())).toEqual(["b@700"]);
    expect(calls.filter((c) => c.pathname.endsWith("/history/")).length).toBeLessThanOrEqual(3);
  });
});

it("tells estimates from edits", () => {
  expect(["Estimate birth and death dates (3 of 10)", "Undo: Remove estimated birth and death dates", "Redo: Undo: Update estimated birth and death dates"].map(isEstimateMessage)).toEqual([true, true, true]);
  expect(["Edit Person", "", undefined].map(isEstimateMessage)).toEqual([false, false, false]);
  const change = (old: object, now: object) => ({ trans_type: 1, old_data: { change: 1, attribute_list: [], ...old }, new_data: { change: 2, attribute_list: EST, ...now } });
  expect(onlyEstimatesChanged(change({}, {}))).toBe(true);
  expect(onlyEstimatesChanged(change({ gender: 0 }, { gender: 1 }))).toBe(false);
});
