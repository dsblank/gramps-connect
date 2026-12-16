import { describe, expect, it } from "vitest";
import { viewsLabel } from "../GrampletStorePanel";
import { OBJECT_TYPES } from "../objectEndpoints";

describe("viewsLabel", () => {
  it("names each view an entry is for", () => {
    expect(viewsLabel(["person"])).toBe("Person");
    expect(viewsLabel(["person", "family"])).toBe("Person, Family");
  });

  it("says All for every view, or none named", () => {
    expect(viewsLabel(undefined)).toBe("All");
    expect(viewsLabel([])).toBe("All");
    expect(viewsLabel([...OBJECT_TYPES])).toBe("All");
  });
});
