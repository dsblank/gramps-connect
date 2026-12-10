import { afterEach, describe, expect, it, vi } from "vitest";
import { Modifier } from "@gramps-connect/gramps-date";
import {
  clearGovCache, fetchGovObject, govDate, govLang, govPlace, govType, govUrl, parseGovId, searchGov, type GovObject,
} from "../govApi";

// Records from GOV (gov.genealogy.net, CC BY-SA 4.0), fetched 2026-12-09,
// trimmed to the fields used here.
const OHLAU_TOWN: GovObject = {
  id: "OHLADTJO80PW",
  name: [{ beginYear: 1945, lang: "pol", value: "Oława" }, { lang: "deu", value: "Ohlau" }],
  partOf: [{ endYear: 1945, ref: "object_1041962" }, { beginYear: 1999, ref: "object_1072375", source: [{ ref: "source_1079298" }] }],
  position: { lat: 50.9428, lon: 17.2953, type: "p" },
  type: [{ value: "51" }],
  externalReference: [{ value: "SIMC:0987259" }],
};
const OHLAU_MUNICIPALITY: GovObject = {
  id: "object_1041962",
  name: [{ lang: "deu", value: "Ohlau" }],
  partOf: [
    { endYear: 1945, ref: "object_1136649" },
    { ref: "object_1147431", year: 1885 },
    { ref: "adm_169858", timespan: { begin: { jd: 2427347, precision: 2 }, end: { jd: 2431821, precision: 0 } } },
    { ref: "adm_169868", timespan: { begin: { jd: 2426982, precision: 2 }, end: { jd: 2427346, precision: 2 } } },
    { ref: "adm_169858", timespan: { end: { jd: 2426981, precision: 2 } } },
  ],
  type: [{ endYear: 1945, value: "150" }],
};
const KREIS_BRIEG: GovObject = {
  id: "adm_169868",
  name: [{ lang: "deu", value: "Brieg" }],
  partOf: [{ beginYear: 1742, endYear: 1945, ref: "adm_368469" }],
  type: [
    { timespan: { begin: { jd: 2357313, precision: 0 }, end: { jd: 2417666, precision: 2 } }, value: "32" },
    { timespan: { begin: { jd: 2417667, precision: 2 }, end: { jd: 2431821, precision: 0 } }, value: "36" },
  ],
};

describe("govDate", () => {
  it("turns a timespan into from-to, keeping how much of each end is known", () => {
    // Kreis Ohlau was folded into Brieg on 1 Oct 1932 and restored a year later.
    const d = govDate(OHLAU_MUNICIPALITY.partOf![3])!;
    expect(d.modifier).toBe(Modifier.SPAN);
    expect(d.dateval).toEqual([1, 10, 1932, false, 30, 9, 1933, false]);
    const y = govDate(OHLAU_MUNICIPALITY.partOf![2])!;
    expect(y.dateval).toEqual([1, 10, 1933, false, 0, 0, 1945, false]);
  });

  it("gives one end as an open-ended from or to", () => {
    expect(govDate({ beginYear: 1945 })).toMatchObject({ modifier: Modifier.FROM, dateval: [0, 0, 1945, false] });
    expect(govDate({ endYear: 1945 })).toMatchObject({ modifier: Modifier.TO, dateval: [0, 0, 1945, false] });
    expect(govDate(OHLAU_MUNICIPALITY.partOf![4])).toMatchObject({ modifier: Modifier.TO, dateval: [30, 9, 1932, false] });
  });

  it("reads a single year as about then, and nothing as always", () => {
    expect(govDate({ year: 1885 })).toMatchObject({ modifier: Modifier.ABOUT, dateval: [0, 0, 1885, false] });
    expect(govDate({})).toBeNull();
  });

  it("gives a timespan of one day as that day", () => {
    const d = govDate({ timespan: { begin: { jd: 2427439, precision: 2 }, end: { jd: 2427439, precision: 2 } } })!;
    expect(d.modifier).toBe(Modifier.NONE);
    expect(d.dateval).toEqual([1, 1, 1934, false]);
  });

  it("keeps a month without its day", () => {
    expect(govDate({ timespan: { begin: { jd: 2426982, precision: 1 } } })).toMatchObject({ dateval: [0, 10, 1932, false] });
  });
});

