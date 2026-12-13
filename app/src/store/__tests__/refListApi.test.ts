import { beforeEach, describe, expect, it, vi } from "vitest";

const stored: { obj: Record<string, unknown> } = { obj: {} };
const updateObject = vi.fn(async (_t: string, _v: unknown, _h: string, data: Record<string, unknown>) => {
  stored.obj = data;
  return [];
});
vi.mock("../objectsApi", () => ({
  fetchPlainObject: vi.fn(async () => structuredClone(stored.obj)),
  updateObject: (...args: Parameters<typeof updateObject>) => updateObject(...args),
}));

import { updateRefListEntry } from "../refListApi";
import type { ViewConfig } from "../views";

const view = { key: "family", endpoint: "/families/query/" } as unknown as ViewConfig;

describe("updateRefListEntry", () => {
  beforeEach(() => {
    updateObject.mockClear();
    stored.obj = {
      handle: "F1",
      child_ref_list: [
        { _class: "ChildRef", ref: "C1", frel: "Birth", mrel: "Birth", citation_list: [] },
        { _class: "ChildRef", ref: "C2", frel: "Adopted", mrel: "Birth", citation_list: ["X"] },
      ],
    };
  });

  it("changes only the matching entry, keeping its other fields, in one PUT", async () => {
    await updateRefListEntry("tok", view, "F1", "child_ref_list", "C2", (e) => ({
      ...e, citation_list: [...(e.citation_list as string[]), "Y"],
    }));
    expect(updateObject).toHaveBeenCalledTimes(1);
    const list = stored.obj.child_ref_list as Record<string, unknown>[];
    expect(list[0]).toEqual({ _class: "ChildRef", ref: "C1", frel: "Birth", mrel: "Birth", citation_list: [] });
    expect(list[1]).toEqual({ _class: "ChildRef", ref: "C2", frel: "Adopted", mrel: "Birth", citation_list: ["X", "Y"] });
  });

  it("refuses when the entry is gone, without writing", async () => {
    await expect(updateRefListEntry("tok", view, "F1", "child_ref_list", "C9", (e) => e)).rejects.toThrow(/changed by someone else/);
    expect(updateObject).not.toHaveBeenCalled();
  });
});
