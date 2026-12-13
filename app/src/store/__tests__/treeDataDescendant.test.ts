import { describe, expect, it } from "vitest";

import { buildAncestorTree, buildDescendantTree, type TreePersonRaw } from "../treeData";

/** A person (P) with two children in one family: one by birth (Birth), one
 * adopted (Adopted) -- the case that used to reach the UI with no relation
 * data at all, since descendantNode read frel/mrel only to decide whether
 * to include a child and then discarded it. */
function buildFixture(): TreePersonRaw[] {
  const fam = {
    handle: "fam1", father_handle: "P", mother_handle: undefined,
    child_ref_list: [
      { ref: "BIRTH_CHILD", frel: "Birth" },
      { ref: "ADOPTED_CHILD", frel: "Adopted" },
    ],
  };
  const parent: TreePersonRaw = { handle: "P", gramps_id: "P", gender: 1, extended: { families: [fam] } };
  const birthChild: TreePersonRaw = { handle: "BIRTH_CHILD", gramps_id: "BIRTH_CHILD", gender: 0 };
  const adoptedChild: TreePersonRaw = { handle: "ADOPTED_CHILD", gramps_id: "ADOPTED_CHILD", gender: 0 };
  return [parent, birthChild, adoptedChild];
}

describe("buildDescendantTree", () => {
  it("carries each child's own frel/mrel onto the resulting TreeNode, with listings kept as notes", () => {
    const data = buildFixture();
    const tree = buildDescendantTree(data, "P", 1, new Set(), new Set(), "note");
    const adopted = tree.children?.find((c) => c.person?.handle === "ADOPTED_CHILD");
    const birth = tree.children?.find((c) => c.person?.handle === "BIRTH_CHILD");
    expect(adopted?.frel).toBe("Adopted");
    expect(birth?.frel).toBe("Birth");
  });

  it("keeps adopted children, marking the link with linkRel (the Tree chart's dashed line)", () => {
    const data = buildFixture();
    const tree = buildDescendantTree(data, "P", 1);
    expect(tree.children?.map((c) => [c.person?.handle, c.linkRel])).toEqual([["BIRTH_CHILD", undefined], ["ADOPTED_CHILD", "Adopted"]]);
  });

  // Issue #179: Mary's son Richard is listed with his birth father James
  // (Birth/Birth) and again with John, who adopted him (Adopted/Birth).
  const f0 = { handle: "F0", father_handle: "JOHN", mother_handle: "MARY", child_ref_list: [{ ref: "RICH", frel: "Adopted", mrel: "Birth" }] };
  const f1 = { handle: "F1", father_handle: "JAMES", mother_handle: "MARY", child_ref_list: [{ ref: "RICH", frel: "Birth", mrel: "Birth" }] };
  const issue179: TreePersonRaw[] = [
    { handle: "MARY", gramps_id: "MARY", gender: 0, extended: { families: [f0, f1] } },
    { handle: "JOHN", gramps_id: "JOHN", gender: 1, extended: { families: [f0] } },
    { handle: "JAMES", gramps_id: "JAMES", gender: 1, extended: { families: [f1] } },
    {
      handle: "RICH", gramps_id: "RICH", gender: 1,
      extended: { primary_parent_family: { father_handle: "JOHN", mother_handle: "MARY" }, parent_family_list: [f1, f0] },
    },
  ];

  it("shows a child listed in two of the mother's families once in the Tree chart, under the birth family", () => {
    const tree = buildDescendantTree(issue179, "MARY", 1);
    expect(tree.children?.map((c) => [c.person?.handle, c.familyHandle, c.linkRel])).toEqual([["RICH", "F1", undefined]]);
  });

  it("shows an adoptive father's child, with a non-birth link", () => {
    const tree = buildDescendantTree(issue179, "JOHN", 1);
    expect(tree.children?.map((c) => [c.person?.handle, c.linkRel])).toEqual([["RICH", "Adopted"]]);
  });

  it("shows a child listed in two of a remarried parent's families once, under the birth family", () => {
    // G's first wife W1 is C's mother; G remarried W2, and C is listed in
    // that family too (Birth to G, Stepchild to W2) -- issue #114.
    const f2 = { handle: "F2", father_handle: "G", mother_handle: "W2", child_ref_list: [{ ref: "C", frel: "Birth", mrel: "Stepchild" }] };
    const f1 = { handle: "F1", father_handle: "G", mother_handle: "W1", child_ref_list: [{ ref: "C", frel: "Birth", mrel: "Birth" }] };
    const g: TreePersonRaw = { handle: "G", gramps_id: "G", gender: 1, extended: { families: [f2, f1] } };
    const c: TreePersonRaw = {
      handle: "C", gramps_id: "C", gender: 1,
      extended: { primary_parent_family: { father_handle: "G", mother_handle: "W2" }, families: [{ handle: "F3", father_handle: "C", child_ref_list: [{ ref: "GC", frel: "Birth" }] }] },
    };
    const gc: TreePersonRaw = { handle: "GC", gramps_id: "GC", gender: 0 };
    const tree = buildDescendantTree([g, c, gc], "G", 2, new Set(), new Set(), "note");
    const shown = tree.children?.filter((n) => !n.listedElsewhere) ?? [];
    const notes = tree.children?.filter((n) => n.listedElsewhere) ?? [];
    expect(shown.map((n) => [n.person?.handle, n.familyHandle])).toEqual([["C", "F1"]]);
    expect(shown[0].children?.map((n) => n.person?.handle)).toEqual(["GC"]);
    expect(notes.map((n) => [n.person?.handle, n.familyHandle, n.mrel])).toEqual([["C", "F2", "Stepchild"]]);
    expect(notes[0].children).toBeUndefined();
  });
});

describe("buildAncestorTree", () => {
  it("marks a non-birth link to a parent in the primary family with linkRel", () => {
    const fam = { handle: "F0", father_handle: "JOHN", mother_handle: "MARY", child_ref_list: [{ ref: "RICH", frel: "Adopted", mrel: "Birth" }] };
    const data: TreePersonRaw[] = [
      { handle: "RICH", gramps_id: "RICH", gender: 1, extended: { primary_parent_family: { father_handle: "JOHN", mother_handle: "MARY" }, parent_family_list: [fam] } },
      { handle: "JOHN", gramps_id: "JOHN", gender: 1 },
      { handle: "MARY", gramps_id: "MARY", gender: 0 },
    ];
    const tree = buildAncestorTree(data, "RICH", 1);
    expect(tree.children?.map((c) => [c.person?.handle, c.linkRel])).toEqual([["JOHN", "Adopted"], ["MARY", undefined]]);
  });
});
