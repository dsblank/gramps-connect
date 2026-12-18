import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchPlainObject = vi.fn();
vi.mock("../objectsApi", () => ({ fetchPlainObject: (...args: unknown[]) => fetchPlainObject(...args) }));

import { boxIn, resolveBox, viewFor } from "../mediaBoxes";

describe("a picture's box", () => {
  beforeEach(() => fetchPlainObject.mockReset());

  it("finds the list view for every kind of record that can hold a box", () => {
    // The first form matched on `table`, which most views leave unset, so a
    // box on a person, place or citation was never found.
    for (const cls of ["Person", "Family", "Event", "Place", "Repository", "Source", "Citation", "Media", "Note"]) {
      expect(viewFor(cls)?.key, cls).toBe(cls.toLowerCase());
    }
    expect(viewFor("Nothing")).toBeUndefined();
  });

  it("reads the box the owner has on that photo", async () => {
    fetchPlainObject.mockResolvedValue({ media_list: [{ ref: "other", rect: [1, 1, 5, 5] }, { ref: "photo", rect: [17, 8, 73, 54] }] });
    expect(await resolveBox("tok", "photo", { objectClass: "Place", handle: "owner-place" })).toEqual([17, 8, 73, 54]);
    expect(fetchPlainObject.mock.calls[0][1].key).toBe("place");
    expect(fetchPlainObject.mock.calls[0][2]).toBe("owner-place");
  });

  it("falls back to the whole picture when the owner is gone or has no box", async () => {
    fetchPlainObject.mockRejectedValue(new Error("404"));
    expect(await resolveBox("tok", "photo", { objectClass: "Citation", handle: "gone" })).toBeNull();
    fetchPlainObject.mockResolvedValue({ media_list: [{ ref: "photo", rect: [] }] });
    expect(await resolveBox("tok", "photo", { objectClass: "Person", handle: "nobox" })).toBeNull();
  });

  it("ignores a box that isn't inside the photo", () => {
    expect(boxIn([{ ref: "p", rect: [10, 10, 5, 50] }], "p")).toBeNull();
    expect(boxIn([{ ref: "p", rect: [0, 0, 120, 50] }], "p")).toBeNull();
    expect(boxIn([{ ref: "p", rect: [0, 0, 50, 50] }], "p")).toEqual([0, 0, 50, 50]);
  });
});
