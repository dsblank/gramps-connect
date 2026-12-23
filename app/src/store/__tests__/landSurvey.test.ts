import type { Polygon } from "geojson";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../jobsApi", () => ({ deleteMedia: vi.fn() }));
vi.mock("../kmlMedia", () => ({}));
vi.mock("../mapOverlays", async (original) => ({ ...await original<object>(), createOverlay: vi.fn() }));
vi.mock("../objectsApi", () => ({ fetchPlainObject: vi.fn(), updateObject: vi.fn() }));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../views", () => ({ PLACE_VIEW: { key: "place" } }));

import { deleteMedia } from "../jobsApi";
import { createOverlay, removeAddedOverlay } from "../mapOverlays";
import { fetchPlainObject, updateObject } from "../objectsApi";
import { quarterQuarters, readPart } from "../landDescription";
import {
  addParcels, findParcel, findTownships, parcelsIn, parcelsSource, readNumber, type ChosenParcel, type Township,
} from "../landSurvey";

// A section a mile square near 40° north, and its quarter-quarters.
const HIGH = 0.01447;
const WIDE = HIGH / Math.cos((40 * Math.PI) / 180);
const box = (x: number, y: number, w: number, h: number): Polygon => {
  const at = (u: number, v: number) => [Number((-89 + u * WIDE).toFixed(6)), Number((40 + v * HIGH).toFixed(6))];
  return { type: "Polygon", coordinates: [[at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h), at(x, y)]] };
};
const feature = (geometry: Polygon, properties: Record<string, unknown>) => ({ type: "Feature", geometry, properties });
const ALL_16 = quarterQuarters([])!.map((no) => feature(
  box((no[3] === "E" ? 0.5 : 0) + (no[1] === "E" ? 0.25 : 0), (no[2] === "N" ? 0.5 : 0) + (no[0] === "N" ? 0.25 : 0), 0.25, 0.25),
  { SECDIVTYP: "A", SECDIVNO: no }));

let layers: Record<string, unknown[]>;
let asked: { layer: string; where: string }[];
let nth = 0;
const town = (id = `T${nth++}`): Township => ({ id, meridian: "3rd Meridian", shape: box(0, 0, 6, 6), miles: null });
const find = (section: number | null, part: string, tw = town()) => findParcel(tw, "T5N R5E", section, readPart(part)!);

beforeEach(() => {
  asked = [];
  layers = { 1: [], 2: [feature(box(0, 0, 1, 1), { FRSTDIVNO: "14" })], 3: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    const layer = pathname.split("/").slice(-2)[0];
    asked.push({ layer, where: searchParams.get("where")! });
    return new Response(JSON.stringify({ type: "FeatureCollection", features: layers[layer] }));
  }));
  vi.mocked(createOverlay).mockReset().mockResolvedValue("overlay1");
  vi.mocked(fetchPlainObject).mockReset().mockResolvedValue({ handle: "p1", lat: "", long: "", media_list: [{ ref: "m0" }] });
  vi.mocked(updateObject).mockReset().mockResolvedValue([]);
  vi.mocked(deleteMedia).mockReset().mockResolvedValue(undefined);
});

describe("finding townships", () => {
  const wanted = { state: "IL", township: 5, townshipHalf: false, townshipDir: "N", range: 5, rangeHalf: false, rangeDir: "E" } as const;

  it("puts the one the place is in first", async () => {
    layers[1] = [
      feature(box(100, 0, 6, 6), { PLSSID: "far", PRINMER: "2nd Meridian" }), feature(box(0, 0, 6, 6), { PLSSID: "near", PRINMER: "4th Meridian" }),
    ];
    const found = await findTownships(wanted, [40.01, -88.99]);
    expect(found.map((tw) => tw.id)).toEqual(["near", "far"]);
    expect(found[0].miles).toBe(0);
    expect(found[1].miles).toBeGreaterThan(90);
    expect(asked[0].where).toContain("STATEABBR='IL' AND TWNSHPNO='005' AND TWNSHPDIR='N'");
  });

  it("asks for half townships only when it's one", async () => {
    await findTownships({ ...wanted, state: "OR", townshipHalf: true }, null);
    expect(asked[0].where).toContain("TWNSHPFRAC='2'");
    expect(asked[0].where).toContain("RANGEFRAC<>'2'");
  });

  it("reads whole and half numbers", () => {
    expect(readNumber("5")).toEqual({ n: 5, half: false });
    expect(readNumber(" 12½")).toEqual({ n: 12, half: true });
    expect(readNumber("12 1/2")).toEqual({ n: 12, half: true });
    for (const bad of ["", "0", "x", "5N", "1'; --"]) expect(readNumber(bad), bad).toBeNull();
  });
});

