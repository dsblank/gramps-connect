import { beforeEach, describe, expect, it, vi } from "vitest";

/** The server: what exists, and each deleted record's last data. */
const server = vi.hoisted(() => ({
  records: {} as Record<string, Record<string, unknown>>,
  deleted: {} as Record<string, Record<string, unknown>>,
  history: [] as { id: number }[],
  urls: [] as string[],
}));
vi.mock("../../auth/auth", () => ({ getToken: async () => "tok", getTreeId: () => null, getCurrentUsername: () => null }));
vi.mock("../apiFetch", () => ({
  apiFetch: async (url: string, init: RequestInit = {}) => {
    server.urls.push(url);
    const objects = /history\/objects\/\w+\/([^?]+)/.exec(url);
    if (objects) return Response.json(server.deleted[objects[1]] ? [{ old_data: server.deleted[objects[1]] }] : []);
    if (url.includes("/query/")) {
      const where = String(JSON.parse(String(init.body)).where_expr);
      const [, field, list] = /^(\w+) in (.*)$/.exec(where)!;
      const values = JSON.parse(list) as string[];
      return Response.json({ items: Object.values(server.records).filter((r) => values.includes(String(r[field]))) });
    }
    if (url.includes("/history/?")) {
      const q = new URL(url, "http://x").searchParams;
      const before = Number(q.get("before_id") ?? Infinity);
      return Response.json(server.history.filter((tx) => tx.id < before).slice(0, Number(q.get("pagesize"))));
    }
    return Response.json({ backlinks: {} });
  },
}));

vi.mock("../grampsIds", () => ({
  assignGrampsIds: async (_t: string, objects: object[]) => ({ objects: objects.map((o, i) => ({ ...o, gramps_id: `I${10 + i}` })), assigned: objects.length }),
}));

import type { HistoryUndo } from "../historyUndo";
import { linksIn } from "../recordLinks";
import { planRestore, rebase } from "../restore";
import type { TransactionItem } from "../transactionsApi";
import { nameDeleted, newTrashScan, readTransactions, scanFurther } from "../trash";

const change = (obj_class: string, obj_handle: string, trans_type: number) => ({ obj_class, obj_handle, trans_type });
const tx = (id: number, description: string, ...changes: ReturnType<typeof change>[]) => ({ id, timestamp: id, description, changes });
const undoOf = (...items: TransactionItem[]): HistoryUndo => ({ id: 1, description: "Delete Person", timestamp: 0, user: null, items });

beforeEach(() => {
  server.records = {};
  server.deleted = {};
  server.history = [];
  server.urls = [];
});

describe("reading the history for deletes", () => {
  it("lists what is still deleted, with the record the delete was about first", () => {
    const scan = readTransactions(newTrashScan(), [
      tx(9, "Restore", change("Person", "P1", 0)),
      tx(8, "Delete Source", change("7", "x", 2), change("Citation", "C1", 2), change("Event", "E1", 1), change("Source", "S1", 2)),
      tx(7, "Delete Person", change("Person", "P1", 2)),
      tx(6, "Board", change("Note", "N1", 0), change("Note", "N1", 2)),
      tx(5, "Edit", change("Person", "P2", 1)),
    ], true);
    expect(scan.entries.map((e) => [e.id, e.records.map((r) => r.handle)])).toEqual([[8, ["S1", "C1"]]]);
  });

  it("lists a record deleted, restored and deleted again once, across pages", () => {
    const first = readTransactions(newTrashScan(), [tx(9, "Delete Person", change("Person", "P1", 2)), tx(8, "Undo", change("Person", "P1", 0))], false);
    const next = readTransactions(first, [tx(7, "Delete Person", change("Person", "P1", 2))], true);
    expect(next.entries.map((e) => e.id)).toEqual([9]);
    expect(next.beforeId).toBe(7);
  });

  it("stops after enough deletes, and at a limit when there are few", async () => {
    server.history = Array.from({ length: 1500 }, (_, i) => tx(1500 - i, "Edit", change("Person", `P${i}`, i < 100 ? 2 : 1)));
    const first = await scanFurther("tok", newTrashScan());
    expect(first.entries).toHaveLength(100);
    expect(server.urls).toHaveLength(1);
    const next = await scanFurther("tok", first);
    expect(server.urls).toHaveLength(11);
    expect(next.done).toBe(false);
    expect((await scanFurther("tok", next)).done).toBe(true);
  });
});

describe("nameDeleted", () => {
  it("reads names out of the stored form", async () => {
    server.records.S1 = { handle: "S1", title: "Parish register" };
    expect(await nameDeleted("Citation", { gramps_id: "C1", page: "p. 3", source_handle: "S1" })).toEqual({ type: "citation", name: "[C1] Parish register, p. 3" });
    expect((await nameDeleted("Event", { gramps_id: "E1", type: { _class: "EventType", value: 12, string: "" }, description: "" })).name).toBe("[E1] Birth");
    expect(await nameDeleted("Note", { type: { value: 0, string: "story" }, text: { string: '{"title":"Our farm"}' } })).toEqual({ type: "story", name: "Our farm" });
    expect((await nameDeleted("Note", { type: { value: 0, string: "topic-message" }, text: { string: "abc\nanna: Hello" } })).name).toBe("Hello");
  });
});

