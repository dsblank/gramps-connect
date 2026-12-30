import { describe, expect, it } from "vitest";
import { grampletGrampsSettings } from "../grampletSettings";
import { DEFAULT_DISPLAY_SETTINGS, DEFAULT_NAME_FORMAT, type CustomNameFormat } from "../../store/displaySettings";

describe("grampletGrampsSettings", () => {
  it("maps the tree's Preferences onto Gramps' own settings", () => {
    const settings = {
      ...DEFAULT_DISPLAY_SETTINGS,
      living: { maxAge: 95, maxSiblingGap: 25, minGeneration: 15, avgGeneration: 28 },
      name: { format: "%f %l", surnames: "father" as const },
      place: { ...DEFAULT_DISPLAY_SETTINGS.place, auto: false, active: 0 },
    };
    const out = grampletGrampsSettings(settings, []);
    expect(out.config["behavior.max-age-prob-alive"]).toBe(95);
    expect(out.config).toMatchObject({ "behavior.max-sib-age-diff": 25, "behavior.min-generation-years": 15, "behavior.avg-generation-gap": 28 });
    expect(out.config["behavior.date-about-range"]).toBe(DEFAULT_DISPLAY_SETTINGS.date.aboutRange);
    expect(out.config["preferences.place-auto"]).toBe(false);
    expect(out.nameFormat).toBe("%f %l");
    expect(out.placeFormats).toEqual(DEFAULT_DISPLAY_SETTINGS.place.formats);
  });

  it("uses Gramps' default name format for Default, and only usable custom formats", () => {
    const custom: CustomNameFormat[] = [
      { number: -1, name: "Mine", format: "%f (%l)", original: "Given (Surname)", usable: true, active: true },
      { number: -2, name: "Odd", format: "!x", original: "!x", usable: false, active: true },
    ];
    const out = grampletGrampsSettings(DEFAULT_DISPLAY_SETTINGS, custom);
    expect(out.nameFormat).toBe(DEFAULT_NAME_FORMAT);
    expect(out.customNameFormats).toEqual([{ number: -1, name: "Mine", format: "%f (%l)", active: true }]);
  });
});
