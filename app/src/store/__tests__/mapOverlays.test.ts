import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../api", () => ({ fetchPage: vi.fn() }));
vi.mock("../jobsApi", () => ({
  uploadMedia: vi.fn(), getOrCreateTagHandle: vi.fn(), tagAndDescribeMedia: vi.fn(), uploadMediaFileDetailed: vi.fn(),
}));
vi.mock("../kmlMedia", () => ({ fetchAllKmlFeatures: vi.fn(), fetchAllKmlImageOverlays: vi.fn(), countLeftOutImages: vi.fn() }));
vi.mock("../objectDetail", () => ({ fetchObjectExtended: vi.fn(), getBacklinks: vi.fn() }));
vi.mock("../refListApi", () => ({ attachRefListEntry: vi.fn() }));
vi.mock("../objectsApi", () => ({ fetchPlainObject: vi.fn(), updateObject: vi.fn() }));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../views", () => ({ MEDIA_VIEW: { key: "media" }, PLACE_VIEW: { key: "place" }, TAG_VIEW: { key: "tag" } }));

import { getOrCreateTagHandle, tagAndDescribeMedia, uploadMedia, uploadMediaFileDetailed } from "../jobsApi";
import { countLeftOutImages, fetchAllKmlFeatures, fetchAllKmlImageOverlays } from "../kmlMedia";
import { fetchObjectExtended, getBacklinks } from "../objectDetail";
import { fetchPlainObject, updateObject } from "../objectsApi";
import { attachRefListEntry } from "../refListApi";
import {
  addMapFilesToPlace, attachExistingOverlay, isOverlay, makeOverlayFromMedia, boundsOfOverlay, overlayWhereExpr, spotInOverlay,
} from "../mapOverlays";

const track = {
  type: "Feature" as const,
  geometry: { type: "LineString" as const, coordinates: [[0, 0], [1, 1]] },
  properties: { name: "Walk", _gpxType: "trk", coordinateProperties: { times: ["a", "b"] } },
};

/** The places as saved, starting without coordinates. */
let saved: Record<string, any>;
const overlaysOn = (handle: string) => saved[handle].media_list.map((m: { ref: string }) => m.ref);

beforeEach(() => {
  vi.mocked(uploadMedia).mockReset().mockResolvedValue("overlay1");
  vi.mocked(getOrCreateTagHandle).mockReset().mockResolvedValue("tagOverlay");
  vi.mocked(tagAndDescribeMedia).mockReset().mockResolvedValue(undefined);
  vi.mocked(fetchAllKmlFeatures).mockReset().mockResolvedValue([track]);
  vi.mocked(fetchAllKmlImageOverlays).mockReset().mockResolvedValue([]);
  vi.mocked(countLeftOutImages).mockReset().mockResolvedValue(0);
  vi.mocked(attachRefListEntry).mockReset().mockResolvedValue(undefined as any);
  saved = { p1: { lat: "", long: "", media_list: [] }, p2: { media_list: [{ _class: "MediaRef", ref: "photo" }] } };
  vi.mocked(fetchPlainObject).mockReset().mockImplementation(async (_t, _v, handle) => ({ ...saved[handle] }));
  vi.mocked(updateObject).mockReset().mockImplementation(async (_t, _v, handle, obj) => { saved[handle] = obj; return []; });
});

describe("isOverlay", () => {
  it("needs both the GeoJSON type and the overlay tag", () => {
    expect(isOverlay({ mime: "application/geo+json", tag_list: ["t1"] }, "t1")).toBe(true);
    expect(isOverlay({ mime: "application/geo+json", tag_list: [] }, "t1")).toBe(false);
    expect(isOverlay({ mime: "application/gpx+xml", tag_list: ["t1"] }, "t1")).toBe(false);
    expect(isOverlay({ mime: "application/geo+json", tag_list: ["t1"] }, null)).toBe(false);
  });

  it("has a matching where_expr for pickers", () => {
    expect(overlayWhereExpr()).toBe('mime == "application/geo+json" and any(t.name == "Map overlay" for t in tags)');
  });
});

describe("makeOverlayFromMedia", () => {
  it("writes a new tagged GeoJSON overlay from the file, attached to the given places", async () => {
    expect(await makeOverlayFromMedia("tok", "gpx1", "walk.gpx", ["p1", "p2"])).toEqual({ handle: "overlay1", picturesLeftOut: false, located: true });
    const [, blob, mime] = vi.mocked(uploadMedia).mock.calls[0];
    expect(mime).toBe("application/geo+json");
    expect(JSON.parse(await (blob as Blob).text())).toEqual({
      type: "FeatureCollection",
      "gramps:source": "gpx1",
      features: [{ ...track, properties: { name: "Walk", coordinateProperties: { times: ["a", "b"] } } }],
    });
    expect(tagAndDescribeMedia).toHaveBeenCalledWith("tok", "overlay1", "walk", "tagOverlay");
    expect(overlaysOn("p1")).toEqual(["overlay1"]);
    expect(overlaysOn("p2")).toEqual(["photo", "overlay1"]);
    expect([saved.p1.lat, saved.p1.long]).not.toEqual([saved.p2.lat, saved.p2.long]);
  });

  it("makes nothing from a file with nothing to draw", async () => {
    vi.mocked(fetchAllKmlFeatures).mockResolvedValue([]);
    expect(await makeOverlayFromMedia("tok", "doc1", "notes.kml", ["p1"])).toEqual({ handle: null, picturesLeftOut: false, located: false });
    expect(uploadMedia).not.toHaveBeenCalled();
  });
});

