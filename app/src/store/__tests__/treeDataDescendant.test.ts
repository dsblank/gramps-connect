import { describe, expect, it } from "vitest";

import { buildDescendantTree, type TreePersonRaw } from "../treeData";

/** A person (P) with two children in one family: one by birth (Birth), one
 * adopted (Adopted) -- the case that used to reach the UI with no relation
 * data at all, since descendantNode read frel/mrel only to decide whether
 * to include a child (relaxed mode keeps everyone) and then discarded it. */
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
  it("carries each child's own frel/mrel onto the resulting TreeNode, in relaxed mode", () => {
    const data = buildFixture();
    const tree = buildDescendantTree(data, "P", 1, new Set(), new Set(), "all");
    const adopted = tree.children?.find((c) => c.person?.handle === "ADOPTED_CHILD");
    const birth = tree.children?.find((c) => c.person?.handle === "BIRTH_CHILD");
    expect(adopted?.frel).toBe("Adopted");
    expect(birth?.frel).toBe("Birth");
  });

  it("still drops non-Birth children outside relaxed mode (box-tree's own behavior, unchanged)", () => {
    const data = buildFixture();
    const tree = buildDescendantTree(data, "P", 1);
    expect(tree.children?.map((c) => c.person?.handle)).toEqual(["BIRTH_CHILD"]);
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
    const tree = buildDescendantTree([g, c, gc], "G", 2, new Set(), new Set(), "all");
    const shown = tree.children?.filter((n) => !n.listedElsewhere) ?? [];
    const notes = tree.children?.filter((n) => n.listedElsewhere) ?? [];
    expect(shown.map((n) => [n.person?.handle, n.familyHandle])).toEqual([["C", "F1"]]);
    expect(shown[0].children?.map((n) => n.person?.handle)).toEqual(["GC"]);
    expect(notes.map((n) => [n.person?.handle, n.familyHandle, n.mrel])).toEqual([["C", "F2", "Stepchild"]]);
    expect(notes[0].children).toBeUndefined();
  });
});
