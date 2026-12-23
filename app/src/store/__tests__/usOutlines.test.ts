import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../jobsApi", () => ({ deleteMedia: vi.fn() }));
vi.mock("../kmlMedia", () => ({ fetchOverlaySource: vi.fn() }));
vi.mock("../mapOverlays", async (original) => ({ ...await original<object>(), createOverlay: vi.fn() }));
vi.mock("../objectsApi", () => ({ fetchPlainObject: vi.fn(), updateObject: vi.fn() }));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../views", () => ({ PLACE_VIEW: { key: "place" } }));

import { deleteMedia } from "../jobsApi";
import { createOverlay } from "../mapOverlays";
import { fetchPlainObject, updateObject } from "../objectsApi";
import { addOutline, placeClues, countyKey, searchAreas, suggestAreas, type Area } from "../usOutlines";

const county = (id: string, name: string, state: string, extra: Partial<Area> = {}): Area => ({
  id, name, state, begin: "1800-01-01", versions: 1, bbox: [0, 0, 1, 1], ...extra,
});
const BARTOW = county("gas_bartow", "Bartow", "Georgia", { otherNames: ["Cass"], bbox: [-85, 34, -84.6, 34.6] });
const COUNTIES = [
  county("mos_cass", "Cass", "Missouri"), BARTOW, county("mis_cass", "Cass", "Michigan", { bbox: [-86.3, 41.7, -85.7, 42.1] }),
  county("vas_norfolk", "Norfolk (extinct)", "Virginia", { end: "1963-01-01" }), county("vas_norfolkic", "Norfolk (city)", "Virginia"),
  county("mas_norfolk", "Norfolk", "Massachusetts"), county("wvs_ohio", "Ohio", "West Virginia", { otherStates: ["Virginia"] }),
  county("nds_cass", "Cass", "North Dakota", { otherStates: ["Dakota Territory"] }),
];
const state = (id: string, name: string, extra: Partial<Area> = {}): Area => ({ id, name, begin: "1800-01-01", versions: 1, bbox: [0, 0, 1, 1], ...extra });
const STATES = [
  state("ga", "Georgia", { bbox: [-91.7, 30.4, -80.8, 35] }), state("wa", "Washington", { bbox: [-124.7, 42, -108.8, 49], otherNames: ["Washington Territory"] }),
  state("ny", "New York", { bbox: [-79.8, 40.5, -71.9, 45] }), state("dk_terr", "Dakota Territory", { end: "1889-11-01" }), state("sd", "South Dakota"),
  county("pas_washington", "Washington", "Pennsylvania", { bbox: [-80.5, 39.7, -79.8, 40.5] }),
  county("nys_newyork", "New York", "New York", { bbox: [-74.1, 40.6, -73.9, 40.9] }),
  county("ors_washington", "Washington", "Oregon", { otherStates: ["Oregon Territory"], bbox: [-124, 45.3, -122.7, 45.8] }),
];
const place = (name: string, extra: Record<string, unknown> = {}) => ({ handle: "p", name: { value: name }, ...extra });
const pick = (p: Record<string, unknown>, ...above: string[]) =>
  suggestAreas(COUNTIES, placeClues(p, above.map((a) => place(a)))).pick?.id;

