import { describe, expect, it } from "vitest";

import { relationshipRules, RELATIONSHIP_RULE_IDS, type RelationshipRuleKind } from "../../data/relationshipRules";
import { MAX_RULE_PEOPLE, parsePeopleValue, ruleStartToken } from "../../data/rulePeople";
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

    it("starts from a later generation when asked, 1 being the default", () => {
      expect(where("ancestors", { ...ONE, fromGeneration: "2", generations: "4" })).toBe(
        `(handle in ancestors(handle=${L1}, generations=4, min_generations=2))`,
      );
      expect(where("ancestors", { ...ONE, fromGeneration: "1" })).toBe(`(handle in ancestors(handle=${L1}))`);
    });

    it("refuses a From generation past Generations, as a rule mistake", () => {
      expect(() => where("ancestors", { ...ONE, fromGeneration: "3", generations: "2" })).toThrow(FilterCombineError);
      expect(() => where("ancestors", { ...ONE, fromGeneration: "3", generations: "2" })).toThrow(
        /"Ancestors of": From generation \(3\) is more than Generations \(2\)/,
      );
      expect(() => where("ancestors", { ...ONE, fromGeneration: "0" })).toThrow(/must be at least 1/);
    });
  });

  describe("Descendants of", () => {
    it("walks down, with spouses as part of the same call", () => {
      expect(where("descendants", { ...ONE, generations: "2" })).toBe(
        `(handle in descendants(handle=${L1}, generations=2))`,
      );
      expect(where("descendants", { ...ONE, withSpouses: "true", fromGeneration: "2" })).toBe(
        `(handle in descendants(handle=${L1}, min_generations=2, with_spouses=True))`,
      );
      expect(where("children", { ...ONE, withSpouses: "true" })).toBe(
        `(handle in descendants(handle=${L1}, generations=1, with_spouses=True))`,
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
    it("asks the server for the partners of every chosen person at once", () => {
      expect(where("spouses", TWO)).toBe(`(handle in spouses_of(handle=${L2}))`);
    });

    it("adds the chosen people when asked", () => {
      expect(where("spouses", { ...ONE, include: "true" })).toBe(
        `(handle in spouses_of(handle=${L1}) or handle in ${L1})`,
      );
    });
  });

  describe("Brothers and sisters of", () => {
    it("means the same parents by default", () => {
      expect(where("siblings", ONE)).toBe(`(handle in siblings_of(handle=${L1}))`);
    });

    it("asks for half-brothers and sisters when ticked", () => {
      expect(where("siblings", { ...ONE, half: "true", include: "true" })).toBe(
        `(handle in siblings_of(handle=${L1}, half=True) or handle in ${L1})`,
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

    it("can be the home person or the bookmarked people, by name", () => {
      expect(where("parents", { people: "Env.HOME_PERSON" })).toBe(
        "(handle in ancestors(handle=Env.HOME_PERSON, generations=1))",
      );
      expect(where("siblings", { people: "Env.BOOKMARKED_PEOPLE", half: "true" })).toBe(
        "(handle in siblings_of(handle=Env.BOOKMARKED_PEOPLE, half=True))",
      );
    });

    it("start once from the chosen people and once from each group", () => {
      expect(where("spouses", { people: "h1 Env.BOOKMARKED_PEOPLE h2 Env.HOME_PERSON", include: "true" })).toBe(
        "(handle in spouses_of(handle=['h1', 'h2']) or handle in ['h1', 'h2']" +
          " or handle in spouses_of(handle=Env.HOME_PERSON) or handle == Env.HOME_PERSON" +
          " or handle in spouses_of(handle=Env.BOOKMARKED_PEOPLE) or handle in Env.BOOKMARKED_PEOPLE)",
      );
    });

    it("can be the people another relationship rule finds, worked out each time", () => {
      const grandparents = ruleStartToken("ancestors-of", {
        people: "Env.BOOKMARKED_PEOPLE", generations: "2", fromGeneration: "2",
      });
      const auntsAndUncles = ruleStartToken("children-of", { people: grandparents });
      expect(where("children", { people: auntsAndUncles })).toBe(
        "(handle in descendants(handle=descendants(handle=ancestors(handle=Env.BOOKMARKED_PEOPLE, generations=2, min_generations=2)," +
          " generations=1), generations=1))",
      );
      expect(where("spouses", { people: `h1 ${grandparents}`, include: "true" })).toBe(
        "(handle in spouses_of(handle=['h1']) or handle in ['h1']" +
          " or handle in spouses_of(handle=ancestors(handle=Env.BOOKMARKED_PEOPLE, generations=2, min_generations=2))" +
          " or handle in ancestors(handle=Env.BOOKMARKED_PEOPLE, generations=2, min_generations=2))",
      );
    });

    it("refuse a starting rule that isn't one call", () => {
      expect(() => where("children", { people: ruleStartToken("ancestors-of", { people: "h1", include: "true" }) }))
        .toThrow(/can't have "Include these people" ticked/);
      expect(() => where("children", { people: ruleStartToken("ancestors-of", { people: "h1 Env.HOME_PERSON" }) }))
        .toThrow(/must start from one group/);
      expect(() => where("children", { people: ruleStartToken("females", { people: "h1" }) }))
        .toThrow(/isn't a relationship rule/);
      expect(() => where("children", { people: "rule:%7Bnot-json" })).toThrow(/a rule that can't be read/);
      expect(() => where("children", { people: ruleStartToken("ancestors-of", { people: "h1", generations: "1) or (1" }) }))
        .toThrow(/can't be used/);
    });

    it("don't count a group toward the limit on chosen people", () => {
      const most = Array.from({ length: MAX_RULE_PEOPLE }, (_, i) => `h${i}`);
      expect(parsePeopleValue([...most, "Env.BOOKMARKED_PEOPLE"].join(" "))).toHaveLength(MAX_RULE_PEOPLE + 1);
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