describe("addMapFilesToPlace", () => {
  it("attaches the original as uploaded and an overlay made from it", async () => {
    vi.mocked(uploadMediaFileDetailed).mockReset().mockResolvedValue({ handle: "gpx1", mime: "application/gpx+xml" });
    const result = await addMapFilesToPlace("p1", [new File(["<gpx/>"], "walk.gpx")]);
    expect(result).toEqual({ overlays: 1, empty: [], picturesLeftOut: [], failed: [], located: true });
    expect(vi.mocked(attachRefListEntry).mock.calls[0].slice(2)).toEqual(["p1", "media_list", { _class: "MediaRef", ref: "gpx1" }]);
    // The overlay and the coordinates are one write.
    expect(updateObject).toHaveBeenCalledTimes(1);
    expect(saved.p1).toMatchObject({ lat: "0.5", long: "0.5", media_list: [{ ref: "overlay1" }] });
  });

  it("keeps coordinates the place already has, even only one of them", async () => {
    vi.mocked(uploadMediaFileDetailed).mockReset().mockResolvedValue({ handle: "gpx1", mime: "application/gpx+xml" });
    saved.p1 = { lat: "42° 41′ N", long: "", media_list: [] };
    expect((await addMapFilesToPlace("p1", [new File(["<gpx/>"], "walk.gpx")])).located).toBe(false);
    expect(saved.p1).toMatchObject({ lat: "42° 41′ N", long: "", media_list: [{ ref: "overlay1" }] });
  });

  it("names a KMZ's overlay after the file, and says when its pictures were left out", async () => {
    vi.mocked(uploadMediaFileDetailed).mockReset().mockResolvedValue({ handle: "kmz1", mime: "application/vnd.google-earth.kmz" });
    vi.mocked(countLeftOutImages).mockResolvedValue(2);
    const result = await addMapFilesToPlace("p1", [new File(["PK"], "Ohio.kmz")]);
    expect(result).toEqual({ overlays: 1, empty: [], picturesLeftOut: ["Ohio.kmz"], failed: [], located: true });
    expect(tagAndDescribeMedia).toHaveBeenCalledWith("tok", "overlay1", "Ohio", "tagOverlay");
  });

  it("reports a file with nothing to draw, and one that failed, without stopping", async () => {
    vi.mocked(uploadMediaFileDetailed).mockReset()
      .mockRejectedValueOnce(new Error("quota exceeded"))
      .mockResolvedValueOnce({ handle: "kml1", mime: "application/vnd.google-earth.kml+xml" });
    vi.mocked(fetchAllKmlFeatures).mockResolvedValue([]);
    const result = await addMapFilesToPlace("p1", [new File(["x"], "a.gpx"), new File(["y"], "b.kml")]);
    expect(result).toEqual({ overlays: 0, empty: ["b.kml"], picturesLeftOut: [], failed: [{ name: "a.gpx", message: "quota exceeded" }], located: false });
    expect(attachRefListEntry).toHaveBeenCalledTimes(1);
    expect(updateObject).not.toHaveBeenCalled();
  });
});

describe("attachExistingOverlay", () => {
  const onPlaces = (...handles: string[]) => {
    vi.mocked(fetchObjectExtended).mockReset().mockResolvedValue({} as any);
    vi.mocked(getBacklinks).mockReset().mockReturnValue({ place: handles.map((handle) => ({ handle })) } as any);
  };

  it("puts a place without coordinates in the middle", async () => {
    onPlaces();
    expect(await attachExistingOverlay("p1", "o1")).toEqual({ located: true });
    expect(saved.p1).toMatchObject({ lat: "0.5", long: "0.5", media_list: [{ ref: "o1" }] });
  });

  it("puts it beside the middle when another place has the overlay", async () => {
    onPlaces("p9");
    await attachExistingOverlay("p1", "o1");
    expect(saved.p1).toMatchObject({ lat: "0.5", long: "0.35" });
  });

  it("does nothing on a place that has it, and only attaches one it can't read", async () => {
    onPlaces("p1");
    expect(await attachExistingOverlay("p1", "o1")).toBeNull();
    expect(updateObject).not.toHaveBeenCalled();
    onPlaces();
    vi.mocked(fetchAllKmlFeatures).mockResolvedValue([]);
    expect(await attachExistingOverlay("p1", "o1")).toEqual({ located: false });
    expect(saved.p1).toMatchObject({ lat: "", long: "", media_list: [{ ref: "o1" }] });
  });
});

describe("boundsOfOverlay", () => {
  const square = (w: number, s: number, e: number, n: number, properties = {}) => ({
    type: "Feature" as const, properties,
    geometry: { type: "Polygon" as const, coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
  });

  it("counts only the last version of a boundary that changed", () => {
    expect(boundsOfOverlay([
      square(-104, 40, -90, 49, { name: "Iowa", timespan: { begin: "1838-07-04", end: "1846-12-27" } }),
      square(-96, 40, -90, 43, { name: "Iowa", timespan: { begin: "1846-12-28" } }),
    ], [])).toEqual([-96, 40, -90, 43]);
  });

  it("finds the middle of one that crosses the 180th meridian", () => {
    const bounds = boundsOfOverlay([square(172, 51, 180, 53), square(-180, 51, -130, 71)], [])!;
    expect(spotInOverlay(bounds, 0, 1)).toEqual({ lat: "61", long: "-159" });
  });

  it("reads images, and finds nothing in an empty overlay", () => {
    expect(boundsOfOverlay([], [{ corners: [[0, 2], [2, 2], [2, 0], [0, 0]] }])).toEqual([0, 0, 2, 2]);
    expect(boundsOfOverlay([], [])).toBeNull();
  });
});
