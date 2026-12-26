import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIVING,
  DEFAULT_PEOPLE,
  exportQueryParams,
  exportQueryTooLong,
  initialToggleValues,
  PLACES_ONLY,
  SAVED_FILTER_PREFIX,
  togglesFor,
  type ExportOptionState,
  type PlaceChoice,
} from "../exportersApi";

function state(overrides: Partial<ExportOptionState> = {}): ExportOptionState {
  return {
    toggles: initialToggleValues(),
    living: DEFAULT_LIVING,
    yearsAfterDeath: 0,
    ...overrides,
  };
}

describe("togglesFor", () => {
  it("offers only the universal options to a format with no extras", () => {
    // GEDCOM, vCard, GeneWeb, ... -- nothing format-specific applies.
    expect(togglesFor("ged").map((toggle) => toggle.key)).toEqual(["private", "reference"]);
  });

  it("adds compression for Gramps XML and the include_* set for CSV", () => {
    expect(togglesFor("gramps").map((toggle) => toggle.key)).toContain("compress");
    expect(togglesFor("csv").map((toggle) => toggle.key)).toEqual([
      "private",
      "reference",
      "include_individuals",
      "include_marriages",
      "include_children",
      "include_places",
      "translate_headers",
    ]);
  });
});

describe("exportQueryParams", () => {
  it("sends every applicable arg as a webargs-parseable boolean", () => {
    const params = exportQueryParams("gramps", state());
    expect(params).toEqual({
      living: "IncludeAll",
      private: "false",
      reference: "false",
      compress: "true",
    });
  });

  it("omits args the chosen format doesn't read", () => {
    const params = exportQueryParams("ged", state());
    expect(params.compress).toBeUndefined();
    expect(params.include_children).toBeUndefined();
    expect(params.translate_headers).toBeUndefined();
  });

  it("keeps a format's own extras out of another format's request", () => {
    // The dialog holds one flat map of every toggle across all formats,
    // so a value set while CSV was selected is still in state when the
    // user switches to GEDCOM -- it just must not be sent.
    const toggles = { ...initialToggleValues(), include_children: false };
    expect(exportQueryParams("ged", state({ toggles })).include_children).toBeUndefined();
    expect(exportQueryParams("csv", state({ toggles })).include_children).toBe("false");
  });

  it("sends years_after_death only when living people are restricted", () => {
    expect(exportQueryParams("ged", state({ yearsAfterDeath: 30 })).years_after_death).toBeUndefined();
    const restricted = exportQueryParams(
      "ged",
      state({ living: "ExcludeAll", yearsAfterDeath: 30 })
    );
    expect(restricted).toMatchObject({ living: "ExcludeAll", years_after_death: "30" });
  });

  it("sends a people filter with the handle of the person it starts from", () => {
    const params = exportQueryParams("ged", state({ people: "Ancestors", startPerson: "GNUJQCL9MD64AM56OH" }));
    expect(params).toMatchObject({ person: "Ancestors", handle: "GNUJQCL9MD64AM56OH" });
  });

  it("sends no people filter for everyone, or without a starting person", () => {
    // the server refuses `person` with no starting person
    for (const people of [DEFAULT_PEOPLE, undefined]) {
      const params = exportQueryParams("ged", state({ people, startPerson: "GNUJQCL9MD64AM56OH" }));
      expect(params.person).toBeUndefined();
      expect(params.handle).toBeUndefined();
    }
    const noPerson = exportQueryParams("ged", state({ people: "Descendants", startPerson: null }));
    expect(noPerson.person).toBeUndefined();
    expect(noPerson.handle).toBeUndefined();
  });

  it("sends places only, with nothing about people", () => {
    // the server refuses `reference` and the people filters with place_rules
    const params = exportQueryParams(
      "gramps",
      state({
        people: PLACES_ONLY,
        startPerson: "GNUJQCL9MD64AM56OH",
        living: "ExcludeAll",
        toggles: { ...initialToggleValues(), reference: true, private: true },
      })
    );
    expect(params).toEqual({
      place_rules: '{"rules":[{"name":"AllPlaces","values":[]}]}',
      private: "true",
      compress: "true",
    });
  });

  it("sends a saved filter as GOQL, with the values it uses", () => {
    const filter = { people: `${SAVED_FILTER_PREFIX}abc`, startPerson: "GNUJQCL9MD64AM56OH" };
    const params = exportQueryParams("ged", state({ ...filter, filterExpr: "(surname == 'Smith')", filterEnv: {} }));
    expect(JSON.parse(params.person_rules)).toEqual({
      rules: [{ name: "MatchesQuery", values: ["(surname == 'Smith')"] }],
    });
    // the server refuses `person` with person_rules, and an `env` no filter uses
    expect(params.person).toBeUndefined();
    expect(params.handle).toBeUndefined();
    expect(params.env).toBeUndefined();
    const home = exportQueryParams(
      "ged",
      state({ ...filter, filterExpr: "(handle == Env.HOME_PERSON)", filterEnv: { HOME_PERSON: "h1" } })
    );
    expect(JSON.parse(home.env)).toEqual({ HOME_PERSON: "h1" });
  });

  it("never turns a saved filter without its GOQL into an export of everyone", () => {
    expect(() => exportQueryParams("ged", state({ people: `${SAVED_FILTER_PREFIX}abc` }))).toThrow();
  });

  it("knows when a filter is too long for the request line", () => {
    const people = (count: number) =>
      exportQueryParams("ged", state({
        people: `${SAVED_FILTER_PREFIX}abc`,
        filterExpr: "handle in Env.BOOKMARKED_PEOPLE",
        filterEnv: { BOOKMARKED_PEOPLE: Array.from({ length: count }, (_, i) => `GNUJQCL9MD64AM5${1000 + i}`) },
      }));
    expect(exportQueryTooLong(people(100))).toBe(false);
    expect(exportQueryTooLong(people(400))).toBe(true);
  });

  it("sends the places with a tag, or a place and everything in it", () => {
    const rules = (places: PlaceChoice) =>
      JSON.parse(exportQueryParams("gramps", state({ people: PLACES_ONLY, places })).place_rules).rules;
    expect(rules({ kind: "all" })).toEqual([{ name: "AllPlaces", values: [] }]);
    expect(rules({ kind: "tag", handle: "abc1" })).toEqual([
      { name: "MatchesQuery", values: ["any(t.handle == 'abc1' for t in tags)"] },
    ]);
    expect(rules({ kind: "inside", handle: "abc1" })).toEqual([
      { name: "MatchesQuery", values: ["handle == 'abc1' or handle in enclosed_by(handle='abc1')"] },
    ]);
  });

  it("sends a saved Place filter with the values it uses", () => {
    const params = exportQueryParams("gramps", state({
      people: PLACES_ONLY,
      places: { kind: "filter", expr: "handle in Env.BOOKMARKED_PLACES" },
      filterEnv: { BOOKMARKED_PLACES: ["p1"] },
    }));
    expect(JSON.parse(params.place_rules).rules).toEqual([
      { name: "MatchesQuery", values: ["handle in Env.BOOKMARKED_PLACES"] },
    ]);
    expect(JSON.parse(params.env)).toEqual({ BOOKMARKED_PLACES: ["p1"] });
  });

  it("falls back to a toggle's own initial value when state has no entry", () => {
    // e.g. a format whose extras were added after this dialog's state was
    // seeded -- the arg still goes out, at its documented default.
    const params = exportQueryParams("csv", state({ toggles: {} }));
    expect(params.include_individuals).toBe("true");
    expect(params.private).toBe("false");
  });
});