describe("finding a place's county", () => {
  it("compares names without their kind, spacing, accents and punctuation", () => {
    for (const [a, b] of [["De Kalb County", "DeKalb"], ["Saint Mary's Parish", "St. Marys"], ["Doña Ana Co.", "DONA ANA"], ["County of Kent", "Kent"], ["Norfolk (city)", "City of Norfolk"]]) {
      expect(countyKey(a)).toBe(countyKey(b));
    }
    expect(countyKey("James City County")).not.toBe(countyKey("James"));
  });

  it("uses the state the place is in, however it's written", () => {
    expect(pick(place("Cass County"), "Missouri", "USA")).toBe("mos_cass");
    expect(pick(place("Cass County"), "GA")).toBe("gas_bartow");
    expect(pick(place("Cass, Dakota Territory"))).toBe("nds_cass");
    expect(pick(place("Ohio"), "Virginia")).toBe("wvs_ohio");
  });

  it("uses the place's coordinates", () => {
    expect(pick(place("Cass", { lat: "41.9", long: "-86.0" }))).toBe("mis_cass");
  });

  it("offers namesakes, but picks none, when nothing else agrees", () => {
    const { found, pick: none } = suggestAreas(COUNTIES, placeClues(place("Norfolk"), [place("England")]));
    expect(found).toHaveLength(3);
    expect(none).toBeNull();
    expect(suggestAreas(COUNTIES, placeClues(place(""), []))).toEqual({ found: [], pick: null });
  });

  it("takes a city for a city and a county for a county", () => {
    expect(pick(place("Norfolk", { place_type: "City" }), "Virginia")).toBe("vas_norfolkic");
    expect(pick(place("Norfolk County", { place_type: { string: "County" } }), "Virginia")).toBe("vas_norfolk");
  });

  describe("or its state", () => {
    const pickFrom = (p: Record<string, unknown>, ...above: string[]) => suggestAreas(STATES, placeClues(p, above.map((a) => place(a)))).pick?.id;

    it("goes by the place's type", () => {
      expect(pickFrom(place("Washington", { place_type: "State" }), "United States")).toBe("wa");
      expect(pickFrom(place("Washington", { place_type: "State" }), "Oregon Territory")).toBe("wa");
      expect(pickFrom(place("Washington County", { place_type: "County" }), "Pennsylvania")).toBe("pas_washington");
      expect(pickFrom(place("New York", { place_type: "City" }), "New York", "USA")).toBe("nys_newyork");
      expect(pickFrom(place("New York", { place_type: "City", lat: "40.7", long: "-74" }))).toBe("nys_newyork");
      expect(pickFrom(place("Dakota", { place_type: "Territory" }))).toBe("dk_terr");
    });

    it("with no type, goes by the places it's in and its coordinates", () => {
      expect(pickFrom(place("Washington"), "Pennsylvania", "USA")).toBe("pas_washington");
      expect(pickFrom(place("Washington, USA"))).toBe("wa");
      expect(pickFrom(place("State of Georgia", { lat: "33", long: "-83.5" }))).toBe("ga");
    });

    it("isn't fooled by the country Georgia", () => {
      expect(pickFrom(place("Georgia", { place_type: "Country" }))).toBeUndefined();
      expect(pickFrom(place("Georgia", { lat: "42", long: "43.5" }))).toBeUndefined();
      expect(pickFrom(place("Georgia"))).toBeUndefined();
    });

    it("is found before its counties by its name, a former one or its code", () => {
      const ids = (text: string) => searchAreas(STATES, text, placeClues(place("x"), [])).map((a) => a.id);
      expect(ids("washington")[0]).toBe("wa");
      expect(ids("Washington State")[0]).toBe("wa");
      expect(ids("ny")).toEqual(["ny", "nys_newyork"]);
      expect(ids("dakota terr")).toEqual(["dk_terr"]);
    });
  });

  it("searches by the start of words, former names and state codes", () => {
    const clues = placeClues(place("x"), []);
    const ids = (text: string) => searchAreas(COUNTIES, text, clues).map((c) => c.id);
    expect(ids("bart geo")).toEqual(["gas_bartow"]);
    expect(ids("Cass County, GA")).toEqual(["gas_bartow"]);
    expect(ids("cass")[3]).toBe("gas_bartow");
    expect(ids("  ")).toEqual([]);
  });
});

describe("addOutline", () => {
  let place: Record<string, unknown>;
  beforeEach(() => {
    vi.mocked(createOverlay).mockReset().mockResolvedValue("overlay1");
    place = { lat: "", long: "", media_list: [] };
    vi.mocked(fetchPlainObject).mockReset().mockImplementation(async () => ({ ...place }));
    vi.mocked(updateObject).mockReset().mockImplementation(async (_t, _v, _h, obj) => { place = obj; return []; });
    vi.mocked(deleteMedia).mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { name: "Bartow, Georgia", timespan: { begin: "1832" } }, geometry: { type: "MultiPolygon", coordinates: [] } }],
    }))));
  });

  it("makes an overlay that keeps the dates, and puts it on the place", async () => {
    const added = await addOutline("p1", BARTOW);
    expect(added.overlay).toBe("overlay1");
    const [, features, , desc, source] = vi.mocked(createOverlay).mock.calls[0];
    expect(features[0].properties).toMatchObject({ name: "Bartow, Georgia", timespan: { begin: "1832" }, color: expect.stringMatching(/^#/) });
    expect(desc).toBe("Bartow, Georgia");
    expect(source).toMatch(/\/counties\/gas_bartow\.geojson$/);
    expect(vi.mocked(updateObject).mock.calls[0][2]).toBe("p1");
    expect(place).toMatchObject({ media_list: [{ _class: "MediaRef", ref: "overlay1" }] });
  });

  it("gets a state from its own folder", async () => {
    await addOutline("p1", STATES[0]);
    const [, , , desc, source] = vi.mocked(createOverlay).mock.calls[0];
    expect(desc).toBe("Georgia");
    expect(source).toMatch(/\/states\/ga\.geojson$/);
  });

  it("deletes the overlay again when it can't be put on the place", async () => {
    vi.mocked(updateObject).mockRejectedValue(new Error("no"));
    await expect(addOutline("p1", BARTOW)).rejects.toThrow("no");
    expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
  });
});
