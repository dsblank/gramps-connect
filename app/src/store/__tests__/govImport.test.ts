import { describe, expect, it } from "vitest";
import { Modifier, makeDate } from "@gramps-connect/gramps-date";
import type { GovObject } from "../govApi";
import { proposeGovPlaces, walkGov } from "../govWalk";
import { GOV_SOURCE_TITLE, govIdsOf, planGovSave, placeTypeValue, wikidataIdsOf, type GovSaveInput } from "../govImport";
import { blank, type GrampsRecord } from "../board/records";
import { validateRecords } from "../board/validate";

// A small hierarchy shaped like GOV's (gov.genealogy.net, CC BY-SA 4.0),
// with made-up ids.
const RECORDS: GovObject[] = [
  {
    id: "TOWN",
    name: [{ value: "Oława", lang: "pol", beginYear: 1945 }, { value: "Ohlau", lang: "deu" }],
    type: [{ value: "51" }],
    partOf: [{ ref: "KREIS", endYear: 1945 }],
    position: { lat: 50.94, lon: 17.29 },
  },
  {
    id: "KREIS",
    name: [{ value: "Ohlau", lang: "deu" }],
    type: [{ value: "32" }],
    partOf: [{ ref: "PROVINCE", timespan: { end: { jd: 2426981, precision: 2 } } }],
    externalReference: [{ value: "wikidata:Q99" }],
  },
  { id: "PROVINCE", name: [{ value: "Schlesien", lang: "deu" }, { value: "Silesia", lang: "eng" }], type: [{ value: "45" }], partOf: [] },
];

async function proposals() {
  const byId = new Map(RECORDS.map((r) => [r.id, r]));
  const walk = await walkGov("TOWN", { fetch: async (id) => byId.get(id) ?? null });
  return proposeGovPlaces(walk, "de");
}

function counter() {
  let n = 0;
  return () => `h${++n}`;
}

const TODAY = makeDate({ start: [9, 12, 2026] });

/** The place being edited, as the editor holds it. */
const EDITED = {
  handle: "EDITED",
  data: {
    _class: "Place", handle: "EDITED", title: "Ohlau", name: { _class: "PlaceName", value: "Ohlau", lang: "" },
    alt_names: [], placeref_list: [], urls: [], citation_list: ["OLD_CITATION"], lat: "", long: "", place_type: "Town",
  },
};

function input(over: Partial<GovSaveInput> = {}): Promise<GovSaveInput> {
  return proposals().then((places) => ({
    places, rootId: "TOWN", edited: EDITED, matches: new Map(), source: null, cited: new Set(), today: TODAY,
    newHandle: counter(), ...over,
  }));
}

