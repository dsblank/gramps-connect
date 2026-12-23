import { describe, expect, it } from "vitest";
import { applyWikidataLookupResult, type WikidataLookupResult } from "../WikidataPlaceLookupDialog";

const result: WikidataLookupResult = {
  qid: "Q1726",
  label: "München",
  labelLang: "de",
  altNames: [{ value: "Munich", lang: "en" }],
  hierarchyTitle: "München, Bayern, Deutschland",
  lat: 48.137,
  long: 11.575,
  placeType: "City",
  parentHandle: "parent",
  outline: null,
};

describe("applyWikidataLookupResult", () => {
  it("names a blank place by its bare label -- automatic titles add the hierarchy", () => {
    const data = applyWikidataLookupResult({}, result);
    expect(data.title).toBe("München, Bayern, Deutschland");
    expect(data.name).toEqual({ _class: "PlaceName", value: "München", lang: "de" });
    expect(data.alt_names).toEqual([{ _class: "PlaceName", value: "Munich", lang: "en" }]);
  });

  it("keeps an existing name, and any language the place already has a name in", () => {
    const data = applyWikidataLookupResult(
      {
        title: "Grandma's town",
        name: { _class: "PlaceName", value: "Grandma's town", lang: "" },
        alt_names: [{ _class: "PlaceName", value: "Munchen", lang: "en" }],
      },
      result
    );
    expect(data.title).toBeUndefined();
    expect(data.name).toBeUndefined();
    expect(data.alt_names).toEqual([{ _class: "PlaceName", value: "Munchen", lang: "en" }]);
  });
});

describe("applyWikidataLookupResult and what the place already has", () => {
  it("fills in blank coordinates, and replaces others only if asked", () => {
    expect(applyWikidataLookupResult({ lat: "", long: "" }, result)).toMatchObject({ lat: "48.137", long: "11.575" });
    const placed = { lat: "48.2", long: "11.5" };
    expect(applyWikidataLookupResult(placed, result)).toMatchObject(placed);
    expect(applyWikidataLookupResult(placed, { ...result, replaceCoords: true })).toMatchObject({ lat: "48.137", long: "11.575" });
  });

  it("notes the outline to add when saving, and leaves the media alone", () => {
    const outline = { qid: "Q1726", label: "München", shape: "Data:M.map", placeType: "City" };
    const data = applyWikidataLookupResult({ media_list: [{ ref: "m1" }] }, { ...result, outline });
    expect(data._pendingOutline).toEqual(outline);
    expect(data).not.toHaveProperty("media_list");
    // A second lookup in the same edit, without it.
    expect(applyWikidataLookupResult(data, result)._pendingOutline).toBeUndefined();
  });
});

describe("applyWikidataLookupResult with replaceName", () => {
  it("replaces an existing name and title, keeping the old name as an alternative", () => {
    const data = applyWikidataLookupResult(
      {
        title: "Munchen",
        name: { _class: "PlaceName", value: "Munchen", lang: "" },
      },
      { ...result, replaceName: true }
    );
    expect(data.title).toBe("München, Bayern, Deutschland");
    // The old name's language, so it isn't outranked in titles by the old
    // name it displaced; Wikidata's label stays on in its own language.
    expect(data.name).toEqual({ _class: "PlaceName", value: "München", lang: "" });
    expect(data.alt_names).toEqual([
      { _class: "PlaceName", value: "Munchen", lang: "" },
      { _class: "PlaceName", value: "München", lang: "de" },
      { _class: "PlaceName", value: "Munich", lang: "en" },
    ]);
  });

  it("doesn't duplicate an old name already among the alternatives", () => {
    const data = applyWikidataLookupResult(
      {
        title: "Munich",
        name: { _class: "PlaceName", value: "Munich", lang: "en" },
        alt_names: [{ _class: "PlaceName", value: "Munich", lang: "en" }],
      },
      { ...result, replaceName: true }
    );
    expect(data.name).toEqual({ _class: "PlaceName", value: "München", lang: "en" });
    expect(data.alt_names).toEqual([
      { _class: "PlaceName", value: "Munich", lang: "en" },
      { _class: "PlaceName", value: "München", lang: "de" },
    ]);
  });
});
