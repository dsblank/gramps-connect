import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok"), getTreeId: () => null }));
vi.mock("../objectsApi", () => ({ fetchPlainObject: vi.fn() }));

import { fetchPlainObject } from "../objectsApi";
import { pickedLocation, viewAt, viewWithoutCoords } from "../pickLocation";

const TOWN = { value: 14, string: "" };

describe("pickedLocation", () => {
  it("stores decimal degrees", () => {
    expect(pickedLocation(39.83091234, -77.2311)).toEqual({ lat: "39.830912", long: "-77.231100" });
  });

  it("wraps a map panned past the date line", () => {
    expect(pickedLocation(0, 190).long).toBe("-170.000000");
    expect(pickedLocation(0, -530).long).toBe("-170.000000");
    expect(pickedLocation(0, 180).long).toBe("180.000000");
  });
});

describe("where the map opens", () => {
  beforeEach(() => {
    vi.mocked(fetchPlainObject).mockReset();
  });

  it("keeps the Map view's closer zoom only when it was left right there", () => {
    const own = viewAt([39.83, -77.23], TOWN, null).zoom;
    expect(viewAt([39.83, -77.23], TOWN, { lat: 39.831, lng: -77.231, zoom: 17 }).zoom).toBe(17);
    expect(viewAt([39.83, -77.23], TOWN, { lat: 39.831, lng: -77.231, zoom: 2 }).zoom).toBe(own);
    expect(viewAt([39.83, -77.23], TOWN, { lat: 51, lng: 0, zoom: 17 }).zoom).toBe(own);
  });

  it("uses the nearest enclosing place with coordinates, past ones without or gone, and survives a loop", async () => {
    const places: Record<string, object> = {
      street: { lat: "", long: "", placeref_list: [{ ref: "gone" }, { ref: "street" }, { ref: "town" }] },
      town: { lat: "39.83", long: "-77.23", place_type: TOWN },
    };
    vi.mocked(fetchPlainObject).mockImplementation(async (_t, _v, handle) => {
      if (!places[handle]) throw new Error("404");
      return places[handle] as Record<string, unknown>;
    });
    expect((await viewWithoutCoords(["street"], { lat: 1, lng: 2, zoom: 3 })).center).toEqual([39.83, -77.23]);
  });

  it("falls back to the Map view's last spot, then the world", async () => {
    expect(await viewWithoutCoords([], { lat: 1, lng: 2, zoom: 3 })).toEqual({ center: [1, 2], zoom: 3 });
    expect((await viewWithoutCoords([], null)).zoom).toBeLessThan(3);
  });
});
