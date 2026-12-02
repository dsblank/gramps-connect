import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../objectDetail", () => ({
  endpointBaseFor: vi.fn(() => "/api/tags/"),
  fetchObjectExtended: vi.fn(async () => ({})),
  getBacklinks: vi.fn(() => ({ person: [{ handle: "P1" }, { handle: "P2" }], event: [{ handle: "E1" }] })),
}));
vi.mock("../objectsApi", () => ({ fetchPlainObject: vi.fn(async () => ({ _class: "Tag", handle: "OLD", name: "Todo" })) }));
vi.mock("../board/records", () => ({
  GRAMPS_CLASSES: ["Person", "Family", "Event", "Place", "Source", "Citation", "Repository", "Media", "Note"],
  loadRecords: vi.fn(async (cls: string, handles: string[]) => Object.fromEntries(handles.map((h) => [
    h,
    { _class: cls, handle: h, tag_list: h === "P2" ? ["OLD", "KEEP"] : ["OLD", "X"] },
  ]))),
}));
vi.mock("../transactionsApi", () => ({ postTransaction: vi.fn(async (items: unknown[]) => items) }));

import { postTransaction } from "../transactionsApi";
import { mergeTags } from "../mergeApi";

describe("mergeTags", () => {
  beforeEach(() => vi.mocked(postTransaction).mockClear());

  it("retags everything and deletes the old tag in one transaction", async () => {
    const written = await mergeTags("tok", "KEEP", "OLD");
    expect(postTransaction).toHaveBeenCalledTimes(1);
    const [items, options] = vi.mocked(postTransaction).mock.calls[0];
    expect(options).toEqual({ message: "Merge tag Todo" });
    expect(items.map((i) => [i.type, i._class, i.handle, (i.new as { tag_list?: string[] } | null)?.tag_list ?? null])).toEqual([
      ["update", "Person", "P1", ["X", "KEEP"]],
      ["update", "Person", "P2", ["KEEP"]],
      ["update", "Event", "E1", ["X", "KEEP"]],
      ["delete", "Tag", "OLD", null],
    ]);
    // Each record's old state is what was read, for the "unchanged" check.
    expect((items[0].old as { tag_list: string[] }).tag_list).toEqual(["OLD", "X"]);
    expect(written).toBe(items);
  });
});
