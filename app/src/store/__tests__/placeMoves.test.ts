import { describe, expect, it } from "vitest";
import { isInside, movedRefs, placesBelow, titleBelowMove } from "../placeMoves";
import type { RawPlaceRef } from "../placeHierarchy";

const until1850 = { _class: "Date", dateval: [0, 0, 1850, false], modifier: 1 } as unknown as RawPlaceRef["date"];
const ref = (to: string, date?: RawPlaceRef["date"]): RawPlaceRef => ({ _class: "PlaceRef", ref: to, ...(date ? { date } : {}) });

describe("movedRefs: move", () => {
  it("points the link to where it was at the target, keeping its date and the others", () => {
    expect(movedRefs([ref("A", until1850), ref("B")], "A", "C", "move")).toEqual([ref("C", until1850), ref("B")]);
  });

  it("removes the link when moved to the top level", () => {
    expect(movedRefs([ref("A"), ref("B")], "A", null, "move")).toEqual([ref("B")]);
  });

  it("adds the target when moved from the top level", () => {
    expect(movedRefs([], null, "C", "move")).toEqual([ref("C")]);
  });

  it("just leaves the old place when it's already in the target", () => {
    expect(movedRefs([ref("A"), ref("C")], "A", "C", "move")).toEqual([ref("C")]);
  });

  it("keeps dated links to the old place as dated links to the new one, dropping an undated duplicate", () => {
    expect(movedRefs([ref("A", until1850), ref("A"), ref("A", until1850)], "A", "C", "move"))
      .toEqual([ref("C", until1850), ref("C", until1850)]);
  });

  it("changes nothing when it's no longer in the old place, or stays put", () => {
    expect(movedRefs([ref("B")], "A", "C", "move")).toBeNull();
    expect(movedRefs([ref("A")], "A", "A", "move")).toBeNull();
    expect(movedRefs([], null, null, "move")).toBeNull();
  });
});

describe("movedRefs: also inside", () => {
  it("adds the target and keeps everything else", () => {
    expect(movedRefs([ref("A", until1850)], "A", "C", "also")).toEqual([ref("A", until1850), ref("C")]);
  });

  it("changes nothing when it's already there, or for the top level", () => {
    expect(movedRefs([ref("C")], "A", "C", "also")).toBeNull();
    expect(movedRefs([ref("A")], "A", null, "also")).toBeNull();
  });
});

describe("isInside", () => {
  const children = new Map([["USA", ["IN"]], ["IN", ["Clinton"]], ["Clinton", ["Frankfort"]]]);

  it("finds the place itself and anything below it", () => {
    expect(isInside(children, "IN", "IN")).toBe(true);
    expect(isInside(children, "IN", "Frankfort")).toBe(true);
  });

  it("allows places above or elsewhere", () => {
    expect(isInside(children, "IN", "USA")).toBe(false);
    expect(isInside(children, "Clinton", "Ohio")).toBe(false);
  });

  it("stops on a stored loop", () => {
    const loop = new Map([["A", ["B"]], ["B", ["A"]]]);
    expect(isInside(loop, "A", "C")).toBe(false);
  });
});

describe("placesBelow", () => {
  const children = new Map([["USA", ["IN", "OH"]], ["IN", ["Clinton"]], ["Clinton", ["Frankfort"]]]);

  it("lists every place below, not the places themselves", () => {
    expect([...placesBelow(children, ["IN"])].sort()).toEqual(["Clinton", "Frankfort"]);
  });

  it("takes a lookup as well as a map", () => {
    expect(placesBelow((h) => children.get(h) ?? [], ["Clinton"])).toEqual(new Set(["Frankfort"]));
  });
});

describe("titleBelowMove", () => {
  const before = "Frankfort, Clinton, Indiana, USA";
  const after = "Frankfort, Clinton, Ohio, USA";

  it("rebuilds a title that was the one built from the hierarchy", () => {
    expect(titleBelowMove(before, "Frankfort", before, after)).toBe(after);
  });

  it("leaves a title typed by hand, a blank one, or just the name", () => {
    expect(titleBelowMove("Frankfort (the old town)", "Frankfort", before, after)).toBeNull();
    expect(titleBelowMove("", "Frankfort", before, after)).toBeNull();
    expect(titleBelowMove("Frankfort", "Frankfort", "Frankfort", "Frankfort")).toBeNull();
  });

  it("leaves it when nothing changes or a title can't be built yet", () => {
    expect(titleBelowMove(before, "Frankfort", before, before)).toBeNull();
    expect(titleBelowMove(before, "Frankfort", before, null)).toBeNull();
  });
});
