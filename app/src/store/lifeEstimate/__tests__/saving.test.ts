import { beforeEach, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
const records = vi.hoisted(() => ({ current: {} as Record<string, any> }));
vi.mock("../../apiFetch", async (o) => ({ ...(await o<object>()), apiFetch }));
vi.mock("../../../auth/auth", async (o) => ({ ...(await o<object>()), getToken: async () => "tok", getTreeId: () => "t" }));
vi.mock("../../board/records", async (o) => ({ ...(await o<object>()), loadRecords: async (_c: string, hs: string[]) => Object.fromEntries(hs.filter((h) => records.current[h]).map((h) => [h, structuredClone(records.current[h])])) }));

import { postTransaction, TransactionConflictError } from "../../transactionsApi";
import { withEstimates } from "../attributes";
import { matters } from "../onSave";
import { BATCH, storeEstimates } from "../tree";

const est = (value: string) => [{ name: "birth_est_min", value, hidden: false }];
const person = (handle: string, value?: string, more = {}) => ({ _class: "Person", handle, gender: 1, change: 1, attribute_list: value ? withEstimates([], est(value)) : [], ...more });
const posts = () => apiFetch.mock.calls.map(([url, init]) => ({ message: decodeURIComponent(String(url).split("message=")[1]), items: JSON.parse(init.body) as any[] }));
const same = (a: any, b: any) => JSON.stringify({ ...a, change: 0 }) === JSON.stringify({ ...b, change: 0 });

beforeEach(() => {
  records.current = {};
  apiFetch.mockReset();
  // Refuses what isn't stored, as the server does; an undo swaps the sides.
  apiFetch.mockImplementation(async (url: string, init: { body: string }) => {
    const items = JSON.parse(init.body) as any[];
    const undo = url.includes("undo=true");
    if (items.some((i) => !same(undo ? i.new : i.old, records.current[i.handle]))) return Response.json({ error: { message: "Object has changed" } }, { status: 400 });
    for (const i of items) records.current[i.handle] = undo ? i.old : i.new;
    return Response.json(items);
  });
});

it("saves a large tree as a series of changes, and puts it back", async () => {
  const handles = Array.from({ length: BATCH + 20 }, (_, i) => `p${i}`);
  handles.forEach((h) => (records.current[h] = person(h)));
  const seen: number[] = [];
  await storeEstimates(new Map(handles.map((h) => [h, est("5")])), "Estimate", { onBatch: (saved) => seen.push(saved.length) });
  expect(seen).toEqual([BATCH, 20]);
  expect(posts().map((p) => p.message)).toEqual(["Estimate (1 of 2)", "Estimate (2 of 2)"]);
  await storeEstimates(new Map(handles.map((h) => [h, []])), "Undo");
  expect(records.current.p0.attribute_list).toEqual([]);
});

it("stops between batches", async () => {
  const handles = Array.from({ length: BATCH + 1 }, (_, i) => `p${i}`);
  handles.forEach((h) => (records.current[h] = person(h)));
  const stop = new AbortController();
  await storeEstimates(new Map(handles.map((h) => [h, est("5")])), "Estimate", { signal: stop.signal, onBatch: () => stop.abort() });
  expect(posts()).toHaveLength(1);
});

it("undoes an edit after the person's estimates were worked out again", async () => {
  const before = person("a", "5", { gender: 0 });
  const after = person("a", "5");
  records.current.a = person("a", "9", { change: 2 });
  await postTransaction([{ type: "update", _class: "Person", handle: "a", old: before, new: after }], { message: "Undo", undo: true });
  expect(records.current.a).toMatchObject({ gender: 0, attribute_list: withEstimates([], est("9")) });
});

it("still refuses to undo over someone's own edit", async () => {
  records.current.a = person("a", "9", { gender: 2 });
  await expect(postTransaction([{ type: "update", _class: "Person", handle: "a", old: person("a", "5", { gender: 0 }), new: person("a", "5") }], { message: "Undo", undo: true })).rejects.toThrow(TransactionConflictError);
});

it("only follows changes that can move an estimate", () => {
  const item = (old: object, now: object, cls = "Person") => ({ type: "update" as const, _class: cls, handle: "a", old, new: now });
  expect(matters(item(person("a"), person("a", "5")))).toBe(false);
  expect(matters(item({ ...person("a"), birth_ref_index: -1 }, { ...person("a"), birth_ref_index: 0 }))).toBe(true);
  expect(matters(item({ description: "x" }, { description: "y" }, "Event"))).toBe(false);
  expect(matters(item({}, {}, "Note"))).toBe(false);
});
