import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../jobsApi", () => ({ deleteMedia: vi.fn() }));
vi.mock("../kmlMedia", () => ({ fetchOverlaySource: vi.fn() }));
vi.mock("../mapOverlays", () => ({ createOverlay: vi.fn() }));
vi.mock("../refListApi", () => ({ attachRefListEntry: vi.fn() }));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../views", () => ({ PLACE_VIEW: { key: "place" } }));

import { deleteMedia } from "../jobsApi";
import { createOverlay } from "../mapOverlays";
import { attachRefListEntry } from "../refListApi";
import { addCountyOutline, countyClues, countyKey, searchCounties, suggestCounties, type County } from "../countyOutlines";

const county = (id: string, name: string, state: string, extra: Partial<County> = {}): County => ({
  id, name, state, begin: "1800-01-01", versions: 1, bbox: [0, 0, 1, 1], ...extra,
});
const BARTOW = county("gas_bartow", "Bartow", "Georgia", { otherNames: ["Cass"], bbox: [-85, 34, -84.6, 34.6] });
const COUNTIES = [
  county("mos_cass", "Cass", "Missouri"), BARTOW, county("mis_cass", "Cass", "Michigan", { bbox: [-86.3, 41.7, -85.7, 42.1] }),
  county("vas_norfolk", "Norfolk (extinct)", "Virginia", { end: "1963-01-01" }), county("vas_norfolkic", "Norfolk (city)", "Virginia"),
  county("mas_norfolk", "Norfolk", "Massachusetts"), county("wvs_ohio", "Ohio", "West Virginia", { otherStates: ["Virginia"] }),
  county("nds_cass", "Cass", "North Dakota", { otherStates: ["Dakota Territory"] }),
];
const place = (name: string, extra: Record<string, unknown> = {}) => ({ handle: "p", name: { value: name }, ...extra });
const pick = (p: Record<string, unknown>, ...above: string[]) =>
  suggestCounties(COUNTIES, countyClues(p, above.map((a) => place(a)))).pick?.id;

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
    const { found, pick: none } = suggestCounties(COUNTIES, countyClues(place("Norfolk"), [place("England")]));
    expect(found).toHaveLength(3);
    expect(none).toBeNull();
    expect(suggestCounties(COUNTIES, countyClues(place(""), []))).toEqual({ found: [], pick: null });
  });

  it("takes a city for a city and a county for a county", () => {
    expect(pick(place("Norfolk", { place_type: "City" }), "Virginia")).toBe("vas_norfolkic");
    expect(pick(place("Norfolk County", { place_type: { string: "County" } }), "Virginia")).toBe("vas_norfolk");
  });

  it("searches by the start of words, former names and state codes", () => {
    const clues = countyClues(place("x"), []);
    const ids = (text: string) => searchCounties(COUNTIES, text, clues).map((c) => c.id);
    expect(ids("bart geo")).toEqual(["gas_bartow"]);
    expect(ids("Cass County, GA")).toEqual(["gas_bartow"]);
    expect(ids("cass")[3]).toBe("gas_bartow");
    expect(ids("  ")).toEqual([]);
  });
});

describe("addCountyOutline", () => {
  beforeEach(() => {
    vi.mocked(createOverlay).mockReset().mockResolvedValue("overlay1");
    vi.mocked(attachRefListEntry).mockReset().mockResolvedValue(undefined);
    vi.mocked(deleteMedia).mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { name: "Bartow, Georgia", timespan: { begin: "1832" } }, geometry: { type: "MultiPolygon", coordinates: [] } }],
    }))));
  });

  it("makes an overlay that keeps the dates, and puts it on the place", async () => {
    expect(await addCountyOutline("p1", BARTOW)).toBe("overlay1");
    const [, features, , desc, source] = vi.mocked(createOverlay).mock.calls[0];
    expect(features[0].properties).toMatchObject({ name: "Bartow, Georgia", timespan: { begin: "1832" }, color: expect.stringMatching(/^#/) });
    expect(desc).toBe("Bartow, Georgia");
    expect(source).toMatch(/\/counties\/gas_bartow\.geojson$/);
    expect(vi.mocked(attachRefListEntry).mock.calls[0].slice(2)).toEqual(["p1", "media_list", { _class: "MediaRef", ref: "overlay1" }]);
  });

  it("deletes the overlay again when it can't be put on the place", async () => {
    vi.mocked(attachRefListEntry).mockRejectedValue(new Error("no"));
    await expect(addCountyOutline("p1", BARTOW)).rejects.toThrow("no");
    expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
  });
});
