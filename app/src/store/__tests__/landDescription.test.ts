import type { Polygon } from "geojson";
import { describe, expect, it } from "vitest";
import {
  acresOf, divideSection, isInside, joinShapes, meridianKey, middleOf, partBox, quarterQuarters, readDescription, readPart,
} from "../landDescription";

const T5N_R5E = { township: "5", townshipDir: "N", range: "5", rangeDir: "E", more: false };

describe("reading a land description", () => {
  it.each([
    ["the NW¼ of the SW¼ of Section 14, Township 5 North, Range 5 East of the 3rd Principal Meridian",
      { ...T5N_R5E, section: "14", part: "NW¼ SW¼", meridian: "3" }],
    ["the West half of the North East quarter of Section numbered Twenty-three in Township Five South of Range Five West of the Third Principal Meridian",
      { township: "5", townshipDir: "S", range: "5", rangeDir: "W", section: "23", part: "W½ NE¼", meridian: "3", more: false }],
    ["S.E. 1/4 of the N.W. 1/4 of Section 4, Township 71 North, Range 8 West of the Fifth Principal Meridian, Iowa",
      { township: "71", townshipDir: "N", range: "8", rangeDir: "W", section: "4", part: "SE¼ NW¼", meridian: "5", state: "IA", more: false }],
    ["NWSW Sec 14 T5N R5E", { ...T5N_R5E, section: "14", part: "NW¼ SW¼" }],
    ["S2 NW4 Sec. 14, T5N, R5E", { ...T5N_R5E, section: "14", part: "S½ NW¼" }],
    ["SW1/4 NW1/4 S14, T5NR5E", { ...T5N_R5E, section: "14", part: "SW¼ NW¼" }],
    ["T5N, R5E, Section 14: E2 NW4 SW4", { ...T5N_R5E, section: "14", part: "E½ NW¼ SW¼" }],
    ["Government Lot 2, Section 7, T. 5 N., R. 5 E.", { ...T5N_R5E, section: "7", part: "Lot 2" }],
    ["Section 14, T5N R5E", { ...T5N_R5E, section: "14" }],
    ["Section 3, T12½N R4W, Willamette Meridian",
      { township: "12½", townshipDir: "N", range: "4", rangeDir: "W", section: "3", meridian: "Willamette", more: false }],
    ["my grandfather's farm", { more: false }],
    ["", { more: false }],
  ])("%s", (text, expected) => {
    expect(readDescription(text)).toEqual(expected);
  });

  it.each([
    ["W½ of Sec. 14 and the NE¼ of Sec. 15, T5N R5E", "14", "W½"],
    ["Lots 1 and 2 of Section 6, T5N R5E", "6", "Lot 1"],
    ["Sections 14 and 15, T5N R5E", "14", undefined],
    ["the NW¼ and the W½ NE¼ of Section 14, T5N R5E", "14", "NW¼"],
  ])("reads the first of several and says so: %s", (text, section, part) => {
    const read = readDescription(text);
    expect(read).toMatchObject({ ...T5N_R5E, section, more: true });
    expect(read.part).toBe(part);
  });
});

it("reads a part of a section", () => {
  expect(readPart("NW1/4 of the SW1/4")).toEqual({ steps: ["NW", "SW"] });
  expect(readPart("n2 se4")).toEqual({ steps: ["N", "SE"] });
  expect(readPart("nwsw")).toEqual({ steps: ["NW", "SW"] });
  expect(readPart("lot 3")).toEqual({ lot: 3 });
  expect(readPart("  ")).toEqual({ steps: [] });
  for (const bad of ["banana", "N", "NW3", "Lot"]) expect(readPart(bad), bad).toBeNull();
});

it("knows one meridian by its several names", () => {
  expect(new Set(["3", "3rd Meridian", "Third Principal Meridian"].map(meridianKey)).size).toBe(1);
  expect(meridianKey("Extended Fourth Meridian")).toBe(meridianKey("4th"));
  expect(meridianKey("Mt Diablo Meridian")).toBe(meridianKey("Mount Diablo"));
  expect(meridianKey("Willamette")).not.toBe(meridianKey("Boise Meridian"));
});

describe("dividing a section", () => {
  // A mile square near 40° north.
  const mile = 1609.344 / 111_195;
  const wide = mile / Math.cos((40 * Math.PI) / 180);
  const section: Polygon = { type: "Polygon", coordinates: [[[-89, 40], [-89 + wide, 40], [-89 + wide, 40 + mile], [-89, 40 + mile], [-89, 40]]] };

  it("takes the last quarter first", () => {
    expect(partBox(["NW", "SW"])).toEqual([0, 0.25, 0.25, 0.5]);
    expect(partBox(["N", "SE"])).toEqual([0.5, 0.25, 1, 0.5]);
    expect(partBox([])).toEqual([0, 0, 1, 1]);
  });

  it("lists the quarter-quarters in a part", () => {
    expect(quarterQuarters(["NW", "SW"])).toEqual(["NWSW"]);
    expect(quarterQuarters(["SE"])!.sort()).toEqual(["NESE", "NWSE", "SESE", "SWSE"]);
    expect(quarterQuarters(["N"])).toHaveLength(8);
    expect(quarterQuarters(["E", "NW", "SW"])).toBeNull();
  });

  it("gives each part its share of the 640 acres, in the right place", () => {
    expect(acresOf(section)).toBeCloseTo(640, 0);
    const part = divideSection(section, ["NW", "SW"]);
    expect(acresOf(part)).toBeCloseTo(40, 0);
    const [x, y] = middleOf(part);
    expect((x + 89) / wide).toBeCloseTo(0.125, 5);
    expect((y - 40) / mile).toBeCloseTo(0.375, 5);
    expect(isInside(part, [x, y])).toBe(true);
    expect(isInside(part, middleOf(section))).toBe(false);
  });
});

describe("joining shapes", () => {
  const square = (x: number, y: number, size = 1): Polygon =>
    ({ type: "Polygon", coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] });
  const reversed = (p: Polygon): Polygon => ({ ...p, coordinates: p.coordinates.map((r) => [...r].reverse()) });

  it("drops the lines between neighbours, whichever way they're drawn", () => {
    const joined = joinShapes([square(0, 0), reversed(square(1, 0)), square(0, 1), square(1, 1)]);
    expect(joined.type).toBe("Polygon");
    expect((joined as Polygon).coordinates).toHaveLength(1);
    expect(acresOf(joined)).toBeCloseTo(acresOf(square(0, 0, 2)), -3);
    expect((joined as Polygon).coordinates[0]).not.toContainEqual([1, 1]);
  });

  it("keeps pieces that are apart, or don't quite meet, as they are", () => {
    expect(joinShapes([square(0, 0), square(5, 5)]).coordinates).toHaveLength(2);
    expect(joinShapes([square(0, 0), square(1, 1)]).coordinates).toHaveLength(2);
    expect(joinShapes([square(0, 0), square(1.001, 0)]).coordinates).toHaveLength(2);
    expect(joinShapes([square(0, 0)])).toEqual(square(0, 0));
  });
});
