import { beforeEach, describe, expect, it, vi } from "vitest";

const current: Record<string, Record<string, unknown>> = {};
const backlinks: Record<string, Record<string, string[]>> = {};

vi.mock("../board/records", () => ({
  GRAMPS_CLASSES: ["Person", "Family", "Event", "Place", "Source", "Citation", "Repository", "Media", "Note"],
  NAMESPACE: { Person: "people", Family: "families", Place: "places" },
  loadRecords: vi.fn(async (_cls: string, handles: string[]) =>
    Object.fromEntries(handles.filter((h) => current[h]).map((h) => [h, current[h]]))),
}));
vi.mock("../../auth/auth", () => ({ getToken: async () => "tok", getTreeId: () => null, getCurrentUsername: () => null }));
vi.mock("../apiFetch", () => ({
  apiFetch: vi.fn(async (url: string) => {
    const handle = decodeURIComponent(url.split("/").pop()!.split("?")[0]);
    return { ok: true, json: async () => ({ backlinks: backlinks[handle] ?? {} }) };
  }),
}));

import { checkHistoryUndo, recordLabel, stillAsLeft, type HistoryUndo } from "../historyUndo";
import type { TransactionItem } from "../transactionsApi";

const undoOf = (items: TransactionItem[]): HistoryUndo => ({ id: 7, description: "Test", timestamp: 0, user: null, items });

describe("stillAsLeft", () => {
  it("compares the data the change left, not the change stamp", () => {
    const left = { _class: "Place", change: 2, title: "London", placeref_list: [{ ref: "E", date: { year: 1 } }] };
    const item: TransactionItem = { type: "update", _class: "Place", handle: "A", old: { change: 1 }, new: left };
    expect(stillAsLeft(item, { change: 9, title: "London", placeref_list: [{ ref: "E", date: { year: 1 } }] })).toBe(true);
    expect(stillAsLeft(item, { change: 2, title: "London!", placeref_list: [{ ref: "E", date: { year: 1 } }] })).toBe(false);
    expect(stillAsLeft(item, { change: 2, title: "London", placeref_list: [] })).toBe(false);
    expect(stillAsLeft(item, undefined)).toBe(false);
  });

  it("wants a deleted record still gone", () => {
    const item: TransactionItem = { type: "delete", _class: "Place", handle: "A", old: { change: 1 }, new: null };
    expect(stillAsLeft(item, undefined)).toBe(true);
    expect(stillAsLeft(item, { change: 5 })).toBe(false);
  });
});

describe("recordLabel", () => {
  it("uses the ID and name, title or description", () => {
    expect(recordLabel({ _class: "Place", handle: "h" }, { gramps_id: "P1", name: { value: "London" } })).toBe("[P1] London");
    expect(recordLabel({ _class: "Tag", handle: "h" }, { name: "ToDo" })).toBe("ToDo");
    expect(recordLabel({ _class: "Event", handle: "h" }, { gramps_id: "E2", desc: "Birth" })).toBe("[E2] Birth");
    expect(recordLabel({ _class: "Note", handle: "abcdefghij" }, {})).toBe("Note abcdefgh");
  });
});

describe("checkHistoryUndo", () => {
  beforeEach(() => {
    for (const k of Object.keys(current)) delete current[k];
    for (const k of Object.keys(backlinks)) delete backlinks[k];
  });

  it("allows an older change whose records nothing has touched since", async () => {
    current.A = { handle: "A", change: 5, title: "x" };
    const undo = undoOf([{ type: "update", _class: "Place", handle: "A", old: { change: 1 }, new: { change: 2, title: "x" } }]);
    expect(await checkHistoryUndo("tok", undo)).toBeNull();
  });

  it("names records changed after it", async () => {
    current.A = { handle: "A", change: 9, gramps_id: "P1", name: { value: "London" }, title: "later" };
    current.B = { handle: "B", change: 2, title: "x" };
    const undo = undoOf([
      { type: "update", _class: "Place", handle: "A", old: { change: 1 }, new: { change: 2, title: "x" } },
      { type: "update", _class: "Place", handle: "B", old: { change: 1 }, new: { change: 2, title: "x" } },
    ]);
    expect(await checkHistoryUndo("tok", undo)).toEqual({ kind: "changed-since", records: ["[P1] London"] });
  });

  it("refuses to undo an add that later records point at", async () => {
    current.I1 = { handle: "I1", change: 2, gramps_id: "I0001" };
    current.F1 = { handle: "F1", change: 5, gramps_id: "F0001" };
    backlinks.I1 = { family: ["F1"] };
    const undo = undoOf([{ type: "add", _class: "Person", handle: "I1", old: null, new: { change: 2, gramps_id: "I0001" } }]);
    expect(await checkHistoryUndo("tok", undo)).toEqual({ kind: "linked", records: ["[I0001]"], linkedFrom: ["[F0001]"], more: 0 });
  });

  it("allows it when the links come from the same change", async () => {
    current.I1 = { handle: "I1", change: 2 };
    current.F1 = { handle: "F1", change: 2 };
    backlinks.I1 = { family: ["F1"] };
    const undo = undoOf([
      { type: "add", _class: "Person", handle: "I1", old: null, new: { change: 2 } },
      { type: "update", _class: "Family", handle: "F1", old: { change: 1 }, new: { change: 2 } },
    ]);
    expect(await checkHistoryUndo("tok", undo)).toBeNull();
  });
});
