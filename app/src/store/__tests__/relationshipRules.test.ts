import { describe, expect, it } from "vitest";

import { relationshipRules, RELATIONSHIP_RULE_IDS, type RelationshipRuleKind } from "../../data/relationshipRules";
import { MAX_RULE_PEOPLE, parsePeopleValue } from "../../data/rulePeople";
import type { GqlFilterPreset } from "../../data/gqlFilterPresets";
import { combineFilters, FilterCombineError, type FilterNode } from "../goqlFilterCombiner";
import { combineFilterTree, createEmptyTree, createRuleRow } from "../goqlFilterTree";

function ruleFor(kind: RelationshipRuleKind): GqlFilterPreset {
  const found = relationshipRules.find((r) => r.id === RELATIONSHIP_RULE_IDS[kind]);
  if (!found) throw new Error(`fixture bug: no rule "${kind}"`);
  return found;
}

function where(kind: RelationshipRuleKind, values: Record<string, string>): string {
  return combineFilters({ kind: "preset", preset: ruleFor(kind), values }).whereExpr;
}

const ONE = { people: "h1" };
const TWO = { people: "h1 h2" };
const L1 = "['h1']";
const L2 = "['h1', 'h2']";

describe("relationship rules", () => {
  it("have fixed ids, one per kind, all People rules in Relationships", () => {
    expect(relationshipRules.map((r) => r.id)).toEqual([
      "ancestors-of", "descendants-of", "parents-of", "children-of", "spouses-of", "siblings-of",
    ]);
    for (const r of relationshipRules) {
      expect(r.namespace).toBe("Person");
      expect(r.category).toBe("Relationships");
      expect(r.build).toBeTypeOf("function");
    }
  });

  describe("Ancestors of", () => {
    it("walks every generation when Generations is left empty", () => {
      expect(where("ancestors", ONE)).toBe(`(handle in ancestors(handle=${L1}))`);
    });

    it("passes generations and birth parents only", () => {
      expect(where("ancestors", { ...TWO, generations: "3", birthOnly: "true" })).toBe(
        `(handle in ancestors(handle=${L2}, generations=3, blood_only=True))`,
      );
    });

    it("adds the chosen people when asked", () => {
      expect(where("ancestors", { ...ONE, include: "true" })).toBe(
        `(handle in ancestors(handle=${L1}) or handle in ${L1})`,
      );
    });

    it("refuses fewer than one generation", () => {
      expect(() => where("ancestors", { ...ONE, generations: "0" })).toThrow(/must be at least 1/);
    });
  });

  describe("Descendants of", () => {
    it("walks down, with spouses as a family condition on the same call", () => {
      expect(where("descendants", { ...ONE, generations: "2" })).toBe(
        `(handle in descendants(handle=${L1}, generations=2))`,
      );
      expect(where("descendants", { ...ONE, withSpouses: "true" })).toBe(
        `(handle in descendants(handle=${L1}) or any(f.father in descendants(handle=${L1}) ` +
          `or f.mother in descendants(handle=${L1}) for f in families))`,
      );
    });
  });

  describe("Parents of and Children of", () => {
    it("are one generation", () => {
      expect(where("parents", { ...ONE, birthOnly: "true" })).toBe(
        `(handle in ancestors(handle=${L1}, generations=1, blood_only=True))`,
      );
      expect(where("children", { ...TWO, include: "true" })).toBe(
        `(handle in descendants(handle=${L2}, generations=1) or handle in ${L2})`,
      );
    });
  });

  describe("Spouses and partners of", () => {
    it("leaves out the chosen people unless both partners are chosen", () => {
      expect(where("spouses", TWO)).toBe(
        `((handle not in ${L2} and any(f.father in ${L2} or f.mother in ${L2} for f in families))` +
          ` or any(f.father in ${L2} and f.mother in ${L2} for f in families))`,
      );
    });

    it("adds the chosen people when asked", () => {
      expect(where("spouses", { ...ONE, include: "true" })).toBe(
        `(handle in ${L1} or any(f.father in ${L1} or f.mother in ${L1} for f in families))`,
      );
    });
  });

  describe("Brothers and sisters of", () => {
    it("means the same parents by default", () => {
      expect(where("siblings", ONE)).toBe(
        `((handle not in ${L1} and any(any(r.ref in ${L1} for r in f.child_ref_list) for f in parent_families))` +
          ` or any(len([r for r in f.child_ref_list if r.ref in ${L1}]) > 1 for f in parent_families))`,
      );
    });

    it("goes through either parent for half-brothers and sisters", () => {
      const parents = `ancestors(handle=${L1}, generations=1)`;
      expect(where("siblings", { ...ONE, half: "true", include: "true" })).toBe(
        `(handle in ${L1} or any(f.father in ${parents} or f.mother in ${parents} for f in parent_families))`,
      );
    });
  });

  describe("their people", () => {
    it("need at least one person", () => {
      expect(() => where("ancestors", {})).toThrow(/needs a value for "People"/);
      expect(() => where("ancestors", { people: "   " })).toThrow(/needs at least one person/);
    });

    it("drop repeats and keep the order given", () => {
      expect(where("spouses", { people: "h2 h1 h2", include: "true" })).toContain("handle in ['h2', 'h1']");
    });

    it("refuse anything that isn't a handle", () => {
      expect(() => where("ancestors", { people: "h1 x']) or (1" })).toThrow(FilterCombineError);
      expect(() => where("ancestors", { people: "h1 x']) or (1" })).toThrow(/isn't a person's handle/);
    });

    it("take handles from a Gramps XML import", () => {
      expect(where("parents", { people: "_a1b2c3" })).toContain("['_a1b2c3']");
    });

    it("stop at the server's limit on starting people", () => {
      const many = Array.from({ length: MAX_RULE_PEOPLE + 1 }, (_, i) => `h${i}`);
      expect(parsePeopleValue(many.slice(0, MAX_RULE_PEOPLE).join(" "))).toHaveLength(MAX_RULE_PEOPLE);
      expect(() => where("ancestors", { people: many.join(" ") })).toThrow(/at most 1,000 people, got 1,001/);
    });
  });

  it("refuse a flag that is neither on nor off", () => {
    expect(() => where("ancestors", { ...ONE, include: "yes" })).toThrow(/must be on or off/);
  });

  it("combine with other rules in a filter tree", () => {
    const tree = createEmptyTree("Person");
    tree.root.children.push(
      createRuleRow("descendants-of", { people: "h1" }),
      { ...createRuleRow("descendants-of", { people: "h2" }), negate: true },
    );
    expect(combineFilterTree(tree, relationshipRules).whereExpr).toBe(
      "((handle in descendants(handle=['h1'])) and not ((handle in descendants(handle=['h2']))))",
    );
  });
});

describe("optional and flag params outside relationship rules", () => {
  const template: GqlFilterPreset = {
    id: "t", label: "Template", category: "Properties", namespace: "Person", sourceRule: "",
    expr: "x == {n} or y == {f}", supported: true,
    params: [
      { name: "n", label: "Number", type: "integer", optional: true },
      { name: "f", label: "Flag", type: "flag" },
    ],
  };
  const node = (values: Record<string, string>): FilterNode => ({ kind: "preset", preset: template, values });

  it("splice a flag as True/False, unset meaning False", () => {
    expect(combineFilters(node({ n: "1", f: "true" })).whereExpr).toBe("(x == 1 or y == True)");
    expect(combineFilters(node({ n: "1" })).whereExpr).toBe("(x == 1 or y == False)");
  });

  it("still require an optional value in a plain template", () => {
    expect(() => combineFilters(node({ f: "true" }))).toThrow(/needs a value for "Number"/);
  });
});
