import { describe, expect, it } from "vitest";
import { MAX_PINS, planPinMap, type PinPlace } from "../pinMap";

const CITY = 5; // PlaceType value
const COUNTY = 3;
const at = (handle: string, coords: [number, number] | null, type: number | null = CITY): PinPlace => ({ handle, label: handle, coords, type });

describe("planPinMap", () => {
  it("pins the places with coordinates and counts the rest", () => {
    const plan = planPinMap([at("a", [40, -86]), at("b", null), at("c", [40.5, -86.2])]);
    expect(plan.pinned.map((p) => p.handle)).toEqual(["a", "c"]);
    expect(plan.missing).toBe(1);
    expect(plan.tooMany).toBe(false);
  });

  it("zooms in no further than the broadest place allows", () => {
    expect(planPinMap([at("a", [40, -86], CITY), at("b", [41, -86], COUNTY)]).maxZoom).toBe(8);
  });

  it("names a place far from all the others", () => {
    const indiana: PinPlace[] = [at("a", [40, -86]), at("b", [40.5, -86.5]), at("c", [39.8, -85.9]), at("d", [41, -87])];
    const flipped = at("wrong sign", [40.2, 86.3]); // east longitude: China
    expect(planPinMap([...indiana, flipped]).far.map((p) => p.handle)).toEqual(["wrong sign"]);
  });

  it("names nobody when the places are simply spread out", () => {
    const usa = [at("a", [40, -86]), at("b", [34, -118]), at("c", [47, -122]), at("d", [25, -80])];
    expect(planPinMap(usa).far).toEqual([]);
  });

  it("doesn't draw past the pin limit", () => {
    const many = Array.from({ length: MAX_PINS + 1 }, (_, i) => at(`p${i}`, [40 + i / 1000, -86]));
    expect(planPinMap(many).tooMany).toBe(true);
  });
});
