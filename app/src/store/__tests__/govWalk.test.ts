import { describe, expect, it } from "vitest";
import { Modifier } from "@gramps-connect/gramps-date";
import type { GovObject } from "../govApi";
import { chooseGovName, overlapGovDates, proposeGovPlaces, walkGov } from "../govWalk";

// A small hierarchy shaped like Ohlau's in GOV (gov.genealogy.net, CC BY-SA
// 4.0), with made-up ids so it doesn't pass for real records.
const SEP_30_1932 = 2426981;
const OCT_1_1932 = 2426982;
const SEP_30_1933 = 2427346;
const OCT_1_1933 = 2427347;

const RECORDS: GovObject[] = [
  {
    id: "TOWN",
    name: [{ value: "Oława", lang: "pol", beginYear: 1945 }, { value: "Ohlau", lang: "deu" }],
    type: [{ value: "51" }],
    partOf: [{ ref: "MUNI", endYear: 1945 }, { ref: "GMINA", beginYear: 1999 }],
    position: { lat: 50.94, lon: 17.29 },
  },
  {
    id: "MUNI",
    name: [{ value: "Ohlau", lang: "deu" }],
    type: [{ value: "150", endYear: 1945 }],
    partOf: [
      { ref: "KREIS_OHLAU", timespan: { end: { jd: SEP_30_1932, precision: 2 } } },
      { ref: "KREIS_BRIEG", timespan: { begin: { jd: OCT_1_1932, precision: 2 }, end: { jd: SEP_30_1933, precision: 2 } } },
      { ref: "KREIS_OHLAU", timespan: { begin: { jd: OCT_1_1933, precision: 2 }, end: { jd: 2431821, precision: 0 } } },
      { ref: "PARISH" },
      { ref: "COURT", year: 1885 },
      { ref: "REGISTRY", beginYear: 1874 },
      { ref: "GONE" },
    ],
  },
  { id: "GMINA", name: [{ value: "Oława", lang: "pol" }], type: [{ value: "258" }], partOf: [] },
  { id: "KREIS_OHLAU", name: [{ value: "Ohlau", lang: "deu" }], type: [{ value: "32" }], partOf: [{ ref: "BEZIRK" }] },
  { id: "KREIS_BRIEG", name: [{ value: "Brieg", lang: "deu" }], type: [{ value: "32" }], partOf: [{ ref: "BEZIRK" }] },
  { id: "BEZIRK", name: [{ value: "Breslau", lang: "deu" }], type: [{ value: "46" }], partOf: [{ ref: "PROVINCE" }] },
  // Loops back down, as a mistake in the data might.
  { id: "PROVINCE", name: [{ value: "Schlesien", lang: "deu" }], type: [{ value: "45" }], partOf: [{ ref: "MUNI" }, { ref: "LEAGUE" }] },
  // A confederation above countries (GOV type 71), never walked into.
  { id: "LEAGUE", name: [{ value: "Völkerbund", lang: "deu" }], type: [{ value: "71" }], partOf: [{ ref: "EARTH" }] },
  { id: "PARISH", name: [{ value: "Ohlau", lang: "deu" }], type: [{ value: "29" }], partOf: [{ ref: "DEANERY" }] },
  { id: "DEANERY", name: [{ value: "Ohlau", lang: "deu" }], type: [{ value: "9" }], partOf: [] },
  { id: "COURT", name: [{ value: "Ohlau", lang: "deu" }], type: [{ value: "3" }], partOf: [] },
  // A civil district reached only through the registry office.
  { id: "REGISTRY", name: [{ value: "Ohlau", lang: "deu" }], type: [{ value: "103" }], partOf: [{ ref: "AMT", beginYear: 1900, endYear: 1945 }] },
  { id: "AMT", name: [{ value: "Ohlau-Land", lang: "deu" }], type: [{ value: "2" }], partOf: [] },
];

function fakeGov() {
  const byId = new Map(RECORDS.map((r) => [r.id, r]));
  const asked: string[] = [];
  const fetch = async (id: string) => {
    asked.push(id);
    return byId.get(id) ?? null;
  };
  return { fetch, asked };
}

const links = (place: { parents?: { ref: string }[]; enclosedBy?: { ref: string }[] } | undefined) =>
  (place?.parents ?? place?.enclosedBy ?? []).map((l) => l.ref);

