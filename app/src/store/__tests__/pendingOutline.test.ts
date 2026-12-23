import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@mantine/notifications", () => ({ notifications: { show: vi.fn() } }));
vi.mock("../jobsApi", () => ({
  deleteMedia: vi.fn(async () => {}), uploadMedia: vi.fn(async () => "overlay1"),
  getOrCreateTagHandle: vi.fn(async () => "tag"), tagAndDescribeMedia: vi.fn(async () => {}),
}));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../grampsIds", () => ({ assignGrampsIds: async (_t: string, objects: unknown[]) => ({ objects, assigned: 0 }) }));

import { notifications } from "@mantine/notifications";
import { deleteMedia, tagAndDescribeMedia, uploadMedia } from "../jobsApi";
import { createObjects, updateObject } from "../objectsApi";
import { PLACE_VIEW } from "../views";

let n = 0;
let shapeFound: boolean;
let saveStatus: number;
let saved: any;
const place = (more: object = {}) => ({
  _class: "Place", handle: "p1", lat: "", long: "", media_list: [{ ref: "old" }],
  // A new page each time: an outline is only fetched once a session.
  _pendingOutline: { qid: "Q1", label: "Bavaria", shape: `Data:${n++}.map`, placeType: "State" }, ...more,
});
beforeEach(() => {
  shapeFound = true;
  saveStatus = 200;
  saved = null;
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("https://commons.wikimedia.org")) {
      const data = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] } };
      return new Response(JSON.stringify({ query: { pages: shapeFound ? { 1: { revisions: [{ "*": JSON.stringify({ data }) }] } } : {} } }));
    }
    saved = JSON.parse(init!.body as string);
    return new Response(saveStatus === 200 ? "[]" : JSON.stringify({ error: { message: "Refused" } }), { status: saveStatus });
  }));
});

it("uploads the outline when an edited place is saved, and fills in blank coordinates", async () => {
  await updateObject("tok", PLACE_VIEW, "p1", place());
  expect(tagAndDescribeMedia).toHaveBeenCalledWith("tok", "overlay1", "Bavaria", "tag");
  expect(await (vi.mocked(uploadMedia).mock.calls[0][1] as Blob).text()).toContain("https://www.wikidata.org/wiki/Q1");
  expect(saved).toEqual({ _class: "Place", handle: "p1", lat: "1", long: "1", media_list: [{ ref: "old" }, { _class: "MediaRef", ref: "overlay1" }] });
});

it("does the same for a new place among other new records, keeping its coordinates", async () => {
  await createObjects("tok", [{ _class: "Event", handle: "e1" }, place({ lat: "5", long: "6", media_list: undefined })]);
  expect(saved).toEqual([
    { _class: "Event", handle: "e1" },
    { _class: "Place", handle: "p1", lat: "5", long: "6", media_list: [{ _class: "MediaRef", ref: "overlay1" }] },
  ]);
});

it("saves the place without an outline it can't get, and says so", async () => {
  shapeFound = false;
  await updateObject("tok", PLACE_VIEW, "p1", place());
  expect(saved.media_list).toEqual([{ ref: "old" }]);
  expect(saved).not.toHaveProperty("_pendingOutline");
  expect(notifications.show).toHaveBeenCalledTimes(1);
});

it("deletes the uploaded outline again when the place can't be saved", async () => {
  saveStatus = 403;
  await expect(updateObject("tok", PLACE_VIEW, "p1", place())).rejects.toThrow();
  expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
});
