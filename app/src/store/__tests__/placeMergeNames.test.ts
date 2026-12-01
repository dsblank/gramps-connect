import { describe, expect, it } from "vitest";
import { nameMergeWouldAdd, namesLookAlike, withoutMergedName } from "../placeMergeNames";

const date = { _class: "Date", calendar: 0, modifier: 0, quality: 0, dateval: [0, 0, 0, false], text: "", sortval: 0, newyear: 0 };
const name = (value: string, lang = "") => ({ _class: "PlaceName", value, date, lang });

describe("nameMergeWouldAdd", () => {
  it("is the removed place's name when the kept place lacks it", () => {
    expect(nameMergeWouldAdd({ name: name("Kentucky"), alt_names: [] }, { name: name("Kentuky") })).toEqual(name("Kentuky"));
  });

  it("is null for the same name, even with fields in another order", () => {
    const reordered = { lang: "", date, value: "Kentucky", _class: "PlaceName" };
    expect(nameMergeWouldAdd({ name: name("Kentucky"), alt_names: [] }, { name: reordered })).toBeNull();
  });

  it("is null when it's already an alternate name, or blank", () => {
    expect(nameMergeWouldAdd({ name: name("Kentucky"), alt_names: [name("KY")] }, { name: name("KY") })).toBeNull();
    expect(nameMergeWouldAdd({ name: name("Kentucky"), alt_names: [] }, { name: name("  ") })).toBeNull();
  });

  it("counts a different language as a different name, as Gramps does", () => {
    expect(nameMergeWouldAdd({ name: name("Köln", "de"), alt_names: [] }, { name: name("Köln", "") })).not.toBeNull();
  });
});

describe("namesLookAlike", () => {
  it("ignores capitals, spaces and punctuation", () => {
    expect(namesLookAlike(name("Indiana"), name(", , indiana"))).toBe(true);
    expect(namesLookAlike(name("St. Louis"), name("St Louis"))).toBe(true);
  });

  it("tells real differences apart", () => {
    expect(namesLookAlike(name("Kentucky"), name("Kentuky"))).toBe(false);
    expect(namesLookAlike(name("Köln"), name("Cologne"))).toBe(false);
  });
});

describe("withoutMergedName", () => {
  it("takes out the last matching entry only", () => {
    const alts = [name("KY"), name("Kentuky"), name("Old KY"), name("Kentuky")];
    expect(withoutMergedName(alts, name("Kentuky"))).toEqual([name("KY"), name("Kentuky"), name("Old KY")]);
  });

  it("is null when the name isn't there", () => {
    expect(withoutMergedName([name("KY")], name("Kentuky"))).toBeNull();
    expect(withoutMergedName(undefined, name("Kentuky"))).toBeNull();
  });
});