describe("finding a parcel", () => {
  it("joins the survey's own quarter-quarters", async () => {
    layers[3] = ALL_16;
    const { found } = await find(14, "SE¼");
    expect(found).toMatchObject({ kind: "part", approximate: false, label: "SE¼, Section 14, T5N R5E, 3rd Meridian" });
    expect(found!.shape.type).toBe("Polygon");
    expect(found!.acres).toBeGreaterThan(158);
    expect(found!.acres).toBeLessThan(162);
  });

  it("divides the section when the survey doesn't have them all", async () => {
    layers[3] = ALL_16.slice(1);
    const { found } = await find(14, "SW¼");
    expect(found).toMatchObject({ approximate: true, irregular: false });
    expect(Math.round(found!.acres)).toBe(160);
  });

  it("warns when the section is far from square", async () => {
    layers[2] = [feature(box(0, 0, 0.5, 1), { FRSTDIVNO: "14" })];
    expect((await find(14, "NW¼")).found).toMatchObject({ approximate: true, irregular: true });
  });

  it("finds a lot, or offers its section", async () => {
    layers[3] = [feature(box(0, 0, 0.2, 0.2), { SECDIVTYP: "L", SECDIVNO: "5" })];
    const tw = town();
    expect((await find(14, "Lot 5", tw)).found).toMatchObject({ kind: "lot", label: "Lot 5, Section 14, T5N R5E, 3rd Meridian" });
    expect(await find(14, "Lot 6", tw)).toMatchObject({ noLot: 6, found: { kind: "section" } });
  });

  it("takes a whole township without a section, and finds nothing where there isn't one", async () => {
    expect((await find(null, "")).found).toMatchObject({ kind: "township" });
    layers[2] = [];
    expect((await find(14, "")).found).toBeNull();
  });

  it("asks again after a failure", async () => {
    const tw = town();
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ error: { code: 500 } })));
    await expect(find(14, "", tw)).rejects.toThrow("can't be reached");
    vi.mocked(fetch).mockImplementation(answer);
    expect((await find(14, "", tw)).found).toMatchObject({ kind: "section" });
  });
});

describe("adding parcels", () => {
  const chosen = async (): Promise<ChosenParcel> => ({ ...(await find(14, "NW¼", town("IL1"))).found!, words: "the NW¼ of Section 14" });

  it("makes one overlay and one change to the place, coordinates included", async () => {
    const parcel = await chosen();
    const added = await addParcels("p1", "NW¼", [parcel], true);
    const [, features, , desc, source] = vi.mocked(createOverlay).mock.calls[0];
    expect(features[0].properties).toMatchObject({ name: parcel.label, landDescription: "the NW¼ of Section 14", approximate: true, color: expect.stringMatching(/^#/) });
    expect(desc).toBe("NW¼");
    expect(parcelsIn([source!, "https://example.org"])).toEqual(new Set(["IL1/14/NW"]));
    expect(updateObject).toHaveBeenCalledTimes(1);
    const saved = vi.mocked(updateObject).mock.calls[0][3];
    expect(saved).toMatchObject({ lat: added.coords!.lat, media_list: [{ ref: "m0" }, { _class: "MediaRef", ref: "overlay1" }] });
    expect(Number(saved.lat)).toBeCloseTo(40 + HIGH * 0.75, 4);

    vi.mocked(fetchPlainObject).mockResolvedValue({ ...saved });
    await removeAddedOverlay("p1", added);
    expect(vi.mocked(updateObject).mock.calls[1][3]).toMatchObject({ lat: "", long: "", media_list: [{ ref: "m0" }] });
    expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
  });

  it("never replaces coordinates, when adding or undoing", async () => {
    vi.mocked(fetchPlainObject).mockResolvedValue({ handle: "p1", lat: "41", long: "-90", media_list: [] });
    const added = await addParcels("p1", "NW¼", [await chosen()], true);
    expect(added.coords).toBeNull();
    expect(vi.mocked(updateObject).mock.calls[0][3]).toMatchObject({ lat: "41", long: "-90" });
    await removeAddedOverlay("p1", { ...added, coords: { lat: "40", long: "-89" } });
    expect(updateObject).toHaveBeenCalledTimes(1);
  });

  it("deletes the overlay again when the place can't be saved", async () => {
    vi.mocked(updateObject).mockRejectedValue(new Error("no"));
    await expect(addParcels("p1", "x", [await chosen()], false)).rejects.toThrow("no");
    expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
  });

  it("gives the same land the same id", async () => {
    const tw = town("IL2");
    const [a, b] = [(await find(14, "NW1/4 of SW1/4", tw)).found!, (await find(14, "NWSW", tw)).found!];
    expect(parcelsSource([a])).toBe(parcelsSource([b]));
  });
});
