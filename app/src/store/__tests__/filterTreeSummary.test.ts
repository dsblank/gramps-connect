import { describe, expect, it } from "vitest";

import { gqlFilterPresets } from "../../data/gqlFilterPresets";
import { summarizeFilterTree } from "../filterTreeSummary";
import {
  addRuleRow, createEmptyTree, createRuleGroup, toggleNegate,
} from "../goqlFilterTree";

describe("summarizeFilterTree", () => {
  it("is empty for an empty tree", () => {
    expect(summarizeFilterTree(createEmptyTree("Person"), gqlFilterPresets)).toBe("");
  });

  it("shows a single rule with no connector/parens", () => {
    const empty = createEmptyTree("Person");
    const tree = addRuleRow(empty, empty.root.id, "females");
    expect(summarizeFilterTree(tree, gqlFilterPresets)).toBe("Females");
  });

  it("joins two rules in the root rule group with AND, no extra parens at the top", () => {
    let tree = createEmptyTree("Person");
    tree = addRuleRow(tree, tree.root.id, "females");
    tree = addRuleRow(tree, tree.root.id, "has-media");
    expect(summarizeFilterTree(tree, gqlFilterPresets)).toBe("(Females AND People with media)");
  });

  it("prefixes a negated rule with NOT", () => {
    let tree = createEmptyTree("Person");
    tree = addRuleRow(tree, tree.root.id, "males");
    const rowId = tree.root.children[0].id;
    tree = toggleNegate(tree, rowId);
    expect(summarizeFilterTree(tree, gqlFilterPresets)).toBe("NOT Males");
  });

  it("wraps a nested OR rule group and negates it as a whole", () => {
    let tree = createEmptyTree("Person");
    tree = addRuleRow(tree, tree.root.id, "females");
    const orGroup = createRuleGroup("or", []);
    tree = { ...tree, root: { ...tree.root, children: [...tree.root.children, orGroup] } };
    tree = addRuleRow(tree, orGroup.id, "has-media");
    tree = addRuleRow(tree, orGroup.id, "has-notes");
    tree = toggleNegate(tree, orGroup.id);
    expect(summarizeFilterTree(tree, gqlFilterPresets)).toBe(
      "(Females AND NOT (People with media OR People having notes))",
    );
  });

  it("labels a stale/unknown preset id as \"Unknown rule\" rather than throwing", () => {
    let tree = createEmptyTree("Person");
    tree = addRuleRow(tree, tree.root.id, "no-such-preset");
    expect(summarizeFilterTree(tree, gqlFilterPresets)).toBe("Unknown rule");
  });
});

describe("summarizeFilterTree with Relationships rules", () => {
  const names: Record<string, string> = { h1: "Thomas Hale", h2: "Mary Hale" };
  const labelOf = (h: string) => names[h];

  async function summarize(values: Record<string, string>, presetId = "descendants-of", withNames = true) {
    const { relationshipRules } = await import("../../data/relationshipRules");
    const { createRuleRow } = await import("../goqlFilterTree");
    const tree = createEmptyTree("Person");
    tree.root.children.push(createRuleRow(presetId, values));
    return summarizeFilterTree(tree, relationshipRules, withNames ? labelOf : undefined);
  }

  it("reads as one phrase, with the options that are on", async () => {
    expect(await summarize({ people: "h1 h2 h3", generations: "3", withSpouses: "true", include: "false" }))
      .toBe("Descendants of Thomas Hale and 2 others, 3 generations, with their spouses");
  });

  it("says which generation a walk starts from", async () => {
    expect(await summarize({ people: "h1", generations: "4", fromGeneration: "2" }, "ancestors-of"))
      .toBe("Ancestors of Thomas Hale, 4 generations, from generation 2");
  });

  it("names two people, and leaves out an empty optional value", async () => {
    expect(await summarize({ people: "h1 h2" }, "ancestors-of")).toBe("Ancestors of Thomas Hale and Mary Hale");
  });

  it("counts people whose names aren't known yet", async () => {
    expect(await summarize({ people: "h1 h2 h3" }, "parents-of", false)).toBe("Parents of 3 people");
    expect(await summarize({ people: "h9" }, "parents-of")).toBe("Parents of 1 person");
  });

  it("lists every handle a tree's people values hold", async () => {
    const { relationshipRules } = await import("../../data/relationshipRules");
    const { createRuleRow } = await import("../goqlFilterTree");
    const { peopleInTree } = await import("../filterTreeSummary");
    const tree = createEmptyTree("Person");
    const group = createRuleGroup("or", [createRuleRow("spouses-of", { people: "h2 h3" })]);
    tree.root.children.push(createRuleRow("descendants-of", { people: "h1 h2" }), group);
    expect(peopleInTree(tree, relationshipRules)).toEqual(["h1", "h2", "h3"]);
  });
});