describe("overlapGovDates", () => {
  it("keeps the later start and the earlier end", () => {
    expect(overlapGovDates({ beginYear: 1874 }, { beginYear: 1900, endYear: 1945 })).toEqual({
      timespan: { begin: { jd: 2415021, precision: 0 }, end: { jd: 2431821, precision: 0 } },
    });
    expect(overlapGovDates({}, {})).toEqual({});
    expect(overlapGovDates({ endYear: 1945 }, {})).toEqual({ timespan: { end: { jd: 2431821, precision: 0 } } });
  });

  it("finds nothing when they never held together", () => {
    expect(overlapGovDates({ endYear: 1800 }, { beginYear: 1900 })).toBeNull();
    expect(overlapGovDates({ year: 1885 }, { beginYear: 1900 })).toBeNull();
    expect(overlapGovDates({ year: 1885 }, { year: 1886 })).toBeNull();
  });

  it("keeps a single year when the other link could hold then", () => {
    expect(overlapGovDates({ year: 1885 }, { endYear: 1945 })).toEqual({ year: 1885 });
    expect(overlapGovDates({ beginYear: 1800 }, { year: 1885 })).toEqual({ year: 1885 });
  });
});

describe("walkGov", () => {
  it("keeps civil places and settlements, with every dated link", async () => {
    const { fetch } = fakeGov();
    const walk = await walkGov("TOWN", { fetch });
    expect([...walk.places.keys()]).toEqual(["TOWN", "MUNI", "GMINA", "KREIS_OHLAU", "KREIS_BRIEG", "AMT", "BEZIRK", "PROVINCE"]);
    expect(walk.places.get("MUNI")!.depth).toBe(1);
    // In Kreis Ohlau twice, with Kreis Brieg between.
    const muni = walk.places.get("MUNI")!.parents;
    expect(muni.map((l) => [l.ref, l.date?.modifier])).toEqual([
      ["KREIS_OHLAU", Modifier.TO],
      ["KREIS_BRIEG", Modifier.SPAN],
      ["KREIS_OHLAU", Modifier.SPAN],
      ["AMT", Modifier.SPAN],
    ]);
    expect(walk.missing).toEqual(["GONE"]);
    expect(walk.truncated).toBe(false);
  });

  it("goes on through a skipped place, for the time both links held", async () => {
    const { fetch } = fakeGov();
    const walk = await walkGov("TOWN", { fetch });
    const amt = walk.places.get("MUNI")!.parents.find((l) => l.ref === "AMT")!;
    expect(amt.via).toEqual(["REGISTRY"]);
    // In the registry district from 1874, which was in the Amt 1900-1945.
    expect(amt.date?.dateval).toEqual([0, 0, 1900, false, 0, 0, 1945, false]);
  });

  it("doesn't go on through church or court places left out", async () => {
    const { fetch, asked } = fakeGov();
    await walkGov("TOWN", { fetch });
    expect(asked).toContain("PARISH");
    expect(asked).not.toContain("DEANERY");
  });

  it("keeps church places when asked, and leaves courts out", async () => {
    const { fetch } = fakeGov();
    const walk = await walkGov("TOWN", { fetch, groups: new Set(["civil", "settlement", "church"]) });
    expect(walk.places.has("PARISH")).toBe(true);
    expect(walk.places.has("DEANERY")).toBe(true);
    expect(walk.places.has("COURT")).toBe(false);
  });

  it("stops at a loop, and fetches each record once", async () => {
    const { fetch, asked } = fakeGov();
    const walk = await walkGov("TOWN", { fetch });
    expect(links(walk.places.get("PROVINCE"))).toEqual(["MUNI"]);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("doesn't go into confederations above countries", async () => {
    const { fetch, asked } = fakeGov();
    const walk = await walkGov("TOWN", { fetch });
    expect(walk.places.has("LEAGUE")).toBe(false);
    expect(asked).not.toContain("EARTH");
  });

  it("stops at the cap on records", async () => {
    const { fetch, asked } = fakeGov();
    const walk = await walkGov("TOWN", { fetch, maxObjects: 4 });
    expect(asked).toHaveLength(4);
    expect(walk.truncated).toBe(true);
    expect(walk.places.has("TOWN")).toBe(true);
  });

  it("stops at the cap on depth", async () => {
    const { fetch } = fakeGov();
    const walk = await walkGov("TOWN", { fetch, maxDepth: 1 });
    expect(walk.truncated).toBe(true);
    expect([...walk.places.values()].every((p) => p.depth <= 1)).toBe(true);
    expect(walk.places.has("KREIS_OHLAU")).toBe(false);
  });

  it("fails when GOV has no record to start from", async () => {
    const { fetch } = fakeGov();
    await expect(walkGov("NOWHERE", { fetch })).rejects.toThrow(/no record/);
  });
});

describe("proposeGovPlaces", () => {
  it("chooses the name in the tree's language, else the current one", () => {
    const names = [
      { value: "Oława", lang: "pl", date: null },
      { value: "Ohlau", lang: "de", date: { modifier: Modifier.TO } as never },
    ];
    expect(chooseGovName(names, "de")!.name.value).toBe("Ohlau");
    expect(chooseGovName(names, "pl_PL")!.name.value).toBe("Oława");
    expect(chooseGovName(names, "en")!.name.value).toBe("Oława");
    expect(chooseGovName(names, "en")!.altNames.map((n) => n.value)).toEqual(["Ohlau"]);
    expect(chooseGovName([], "en")).toBeNull();
  });

  it("gives Gramps types, or GOV's own name as a custom type", async () => {
    const { fetch } = fakeGov();
    const walk = await walkGov("TOWN", { fetch });
    const places = proposeGovPlaces(walk, "de");
    const byId = new Map(places.map((p) => [p.govId, p]));
    expect(byId.get("TOWN")).toMatchObject({ placeType: "City", coords: [50.94, 17.29], url: "https://gov.genealogy.net/item/show/TOWN" });
    expect(byId.get("TOWN")!.name).toMatchObject({ value: "Ohlau", lang: "de" });
    expect(byId.get("TOWN")!.altNames).toMatchObject([{ value: "Oława", lang: "pl" }]);
    expect(byId.get("KREIS_OHLAU")!.placeType).toBe("County");
    expect(byId.get("BEZIRK")!.placeType).toBe("Region");
  });

  it("links past a place left out, for the time both links held", async () => {
    const { fetch } = fakeGov();
    const walk = await walkGov("TOWN", { fetch });
    const places = proposeGovPlaces(walk, "de", new Set(["MUNI", "TOWN"]));
    expect(places.map((p) => p.govId)).not.toContain("MUNI");
    const town = places.find((p) => p.govId === "TOWN")!; // never left out
    expect(town.enclosedBy.map((l) => [l.ref, l.via])).toEqual([
      ["KREIS_OHLAU", ["MUNI"]],
      ["KREIS_BRIEG", ["MUNI"]],
      ["KREIS_OHLAU", ["MUNI"]],
      ["AMT", ["MUNI", "REGISTRY"]],
      ["GMINA", []],
    ]);
    // In the town until 1945, which was in Kreis Ohlau until 30 Sep 1932.
    expect(town.enclosedBy[0].date).toMatchObject({ modifier: Modifier.TO, dateval: [30, 9, 1932, false] });
    expect(town.enclosedBy[2].date?.dateval).toEqual([1, 10, 1933, false, 0, 0, 1945, false]);
  });

  it("leaves out plain translations, keeping the area's languages and dated names", async () => {
    const records: GovObject[] = [
      { id: "TOWN", name: [{ value: "Oława", lang: "pol", beginYear: 1945 }, { value: "Ohlau", lang: "deu" }], type: [{ value: "51" }], partOf: [{ ref: "LAND" }] },
      {
        id: "LAND",
        name: [
          { value: "Deutschland", lang: "deu" }, { value: "Germany", lang: "eng" }, { value: "Tyskland", lang: "dan" },
          { value: "Allemagne", lang: "fre" }, { value: "Niemcy", lang: "pol" }, { value: "Duitsland", lang: "nld" }, { value: "Heiliges Reich", lang: "lat", endYear: 1806 },
        ],
        type: [{ value: "50" }],
        partOf: [{ ref: "BUND" }],
      },
      { id: "BUND", name: [{ value: "Bund", lang: "deu" }], type: [{ value: "50" }], partOf: [{ ref: "EMPIRE" }] },
      // Far above the town, named in German and Dutch: not the area's languages.
      { id: "EMPIRE", name: [{ value: "Reich", lang: "deu" }, { value: "Rijk", lang: "nld" }], type: [{ value: "50" }], partOf: [{ ref: "UNION" }] },
      { id: "UNION", name: [{ value: "Union", lang: "eng" }], type: [{ value: "50" }], partOf: [] },
    ];
    const byId = new Map(records.map((r) => [r.id, r]));
    const walk = await walkGov("TOWN", { fetch: async (id) => byId.get(id) ?? null });
    const byGov = new Map(proposeGovPlaces(walk, "en", new Set(), ["en", "fr"]).map((p) => [p.govId, p]));
    // Polish and German are the area's languages (the town's names); English
    // and French are the place formats'; a dated name is history.
    expect(byGov.get("LAND")!.name.value).toBe("Germany");
    expect(byGov.get("LAND")!.altNames.map((n) => n.value)).toEqual(["Deutschland", "Allemagne", "Niemcy", "Heiliges Reich"]);
    expect(byGov.get("TOWN")!.altNames.map((n) => n.value)).toEqual(["Ohlau"]);
  });
});
