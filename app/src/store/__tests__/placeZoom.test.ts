import { describe, expect, it } from "vitest";
import { DEFAULT_PLACE_ZOOM, placeZoom } from "../placeZoom";
import { PLACE_TYPE_VALUES } from "../placeDisplay";

describe("placeZoom", () => {
  it("zooms out for big places and in for small ones", () => {
    const country = placeZoom({ _class: "PlaceType", value: PLACE_TYPE_VALUES.Country, string: "" });
    const county = placeZoom({ value: PLACE_TYPE_VALUES.County });
    const town = placeZoom(PLACE_TYPE_VALUES.Town);
    const building = placeZoom(PLACE_TYPE_VALUES.Building);
    expect(country).toBeLessThan(county);
    expect(county).toBeLessThan(town);
    expect(town).toBeLessThan(building);
  });

  it("falls back for unknown, custom and missing types", () => {
    expect(placeZoom({ value: PLACE_TYPE_VALUES.Unknown })).toBe(DEFAULT_PLACE_ZOOM);
    expect(placeZoom({ value: PLACE_TYPE_VALUES.Custom, string: "Ward" })).toBe(DEFAULT_PLACE_ZOOM);
    expect(placeZoom(undefined)).toBe(DEFAULT_PLACE_ZOOM);
    expect(placeZoom(null)).toBe(DEFAULT_PLACE_ZOOM);
  });
});
