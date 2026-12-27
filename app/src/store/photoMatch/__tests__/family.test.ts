import { describe, expect, it } from "vitest";
import { closestFamily, coupleSince, joinedFamily, togetherIn, type FamilyLink } from "../family";

const year = (y: number) => ({ min: y, max: y + 1 });
// Anna and Tom are brother and sister. Anna married Karl in 1920 (their
// child is Eva), whose brother is Max. Tom married Ida in 1930; her child
// from before is Leo. Eva's parents both descend to her.
const families: FamilyLink[] = [
  { father: "opa", mother: "oma", children: ["anna", "tom"], since: year(1885) },
  { father: "karl", mother: "anna", children: ["eva"], since: year(1920) },
  { father: null, mother: "karls-mother", children: ["karl", "max"], since: null },
  { father: "tom", mother: "ida", children: [], since: year(1930) },
  { father: "x", mother: "ida", children: ["leo"], since: year(1922) },
];

describe("joinedFamily", () => {
  const from = joinedFamily(families, "anna");
  it("has no date for blood relatives", () => {
    expect(["opa", "oma", "tom", "eva"].map((h) => from.get(h))).toEqual([null, null, null, null]);
  });
  it("dates those by marriage, a child in common or not", () => {
    expect(from.get("karl")).toEqual(year(1920));
    expect(from.get("max")).toEqual(year(1920));
    expect(from.get("ida")).toEqual(year(1930));
    expect(from.get("leo")).toEqual(year(1930));
  });
  it("counts the last of several marriages", () => {
    expect(joinedFamily(families, "max").get("ida")).toEqual(year(1930));
    expect(joinedFamily(families, "eva").get("max")).toBeNull();
  });
});

describe("coupleSince", () => {
  it("goes by the wedding, an earlier child, a child alone, then their ages", () => {
    expect(coupleSince(year(1920), [year(1922)], [])).toEqual(year(1920));
    expect(coupleSince(year(1920), [year(1915)], [])).toEqual(year(1915));
    expect(coupleSince(null, [year(1922), null, year(1918)], [])).toEqual({ min: 1913, max: 1919 });
    expect(coupleSince(null, [], [year(1890), year(1895)])).toEqual({ min: 1911, max: 1935 });
    expect(coupleSince(null, [], [null, null])).toBeNull();
  });
});

it("togetherIn allows for courting, and for not knowing", () => {
  expect([1915, 1918, 1920].map((y) => togetherIn(year(1920), y))).toEqual([0, 1, 1]);
  expect(togetherIn(null, 1700)).toBe(1);
});

it("closestFamily is parents, children, partners, brothers and sisters", () => {
  expect([...closestFamily(families, "anna")].sort()).toEqual(["eva", "karl", "oma", "opa", "tom"]);
});