describe("linksIn", () => {
  it("finds links at any depth", () => {
    expect([...linksIn({
      event_ref_list: [{ _class: "EventRef", ref: "E1", citation_list: ["C1"] }],
      parent_family_list: ["F1"], tag_list: ["T1"], source_handle: "S1", father_handle: null, place: "",
    })].sort()).toEqual(["Citation:C1", "Event:E1", "Family:F1", "Source:S1", "Tag:T1"]);
  });
});

const child = (ref: string, extra = {}) => ({ _class: "ChildRef", ref, ...extra });
const family = (extra: Record<string, unknown>) => ({ _class: "Family", handle: "F1", gramps_id: "F0001", father_handle: null, private: false, child_ref_list: [], ...extra });
const update = (old: unknown, next: unknown): TransactionItem => ({ type: "update", _class: "Family", handle: "F1", old, new: next });

describe("rebase", () => {
  it("puts the link back and keeps what changed since", () => {
    const item = update(family({ father_handle: "P1", child_ref_list: [child("A"), child("B")] }), family({ father_handle: "P1", child_ref_list: [child("B")] }));
    const now = family({ father_handle: "P2", child_ref_list: [child("B"), child("C")] });
    expect(rebase(item, now)).toMatchObject({ new: now, old: { father_handle: "P2", child_ref_list: [child("A"), child("B"), child("C")] } });
  });

  it("puts a citation back inside a reference that is still the same", () => {
    const item = update(family({ child_ref_list: [child("A", { citation_list: ["C1"] })] }), family({ child_ref_list: [child("A", { citation_list: [] })] }));
    expect(rebase(item, family({ private: true, child_ref_list: [child("A", { citation_list: [] })] }))!.old)
      .toMatchObject({ private: true, child_ref_list: [child("A", { citation_list: ["C1"] })] });
    expect(rebase(item, family({ child_ref_list: [child("Z", { citation_list: [] })] }))).toBeNull();
  });

  it("gives up when the place is taken, or the record is gone", () => {
    const item = update(family({ father_handle: "P1" }), family({ father_handle: null }));
    expect(rebase(item, family({ father_handle: "P2" }))).toBeNull();
    expect(rebase(item, undefined)).toBeNull();
  });
});

describe("planRestore", () => {
  const person: TransactionItem = { type: "delete", _class: "Person", handle: "P1", old: { handle: "P1", gramps_id: "I1", family_list: ["F1"] }, new: null };
  const lostFather = update(family({ father_handle: "P1" }), family({ father_handle: null }));

  it("restores a father into a family that gained a child since", async () => {
    server.records.F1 = family({ child_ref_list: [child("C")] });
    const plan = await planRestore("tok", undoOf(person, lostFather));
    expect(plan.block).toBeNull();
    expect(plan.kept).toEqual(["[F0001]"]);
    expect(plan.undo.items[1].old).toMatchObject({ father_handle: "P1", child_ref_list: [child("C")] });
  });

  it("refuses when the family has another father now", async () => {
    server.records.F1 = family({ father_handle: "P2" });
    expect((await planRestore("tok", undoOf(person, lostFather))).block).toMatchObject({ kind: "changed-since" });
  });

  it("names a record it links to that was deleted later, but not one lost before", async () => {
    const citation: TransactionItem = { type: "delete", _class: "Citation", handle: "C1", old: { handle: "C1", source_handle: "S1", note_list: ["N0"] }, new: null };
    server.deleted.S1 = { gramps_id: "S0001", title: "Parish register" };
    expect((await planRestore("tok", undoOf(citation))).block).toEqual({ kind: "missing", records: ["[S0001] Parish register"] });
    server.records.S1 = { handle: "S1" };
    expect((await planRestore("tok", undoOf(citation))).block).toBeNull();
  });

  it("picks a new Gramps ID when another record has the old one", async () => {
    server.records.F1 = family({});
    server.records.P9 = { handle: "P9", gramps_id: "I1" };
    // The next free ID belongs to someone else being restored.
    const other: TransactionItem = { type: "delete", _class: "Person", handle: "P2", old: { handle: "P2", gramps_id: "I10" }, new: null };
    const plan = await planRestore("tok", undoOf(person, other, lostFather));
    expect(plan.newIds).toEqual(["[I1]"]);
    expect(plan.undo.items.slice(0, 2).map((i) => (i.old as { gramps_id: string }).gramps_id)).toEqual(["I11", "I10"]);
  });
});
