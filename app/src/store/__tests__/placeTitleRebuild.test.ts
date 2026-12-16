import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceRecord } from "../placeDisplay";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue(null),
}));

const index = vi.hoisted(() => ({
  places: new Map<string, unknown>(),
  titles: new Map<string, string>(),
  grampsIds: new Map<string, string>(),
}));
const complete = vi.hoisted(() => ({ value: true }));
vi.mock("../placeIndex", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../placeIndex")>()),
  completePlaceIndex: () => (complete.value ? index : null),
}));

const loaded = vi.hoisted(() => ({ records: {} as Record<string, Record<string, unknown>> }));
vi.mock("../board/records", () => ({
  loadRecords: vi.fn(async () => loaded.records),
}));
const posted = vi.hoisted(() => ({ items: null as unknown[] | null }));
vi.mock("../transactionsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../transactionsApi")>()),
  postTransaction: vi.fn(async (items: unknown[]) => {
    posted.items = items;
    return items;
  }),
}));

import { findPlaceTitleRebuilds, rebuildPlaceTitles } from "../placeTitleRebuild";

function add(handle: string, id: string, title: string, name: string, parent?: string) {
  const place: PlaceRecord = { name: { value: name, lang: "" }, altNames: [], type: 0, parents: parent ? [{ ref: parent }] : [] };
  index.places.set(handle, place);
  index.titles.set(handle, title);
  index.grampsIds.set(handle, id);
}

beforeEach(() => {
  index.places.clear();
  index.titles.clear();
  index.grampsIds.clear();
  complete.value = true;
  posted.items = null;
  add("IL", "P1", "Illinois", "Illinois");
  add("SPR", "P10", "springfield il", "Springfield", "IL"); // typed by hand
  add("CHI", "P2", "", "Chicago", "IL"); // blank
  add("PEO", "P3", "Peoria, Illinois", "Peoria", "IL"); // already built
  add("NONAME", "P4", "Somewhere", "", "IL");
});

describe("findPlaceTitleRebuilds", () => {
  it("lists the selected places whose stored title isn't the built one, hand-typed and blank ones included", () => {
    expect(findPlaceTitleRebuilds(["SPR", "CHI", "PEO", "IL", "NONAME", "SPR"])).toEqual([
      { handle: "CHI", grampsId: "P2", from: "", to: "Chicago, Illinois" },
      { handle: "SPR", grampsId: "P10", from: "springfield il", to: "Springfield, Illinois" },
    ]);
  });

  it("only looks at the selected places", () => {
    expect(findPlaceTitleRebuilds(["PEO"])).toEqual([]);
  });

  it("waits for a complete Places cache", () => {
    complete.value = false;
    expect(findPlaceTitleRebuilds(["SPR"])).toBeNull();
  });
});

describe("rebuildPlaceTitles", () => {
  it("saves every title in one transaction, from the records as read now", async () => {
    const spr = { _class: "Place", handle: "SPR", title: "springfield il", name: { value: "Springfield" } };
    loaded.records = { SPR: spr }; // CHI was deleted since the preview
    const done = await rebuildPlaceTitles(
      [
        { handle: "SPR", grampsId: "P10", from: "springfield il", to: "Springfield, Illinois" },
        { handle: "CHI", grampsId: "P2", from: "", to: "Chicago, Illinois" },
      ],
      "Rebuild 2 place titles",
    );
    expect(done.changed).toBe(1);
    expect(posted.items).toEqual([
      { type: "update", _class: "Place", handle: "SPR", old: spr, new: { ...spr, title: "Springfield, Illinois" } },
    ]);
  });

  it("writes nothing when no title changes", async () => {
    loaded.records = { PEO: { _class: "Place", handle: "PEO", title: "Peoria, Illinois" } };
    const done = await rebuildPlaceTitles([{ handle: "PEO", grampsId: "P3", from: "x", to: "Peoria, Illinois" }], "m");
    expect(done).toEqual({ transaction: [], changed: 0 });
    expect(posted.items).toBeNull();
  });
});