describe("types, languages and ids", () => {
  it("knows GOV's types, their groups and Gramps types", () => {
    expect(govType(51)).toMatchObject({ group: "settlement", name: "Stadt (Siedlung)", gramps: "City" });
    expect(govType("36")).toMatchObject({ group: "civil", name: "Landkreis", gramps: "County" });
    expect(govType(29)).toMatchObject({ group: "church", gramps: "Parish" });
    expect(govType(103)).toMatchObject({ group: "registration", gramps: null });
    expect(govType(99999)).toEqual({ code: 99999, group: "other", name: "GOV type 99999", gramps: null });
  });

  it("maps GOV's language codes to the ones Gramps keeps", () => {
    expect(govLang("deu")).toBe("de");
    expect(govLang("pol")).toBe("pl");
    expect(govLang("slo")).toBe("sk"); // ISO 639-2/B for Slovak
    expect(govLang("slv")).toBe("sl");
    expect(govLang("xyz")).toBe("xyz");
    expect(govLang(undefined)).toBe("");
  });

  it("reads a GOV id from the id or a page link", () => {
    expect(parseGovId("OHLADTJO80PW")).toBe("OHLADTJO80PW");
    expect(parseGovId(" https://gov.genealogy.net/item/show/OHLADTJO80PW ")).toBe("OHLADTJO80PW");
    expect(parseGovId("adm_169858")).toBe("adm_169858");
    expect(parseGovId("Ohlau")).toBeNull();
    expect(govUrl("adm_169858")).toBe("https://gov.genealogy.net/item/show/adm_169858");
  });
});

describe("govPlace", () => {
  it("gives a record's names, links and position in Gramps terms", () => {
    const p = govPlace(OHLAU_TOWN);
    expect(p.names.map((n) => [n.value, n.lang, n.date?.modifier ?? null])).toEqual([
      ["Oława", "pl", Modifier.FROM],
      ["Ohlau", "de", null],
    ]);
    expect(p.partOf.map((l) => [l.ref, l.date?.modifier])).toEqual([
      ["object_1041962", Modifier.TO],
      ["object_1072375", Modifier.FROM],
    ]);
    expect(p.coords).toEqual([50.9428, 17.2953]);
    expect(p.types[0]).toMatchObject({ gramps: "City", date: null });
  });

  it("puts the latest type first", () => {
    // Kreis until 1910, then Landkreis.
    expect(govPlace(KREIS_BRIEG).types.map((t) => t.name)).toEqual(["Landkreis", "Kreis"]);
  });
});

describe("requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearGovCache();
  });
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("asks GOV once per record, and gives null for one it doesn't have", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.includes("OHLADTJO80PW") ? respond(OHLAU_TOWN) : respond({}, 404)));
    vi.stubGlobal("fetch", fetchMock);
    expect((await fetchGovObject("OHLADTJO80PW"))?.id).toBe("OHLADTJO80PW");
    expect((await fetchGovObject("OHLADTJO80PW"))?.id).toBe("OHLADTJO80PW");
    expect(await fetchGovObject("NOSUCHXX00AA")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("https://gov.genealogy.net/api/getObject?itemId=OHLADTJO80PW");
  });

  it("asks again after a failure", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => (fail ? respond({}, 500) : respond(KREIS_BRIEG))));
    await expect(fetchGovObject("adm_169868")).rejects.toThrow("GOV: 500");
    fail = false;
    expect((await fetchGovObject("adm_169868"))?.id).toBe("adm_169868");
  });

  it("searches by name and type, leaving out merged records", async () => {
    const fetchMock = vi.fn(async (_url: string) => respond([OHLAU_TOWN, { ...KREIS_BRIEG, deprecated: "x" }]));
    vi.stubGlobal("fetch", fetchMock);
    const found = await searchGov("Ohlau", [51, 150]);
    expect(found.map((o) => o.id)).toEqual(["OHLADTJO80PW"]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://gov.genealogy.net/api/searchByNameAndType?placename=Ohlau&types=51%2C150");
  });
});