describe("planGovSave", () => {
  it("adds the places above, a GOV source with its licence, and a citation on each", async () => {
    const plan = planGovSave(await input());
    const byClass = (cls: string) => plan.adds.filter((r) => r._class === cls);
    expect(byClass("Source")).toHaveLength(1);
    expect(byClass("Source")[0]).toMatchObject({ title: GOV_SOURCE_TITLE, author: "Verein für Computergenealogie e.V." });
    expect(String((byClass("Note")[0].text as { string: string }).string)).toContain("CC BY-SA 4.0");
    expect(byClass("Place").map((p) => (p.name as { value: string }).value)).toEqual(["Ohlau", "Schlesien"]);
    // Two new places plus the one being edited.
    expect(byClass("Citation")).toHaveLength(3);
    expect(byClass("Citation").map((c) => c.page)).toContain("https://gov.genealogy.net/item/show/KREIS");
    expect(plan).toMatchObject({ created: 2, updated: 0 });
    validateRecords(plan.adds);
  });

  it("links the new places to each other, with GOV's dates", async () => {
    const plan = planGovSave(await input());
    const [kreis, province] = plan.adds.filter((r) => r._class === "Place");
    expect(kreis.place_type).toEqual({ _class: "PlaceType", value: 3, string: "" });
    const ref = (kreis.placeref_list as { ref: string; date: { modifier: number; dateval: unknown[] } }[])[0];
    expect(ref.ref).toBe(province.handle);
    expect(ref.date).toMatchObject({ modifier: Modifier.TO, dateval: [30, 9, 1932, false] });
    expect(govIdsOf(kreis)).toEqual(["KREIS"]);
    expect(wikidataIdsOf(kreis)).toEqual(["Q99"]);
    expect((province.alt_names as { value: string; lang: string }[]).map((n) => [n.value, n.lang])).toEqual([["Silesia", "en"]]);
    expect(province.title).toBe("Schlesien");
  });

  it("puts what GOV adds to the place being edited into its form", async () => {
    const plan = planGovSave(await input());
    const patch = plan.rootPatch!;
    expect(patch.name).toBeUndefined(); // it has one
    expect(patch.place_type).toBeUndefined(); // it has one
    expect((patch.alt_names as { value: string }[]).map((n) => n.value)).toEqual(["Oława"]);
    expect(patch).toMatchObject({ lat: "50.94", long: "17.29" });
    expect((patch.urls as { type: unknown }[])[0].type).toBe("GOV");
    const [ref] = patch.placeref_list as { ref: string; date: { modifier: number } }[];
    expect(ref.ref).toBe(plan.adds.find((r) => r._class === "Place")!.handle);
    expect(ref.date.modifier).toBe(Modifier.TO);
    expect((patch.citation_list as string[])[0]).toBe("OLD_CITATION");
    expect(patch.citation_list).toHaveLength(2);
  });

  it("counts a name's first part as a name the place has", async () => {
    const plan = planGovSave(await input({
      edited: { handle: "EDITED", data: { ...EDITED.data, name: { _class: "PlaceName", value: "Ohlau, Silesia", lang: "" } } },
    }));
    expect((plan.rootPatch!.alt_names as { value: string }[]).map((n) => n.value)).toEqual(["Oława"]);
  });

  it("only adds to a place the tree already has", async () => {
    const existing = blank<GrampsRecord>("Place", {
      _class: "Place", handle: "OLD_KREIS", gramps_id: "P0001", title: "Kreis Ohlau, by hand",
      name: blank("PlaceName", { value: "Kreis Ohlau" }),
      alt_names: [blank("PlaceName", { value: "Ohlau", lang: "de" })],
      place_type: placeTypeValue("County"),
      lat: "1", long: "2",
      placeref_list: [blank("PlaceRef", { ref: "OLD_SILESIA" })],
    });
    const silesia = blank<GrampsRecord>("Place", {
      _class: "Place", handle: "OLD_SILESIA", gramps_id: "P0002", name: blank("PlaceName", { value: "Schlesien" }),
      place_type: placeTypeValue("Province"),
    });
    const plan = planGovSave(await input({
      matches: new Map([["KREIS", existing], ["PROVINCE", silesia]]),
      cited: new Set(["OLD_SILESIA"]),
    }));
    expect(plan.adds.filter((r) => r._class === "Place")).toHaveLength(0);
    const kreis = plan.updates.find((u) => u.old.handle === "OLD_KREIS")!.new;
    expect(kreis.title).toBe("Kreis Ohlau, by hand"); // typed by hand: kept
    expect(kreis.alt_names).toEqual(existing.alt_names); // "Ohlau" was there
    expect(kreis).toMatchObject({ lat: "1", long: "2" });
    // Its undated link to Silesia gets GOV's date, rather than a second link.
    expect(kreis.placeref_list).toHaveLength(1);
    expect((kreis.placeref_list as { date: { modifier: number } }[])[0].date.modifier).toBe(Modifier.TO);
    const province = plan.updates.find((u) => u.old.handle === "OLD_SILESIA")!.new;
    expect((province.citation_list as string[])).toEqual([]); // cited already
    expect((province.alt_names as { value: string }[]).map((n) => n.value)).toEqual(["Silesia"]);
    validateRecords(plan.updates.map((u) => u.new));
  });

  it("reuses the GOV source the tree has", async () => {
    const source = blank<GrampsRecord>("Source", { _class: "Source", handle: "SRC", gramps_id: "S0001", title: GOV_SOURCE_TITLE });
    const plan = planGovSave(await input({ source }));
    expect(plan.adds.some((r) => r._class === "Source" || r._class === "Note")).toBe(false);
    expect(plan.adds.filter((r) => r._class === "Citation").every((c) => c.source_handle === "SRC")).toBe(true);
  });

  it("uses a type changed on the review screen, as a custom type when Gramps has none", async () => {
    const plan = planGovSave(await input({ types: new Map([["KREIS", "Landkreis"]]) }));
    expect(plan.adds.find((r) => r._class === "Place")!.place_type).toEqual({ _class: "PlaceType", value: 0, string: "Landkreis" });
  });
});
