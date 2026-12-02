import { describe, expect, it } from "vitest";
import { collapseChanges, historyToItems } from "../mergeUndo";
import type { TransactionItem } from "../transactionsApi";

const item = (type: TransactionItem["type"], handle: string, old: unknown, next: unknown, cls = "Place"): TransactionItem =>
  ({ type, _class: cls, handle, old, new: next });

describe("collapseChanges", () => {
  it("joins a record's changes from its first before-state to its last after-state", () => {
    const out = collapseChanges([
      item("update", "A", { v: 1 }, { v: 2 }),
      item("update", "E", { place: "B" }, { place: "A" }, "Event"),
      item("update", "A", { v: 2 }, { v: 3 }),
      item("delete", "B", { v: "b" }, null),
    ]);
    expect(out).toEqual([
      item("update", "A", { v: 1 }, { v: 3 }),
      item("update", "E", { place: "B" }, { place: "A" }, "Event"),
      item("delete", "B", { v: "b" }, null),
    ]);
  });

  it("keeps an add an add, a delete a delete, and drops add-then-delete", () => {
    expect(collapseChanges([item("add", "N", null, { v: 1 }), item("update", "N", { v: 1 }, { v: 2 })]))
      .toEqual([item("add", "N", null, { v: 2 })]);
    expect(collapseChanges([item("update", "D", { v: 1 }, { v: 2 }), item("delete", "D", { v: 2 }, null)]))
      .toEqual([item("delete", "D", { v: 1 }, null)]);
    expect(collapseChanges([item("add", "T", null, { v: 1 }), item("delete", "T", { v: 1 }, null)])).toEqual([]);
  });

  it("tells records of different types with the same handle apart", () => {
    expect(collapseChanges([item("update", "X", 1, 2, "Place"), item("update", "X", 1, 2, "Event")])).toHaveLength(2);
  });
});

describe("historyToItems", () => {
  it("reads a History entry's changes, leaving out references", () => {
    const items = historyToItems({
      id: 7,
      changes: [
        { obj_class: "Place", obj_handle: "A", trans_type: 1, old_data: { v: 1 }, new_data: { v: 2 } },
        { obj_class: "7", obj_handle: "A", trans_type: 0 },
        { obj_class: "Place", obj_handle: "B", trans_type: 2, old_data: { v: "b" }, new_data: null },
      ],
    });
    expect(items).toEqual([item("update", "A", { v: 1 }, { v: 2 }), item("delete", "B", { v: "b" }, null)]);
  });
});
