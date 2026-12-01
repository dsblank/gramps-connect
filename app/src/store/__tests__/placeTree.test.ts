import { describe, expect, it } from "vitest";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { buildPlaceTree, linkDates, pathTo, type PlaceLink, type PlaceNode } from "../placeTree";

let next = 0;
function place(handle: string, parents: (string | PlaceLink)[] = [], label = handle): PlaceNode {
  return {
    index: next++,
    handle,
    label,
    type: null,
    coords: null,
    parents: parents.map((p) => (typeof p === "string" ? { ref: p } : p)),
  };
}
const date = (year: number) => ({ year } as unknown as GrampsDate);

describe("buildPlaceTree", () => {
  it("nests places and puts those with places inside them first", () => {
    const tree = buildPlaceTree([
      place("usa"),
      place("il", ["usa"], "Illinois"),
      place("springfield", ["sangamon"], "Springfield"),
      place("sangamon", ["il"], "Sangamon"),
      place("chicago", ["il"], "Chicago"),
      place("alone"),
    ], true);
    expect(tree.top).toEqual(["usa", "alone"]);
    expect(tree.children.get("il")).toEqual(["sangamon", "chicago"]);
    expect(tree.children.get("sangamon")).toEqual(["springfield"]);
    expect(tree.loops.size).toBe(0);
  });

  it("lists a place under each of its enclosing places, once per place", () => {
    const town = place("town", [{ ref: "a", date: date(1800) }, "b", { ref: "a", date: date(1900) }]);
    const tree = buildPlaceTree([place("a"), place("b"), town], true);
    expect(tree.children.get("a")).toEqual(["town"]);
    expect(tree.children.get("b")).toEqual(["town"]);
    expect(linkDates(town, "a")).toHaveLength(2);
    expect(linkDates(town, "b")).toHaveLength(0);
  });

  it("ignores a link to a place that isn't there once everything has loaded", () => {
    const tree = buildPlaceTree([place("orphan", ["deleted"])], true);
    expect(tree.top).toEqual(["orphan"]);
  });

  it("keeps a place off the top level while its enclosing place may still load", () => {
    const tree = buildPlaceTree([place("orphan", ["not-yet"]), place("root")], false);
    expect(tree.top).toEqual(["root"]);
  });

  it("puts one place of a loop at the top level, not a place below it", () => {
    // a inside b, b inside a; c below the loop.
    const tree = buildPlaceTree([place("c", ["a"]), place("a", ["b"]), place("b", ["a"])], true);
    expect(tree.top).toHaveLength(1);
    const [entry] = tree.top;
    expect(["a", "b"]).toContain(entry);
    expect(tree.loops.has(entry)).toBe(true);
  });

  it("finds every place of two separate loops", () => {
    const tree = buildPlaceTree([place("a", ["b"]), place("b", ["a"]), place("x", ["x2"]), place("x2", ["x"])], true);
    expect(tree.loops.size).toBe(2);
  });
});

describe("pathTo", () => {
  it("follows first enclosing places up to the top level", () => {
    const tree = buildPlaceTree([place("usa"), place("il", ["usa"]), place("town", ["il", "usa"])], true);
    expect(pathTo(tree, "town")).toEqual(["usa", "il", "town"]);
    expect(pathTo(tree, "usa")).toEqual(["usa"]);
  });

  it("stops at a loop's entry", () => {
    const tree = buildPlaceTree([place("a", ["b"]), place("b", ["a"]), place("c", ["a"])], true);
    const path = pathTo(tree, "c");
    expect(tree.top).toContain(path[0]);
    expect(path[path.length - 1]).toBe("c");
  });
});
