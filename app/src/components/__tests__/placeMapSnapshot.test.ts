import { describe, expect, it } from "vitest";
import { centredOn } from "../placeMapSnapshot";

describe("centredOn", () => {
  it("grows the overlay's box to be symmetrical about the place, so the pin stays in the middle", () => {
    // An overlay lying mostly east and north of the place.
    expect(centredOn([10, 50, 14, 52], 50.5, 11)).toEqual([8, 49, 14, 52]);
  });

  it("never gives a zero-size box", () => {
    const [w, s, e, n] = centredOn([5, 5, 5, 5], 5, 5);
    expect(e).toBeGreaterThan(w);
    expect(n).toBeGreaterThan(s);
  });

  it("stays on the map near the poles", () => {
    const [, s, , n] = centredOn([0, 80, 1, 89], 84, 0.5);
    expect(n).toBeLessThanOrEqual(85);
    expect(s).toBeGreaterThanOrEqual(-85);
  });
});
