import { beforeEach, describe, expect, it, vi } from "vitest";

const createObjects = vi.fn(async () => []);
const fetchPlainObject = vi.fn();
const setRefField = vi.fn(async () => {});
const attachRefListEntry = vi.fn(async () => {});
const detachRefListEntry = vi.fn(async () => {});

vi.mock("../objectsApi", () => ({
  createHandle: () => "NEWFAM",
  createObjects: (...a: unknown[]) => createObjects(...(a as [])),
  fetchPlainObject: (...a: unknown[]) => fetchPlainObject(...(a as [])),
}));
vi.mock("../refListApi", () => ({
  setRefField: (...a: unknown[]) => setRefField(...(a as [])),
  attachRefListEntry: (...a: unknown[]) => attachRefListEntry(...(a as [])),
  detachRefListEntry: (...a: unknown[]) => detachRefListEntry(...(a as [])),
}));

import { addChild, addParent, addPartner, coupleSlots, removeChild, FEMALE, MALE } from "../familyLinks";

const CHILD_REF = { _class: "ChildRef", ref: "KID", frel: "Birth", mrel: "Birth" };

beforeEach(() => vi.clearAllMocks());

describe("familyLinks", () => {
  it("a first parent makes one new family holding parent and child", async () => {
    await addParent("tok", "KID", "mother", "MUM");
    expect(createObjects).toHaveBeenCalledWith("tok", [
      { _class: "Family", handle: "NEWFAM", mother_handle: "MUM", child_ref_list: [CHILD_REF] },
    ]);
  });

  it("the other parent fills the family the child is already in", async () => {
    await addParent("tok", "KID", "father", "DAD", "FAM1");
    expect(createObjects).not.toHaveBeenCalled();
    expect(setRefField.mock.calls[0]).toEqual(["tok", expect.objectContaining({ key: "family" }), "FAM1", "father_handle", "DAD"]);
  });

  it("couple slots go by gender, either side", () => {
    expect(coupleSlots("ME", FEMALE, "P", MALE)).toEqual({ father_handle: "P", mother_handle: "ME" });
    expect(coupleSlots("ME", MALE, "P", FEMALE)).toEqual({ father_handle: "ME", mother_handle: "P" });
    expect(coupleSlots("ME", 2, "P", MALE)).toEqual({ father_handle: "P", mother_handle: "ME" });
    expect(coupleSlots("ME", 2, "P", 2)).toEqual({ father_handle: "ME", mother_handle: "P" });
  });

  it("a partner makes a new family from the partner's own gender", async () => {
    fetchPlainObject.mockResolvedValue({ gender: MALE });
    await addPartner("tok", "ME", FEMALE, "P");
    expect(createObjects).toHaveBeenCalledWith("tok", [
      { _class: "Family", handle: "NEWFAM", father_handle: "P", mother_handle: "ME" },
    ]);
  });

  it("a child joins the chosen family, or a new one with this parent", async () => {
    await addChild("tok", "KID", "FAM1", "ME", FEMALE);
    expect(attachRefListEntry.mock.calls[0].slice(2)).toEqual(["FAM1", "child_ref_list", CHILD_REF]);
    await addChild("tok", "KID", null, "ME", FEMALE);
    expect(createObjects).toHaveBeenCalledWith("tok", [
      { _class: "Family", handle: "NEWFAM", mother_handle: "ME", child_ref_list: [CHILD_REF] },
    ]);
  });

  it("removing takes the child out of the family's children only", async () => {
    await removeChild("tok", "KID", "FAM1");
    expect(detachRefListEntry.mock.calls[0].slice(2)).toEqual(["FAM1", "child_ref_list", "KID"]);
  });
});
