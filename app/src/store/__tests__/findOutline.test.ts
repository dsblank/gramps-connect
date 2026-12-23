import { expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn() }));

import { outlineConflict, outlineFits, sortByFit, type WikidataOutline } from "../findOutline";
import { nearArea, placeClues, type Area } from "../usOutlines";

const rec = (value: string, place_type = "") => ({ name: { value }, place_type });
const item = (label: string, english: string, coords: [number, number] | null = null): { item: WikidataOutline } =>
  ({ item: { qid: label, label, description: english, shape: "s", placeType: null, coords, english, ended: false } });
const county = (name: string, state: string, more: Partial<Area> = {}): { area: Area } =>
  ({ area: { id: name, name, state, begin: "1822", versions: 1, bbox: [0, 0, 1, 1], ...more } });

const township = placeClues(rec("Decatur Township", "Township"), [rec("Marion", "County"), rec("Indiana", "State"), rec("USA", "Country")]);

it("tells a county of the same name from the one a township is in", () => {
  expect(outlineConflict(county("Decatur", "Indiana"), township)).toBe("Marion");
  expect(outlineConflict(county("Marion", "Indiana"), township)).toBeNull();
  expect(outlineConflict(county("Marion", "Ohio"), township)).toBe("Indiana");
  expect(outlineConflict(item("Decatur Township", "township in Marion County, Indiana, United States"), township)).toBeNull();
  expect(outlineConflict(item("Decatur Township", "township in Clearfield County, Pennsylvania"), township)).toBe("Indiana");
  expect(outlineConflict(item("Decatur County", "county in Indiana, United States"), township)).toBe("Marion");
});

it("doesn't guess when it can't tell", () => {
  // A county that is in the tree under the one it was split from.
  const bartow = placeClues(rec("Bartow County", "County"), [rec("Cherokee County", "County"), rec("Georgia", "State")]);
  expect(outlineConflict(county("Bartow", "Georgia"), bartow)).toBeNull();
  // One that changed states, a state it's in, and another country's county.
  const wheeling = placeClues(rec("Wheeling", "City"), [rec("Virginia", "State")]);
  expect(outlineConflict(county("Ohio", "West Virginia", { otherStates: ["Virginia"] }), wheeling)).toBeNull();
  expect(outlineConflict({ area: { ...county("Dakota Territory", "").area, state: undefined } }, township)).toBeNull();
  const szeged = placeClues(rec("Szeged", "City"), [rec("Csongrád megye", "County"), rec("Hungary", "Country")]);
  expect(outlineConflict(item("Szeged", "city in Csongrád-Csanád County, Hungary"), szeged)).toBeNull();
});

it("doesn't take West Virginia for Virginia", () => {
  const richmond = placeClues(rec("Marion County", "County"), [rec("Virginia", "State")]);
  expect(outlineConflict(item("Marion County", "county in West Virginia, United States"), richmond)).toBe("Virginia");
});

it("puts what fits first and what's elsewhere last", () => {
  const indiana = item("Marion County", "county in Indiana, United States");
  const oregon = item("Marion County", "county in Oregon, United States");
  const vague = item("Marion", "place");
  expect(sortByFit([oregon, vague, indiana], township)).toEqual([indiana, vague, oregon]);
  const bavaria = placeClues(rec("Bavaria"), [rec("Germany")]);
  expect(outlineFits(item("Bavaria", "federated state in the south of Germany"), bavaria)).toBe(true);
});

it("finds coordinates in a box across the 180th meridian", () => {
  const alaska = { bbox: [172, 51, 230, 72] as Area["bbox"] };
  expect(nearArea(alaska, [64, -150])).toBe(true);
  expect(nearArea(alaska, [64, -100])).toBe(false);
});
