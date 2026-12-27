import { describe, expect, it } from "vitest";
import type { EventRecord, MapPlace } from "../../../store/visualData";
import { buildJourney, inYears, journeyFeatures } from "../journey";

const place = (handle: string, long: number, lat: number) => ({ handle, title: handle, long, lat }) as MapPlace;
const HOME = place("home", -1, 52);
const PARIS = place("paris", 2, 49);
const GHENT = place("ghent", 4, 51);

/** [event, year, place] in the order the person's record lists them. */
function journey(events: [string, number | null, string | null][], years: [number, number] | null = null) {
  const data = {
    places: [HOME, PARIS, GHENT],
    placeOfEvent: new Map(events.flatMap(([e, , p]) => (p ? [[e, p] as [string, string]] : []))),
    eventsByHandle: new Map(events.map(([e, year]) => [e, { handle: e, year } as EventRecord])),
  };
  const { legs, leftOut } = buildJourney(events.map(([e]) => e), data, years);
  return { legs: legs.map((leg) => `${leg.from.handle}>${leg.to.handle}`), leftOut };
}

describe("buildJourney", () => {
  it("joins places in date order, whatever order the events are listed in", () => {
    expect(journey([["c", 1945.2, "ghent"], ["a", 1920, "home"], ["b", 1944.5, "paris"]]).legs)
      .toEqual(["home>paris", "paris>ghent"]);
  });

  it("makes no move of a second event at the same place, but does of a return", () => {
    expect(journey([["a", 1940, "home"], ["b", 1941, "home"], ["c", 1944, "paris"], ["d", 1946, "home"]]).legs)
      .toEqual(["home>paris", "paris>home"]);
  });

  it("keeps the record's own order for equal dates", () => {
    expect(journey([["a", 1944, "paris"], ["b", 1944, "ghent"]]).legs).toEqual(["paris>ghent"]);
  });

  it("counts events with no date, no place, or a place not on the map", () => {
    expect(journey([["a", 1940, "home"], ["b", null, "paris"], ["c", 1941, null], ["d", 1942, "nowhere"]]))
      .toEqual({ legs: [], leftOut: 3 });
  });

  it("goes by the events in the chosen years, not the places", () => {
    expect(journey(
      [["a", 1920, "paris"], ["b", 1939.7, "home"], ["c", 1945.9, "ghent"], ["d", 1950, null]], [1939, 1945],
    )).toEqual({ legs: ["home>ghent"], leftOut: 0 });
  });
});

it("a range of years includes all of its last year", () => {
  expect([1938.9, 1939, 1945.9, 1946].map((y) => inYears(y, [1939, 1945]))).toEqual([false, true, true, false]);
});

describe("journeyFeatures", () => {
  const parts = (from: MapPlace, to: MapPlace) => {
    const [line, arrow] = journeyFeatures([{ from, to }]).features;
    return {
      line: (line.geometry as GeoJSON.LineString).coordinates,
      middle: (arrow.geometry as GeoJSON.Point).coordinates,
      bearing: arrow.properties!.bearing as number,
    };
  };

  it("starts and ends at the places, with the arrow pointing along the way", () => {
    const { line, bearing } = parts(place("a", 0, 0), place("b", 10, 0));
    expect(line[0][0]).toBeCloseTo(0);
    expect(line[line.length - 1][0]).toBeCloseTo(10);
    expect(line[line.length - 1][1]).toBeCloseTo(0);
    expect(bearing).toBeCloseTo(90);
    expect(parts(place("a", 0, 0), place("b", 0, -10)).bearing).toBeCloseTo(180);
  });

  it("bows a trip and its return to opposite sides", () => {
    const a = place("a", 0, 0);
    const b = place("b", 10, 0);
    expect(parts(a, b).middle[1]).toBeGreaterThan(0.5);
    expect(parts(b, a).middle[1]).toBeLessThan(-0.5);
  });

  it("crosses the date line the short way", () => {
    const { line } = parts(place("a", 170, 0), place("b", -170, 0));
    expect(line[line.length - 1][0]).toBeCloseTo(190);
  });

  it("draws a repeated trip once", () => {
    const leg = { from: HOME, to: PARIS };
    expect(journeyFeatures([leg, leg]).features).toHaveLength(2);
  });
});
