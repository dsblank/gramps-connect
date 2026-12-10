import { describe, expect, it } from "vitest";
import { Modifier, parseDate, type GrampsDate } from "@gramps-connect/gramps-date";
import { dayBefore, datedMovedRefs, isMoveDate, startingDate } from "../placeDatedMoves";
import type { RawPlaceRef } from "../placeHierarchy";

const ref = (to: string, date?: string): RawPlaceRef => ({ _class: "PlaceRef", ref: to, ...(date ? { date: parseDate(date) } : {}) });
const COUNTY = 10, PARISH = 15, PROVINCE = 9;
const TYPES: Record<string, number> = { holland: PROVINCE, north: PROVINCE, oldCounty: COUNTY, newCounty: COUNTY, parish: PARISH };
const typeOf = (h: string) => TYPES[h] ?? null;
/** A link's target and date, as text: "north from 1840". */
const show = (refs: RawPlaceRef[] | null) => refs?.map((r) => {
  const d = r.date as GrampsDate | undefined;
  if (!d || d.dateval.slice(0, 3).every((v) => !v)) return r.ref;
  const part = (p: unknown[]) => [p[2], p[1], p[0]].filter((v) => v).join("-");
  const mod = { [Modifier.FROM]: "from ", [Modifier.TO]: "to ", [Modifier.SPAN]: "from " }[d.modifier as number] ?? "";
  return `${r.ref} ${mod}${part(d.dateval.slice(0, 3))}${d.modifier === Modifier.SPAN ? ` to ${part(d.dateval.slice(4, 7))}` : ""}`;
});
const at = (s: string) => parseDate(s);

describe("the date a move starts", () => {
  it("is one plain day, month or year after year 1", () => {
    expect(isMoveDate(at("1840"))).toBe(true);
    expect(isMoveDate(at("1 April 1840"))).toBe(true);
    expect(isMoveDate(at("about 1840"))).toBe(false);
    expect(isMoveDate(at("from 1840"))).toBe(false);
    expect(isMoveDate(at("1"))).toBe(false);
    expect(isMoveDate(null)).toBe(false);
  });

  it("has a day before at its own precision", () => {
    expect(dayBefore(at("1840"))).toEqual([0, 0, 1839, false]);
    expect(dayBefore(at("April 1840"))).toEqual([0, 3, 1840, false]);
    expect(dayBefore(at("January 1840"))).toEqual([0, 12, 1839, false]);
    expect(dayBefore(at("1 March 1840"))).toEqual([29, 2, 1840, false]);
    expect(startingDate(at("1 April 1840")).modifier).toBe(Modifier.FROM);
  });
});

describe("a dated move", () => {
  const D = at("1840");

  it("out of the place it's shown in ends that link and starts the new one", () => {
    const out = datedMovedRefs([ref("holland"), ref("parish")], typeOf, "holland", "north", D, "move");
    expect(show(out.refs)).toEqual(["holland to 1839", "parish", "north from 1840"]);
    expect(out.ended).toBe(1);
  });

  it("cuts from, to and from-to links at the day before", () => {
    const D2 = at("1 April 1840");
    expect(show(datedMovedRefs([ref("holland", "from 1600")], typeOf, "holland", "north", D2, "move").refs))
      .toEqual(["holland from 1600 to 1840-3-31", "north from 1840-4-1"]);
    expect(show(datedMovedRefs([ref("holland", "to 1900")], typeOf, "holland", "north", D2, "move").refs))
      .toEqual(["holland to 1840-3-31", "north from 1840-4-1"]);
    expect(show(datedMovedRefs([ref("holland", "from 1600 to 1900")], typeOf, "holland", "north", D2, "move").refs))
      .toEqual(["holland from 1600 to 1840-3-31", "north from 1840-4-1"]);
  });

  it("leaves links that aren't in effect then", () => {
    const out = datedMovedRefs([ref("holland", "from 1600 to 1700"), ref("holland", "from 1900")], typeOf, "holland", "north", D, "move");
    expect(show(out.refs)).toEqual(["holland from 1600 to 1700", "holland from 1900", "north from 1840"]);
    expect(out.ended).toBe(0);
  });

  it("leaves a place to check by hand when a date can't be cut", () => {
    for (const date of ["about 1700", "before 1900", "1840", "between 1800 and 1900", "from 1840", "est from 1600", "sometime"]) {
      const out = datedMovedRefs([ref("holland", date)], typeOf, "holland", "north", D, "move");
      expect([date, out]).toEqual([date, { refs: null, check: true, ended: 0 }]);
    }
  });

  it("never ends an organizing link", () => {
    const out = datedMovedRefs([ref("holland", "1-1-1")], typeOf, "holland", "north", D, "move");
    expect(show(out.refs)).toEqual(["holland 1-1-1", "north from 1840"]);
  });

  it("from a tag folder, ends links to places of the target's type only", () => {
    const out = datedMovedRefs([ref("oldCounty"), ref("parish"), ref("holland")], typeOf, null, "newCounty", D, "move");
    expect(show(out.refs)).toEqual(["oldCounty to 1839", "parish", "holland", "newCounty from 1840"]);
    const none = datedMovedRefs([ref("parish")], typeOf, null, "newCounty", D, "move");
    expect(show(none.refs)).toEqual(["parish", "newCounty from 1840"]);
    expect(none.ended).toBe(0);
  });

  it("with Ctrl, only adds the new link", () => {
    expect(show(datedMovedRefs([ref("holland")], typeOf, "holland", "north", D, "also").refs)).toEqual(["holland", "north from 1840"]);
  });

  it("to the top level, only ends the link", () => {
    expect(show(datedMovedRefs([ref("holland")], typeOf, "holland", null, D, "move").refs)).toEqual(["holland to 1839"]);
  });

  it("changes nothing when the place is already in the target then", () => {
    expect(datedMovedRefs([ref("north", "from 1800")], typeOf, null, "north", D, "move").refs).toBeNull();
  });
});
