import { describe, expect, it } from "vitest";
import { commonPrefix, completeGoql, goqlNamespaceForEndpoint, type QueryFunctionVocabulary } from "../goqlCompletion";
import { GOQL_FUNCTIONS } from "../../data/goqlFunctions";
import { VIEWS } from "../views";
import cases from "./goqlCompletionCases.json";

interface Case {
  namespace: string;
  source: string;
  cursor?: number;
  env?: string[];
  /** Completed with the file's top-level `functions`. */
  functions?: boolean;
  expect?: string[];
  contains?: string[];
  excludes?: string[];
  kind?: Record<string, string>;
  start?: number;
}

// GOQL's own completion_cases.json (copied by
// scripts/export-goql-vocabulary.py): the Python completer passes these
// same cases, so a failure here means the port has drifted from it.
describe("GOQL shared completion cases", () => {
  for (const c of cases.cases as Case[]) {
    it(`${c.namespace}: ${JSON.stringify(c.source)}`, () => {
      const functions = c.functions ? (cases.functions as QueryFunctionVocabulary[]) : [];
      const results = completeGoql(c.namespace, c.source, c.cursor ?? c.source.length, c.env ?? [], functions);
      const names = results.map((r) => r.name);
      if (c.expect) expect(names).toEqual(c.expect);
      for (const name of c.contains ?? []) expect(names).toContain(name);
      for (const name of c.excludes ?? []) expect(names).not.toContain(name);
      const kinds = Object.fromEntries(results.map((r) => [r.name, r.kind]));
      for (const [name, kind] of Object.entries(c.kind ?? {})) expect(kinds[name]).toBe(kind);
      if (c.start !== undefined) for (const r of results) expect(r.start).toBe(c.start);
    });
  }
});

describe("goqlCompletion helpers", () => {
  it("maps every searchable view's endpoint to a GOQL type", () => {
    for (const view of VIEWS) {
      expect(goqlNamespaceForEndpoint(view.endpoint), view.key).toBeDefined();
    }
  });

  it("common prefix", () => {
    expect(commonPrefix(["birth", "birth_ref_index"])).toBe("birth");
    expect(commonPrefix(["MOD_ABOUT", "MOD_AFTER"])).toBe("MOD_A");
    expect(commonPrefix([])).toBe("");
  });

  it("offers the server's functions after a link to the kind they give", () => {
    const names = (source: string) => completeGoql("Family", source, source.length, [], GOQL_FUNCTIONS).map((r) => r.name);
    expect(names("father in ")).toEqual(["[", "ancestors", "descendants", "siblings_of", "spouses_of"]);
    expect(names("handle in ")).toEqual(["["]);
    expect(names("father in descendants(")).toEqual(["gramps_id=", "handle="]);
    expect(names("father in descendants(gramps_id='I0001', ")).toEqual([
      "blood_only=", "generations=", "min_generations=", "with_spouses=",
    ]);
    expect(names("father in ancestors(gramps_id='I0001', ")).toEqual(["blood_only=", "generations=", "min_generations="]);
    expect(names("father in siblings_of(gramps_id='I0001', ")).toEqual(["half="]);
    expect(names("father in spouses_of(gramps_id='I0001', ")).toEqual([]);
  });

  it("offers the place functions where a place is linked", () => {
    const names = (namespace: string, source: string) =>
      completeGoql(namespace, source, source.length, [], GOQL_FUNCTIONS).map((r) => r.name);
    expect(names("Place", "handle in ")).toEqual(["[", "enclosed_by", "encloses"]);
    expect(names("Event", "place in ")).toEqual(["[", "enclosed_by", "encloses"]);
    expect(names("Person", "birth.place in ")).toEqual(["[", "enclosed_by", "encloses"]);
    expect(names("Place", "handle in enclosed_by(")).toEqual(["gramps_id=", "handle="]);
    // no other arguments to offer
    expect(names("Place", "handle in encloses(gramps_id='P0001', ")).toEqual([]);
    // the link of the same name is still the link
    expect(names("Place", "enclosed_by")).toEqual(["enclosed_by", "enclosed_by."]);
  });

  it("unknown type completes nothing", () => {
    expect(completeGoql("Nosuch", "bi", 2)).toEqual([]);
  });
});
