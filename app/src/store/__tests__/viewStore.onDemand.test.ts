import { beforeEach, describe, expect, it, vi } from "vitest";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { PERSON_VIEW } from "../views";

vi.mock("../api", () => ({ fetchPage: vi.fn(), fetchByHandle: vi.fn(), testGoqlSelect: vi.fn() }));
vi.mock("../../auth/auth", () => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue(null),
}));
vi.mock("../opfs", () => ({
  loadFromOpfs: vi.fn(async () => null),
  saveToOpfs: vi.fn(async () => {}),
  clearOpfs: vi.fn(async () => {}),
}));
vi.mock("../cacheMeta", async (original) => ({
  ...(await original<typeof import("../cacheMeta")>()),
  fetchServerState: vi.fn(async () => ({
    dbName: "", dbId: "", grampsVersion: "", webApiVersion: "", counts: {}, cursor: 1, outsideChange: "",
  })),
}));

import { fetchByHandle, fetchPage } from "../api";
import { saveToOpfs } from "../opfs";
import { ViewStore } from "../viewStore";

let sqlPromise: Promise<SqlJsStatic> | null = null;
const getSql = () => (sqlPromise ??= initSqlJs());

const PAGE = 10;
type Row = { handle: string; surname: string; given_name: string; gramps_id: string; change: number };

/** The server's people, in its own order (surname, then handle). */
let server: Row[] = [];
let failing = false;
const sorted = () => [...server].sort((a, b) => (a.surname < b.surname ? -1 : a.surname > b.surname ? 1 : a.handle < b.handle ? -1 : 1));
const person = (n: number, surname = `S${String(n).padStart(3, "0")}`): Row =>
  ({ handle: `h${n}`, surname, given_name: "A", gramps_id: `I${n}`, change: 1 });

/** Answers pages after a cursor, 422s a cursor that's gone, counts, and
 * ranks (the only count queries that name a record's own surname). */
function serve() {
  vi.mocked(fetchPage).mockImplementation(async (_view, _token, after, _count, where, _order, limit) => {
    await Promise.resolve();
    if (failing) throw new Error("offline");
    let rows = sorted();
    if (where?.includes("only:")) rows = rows.filter((r) => Number(r.handle.slice(1)) % 2 === 0);
    if (limit === 1) {
      const ranked = [...(where ?? "").matchAll(/handle < "(h\d+)"/g)].pop();
      return { page: { items: [], next_after: null }, totalCount: ranked ? rows.findIndex((r) => r.handle === ranked[1]) : rows.length };
    }
    const start = after === null ? 0 : rows.findIndex((r) => r.handle === after) + 1;
    if (after !== null && start === 0) throw new Error("Invalid 'after' cursor");
    const items = rows.slice(start, start + PAGE);
    return { page: { items, next_after: start + PAGE < rows.length ? items[items.length - 1].handle : null }, totalCount: rows.length };
  });
  vi.mocked(fetchByHandle).mockImplementation(async (_view, _token, handle) => server.find((r) => r.handle === handle) ?? null);
}

const pageRequests = () => vi.mocked(fetchPage).mock.calls.filter((call) => call[6] !== 1).length;
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const cached = (store: ViewStore) => store.readColumns(["handle"]).map((r) => r[0]);
const expected = (count: number) => sorted().slice(0, count).map((r) => r.handle);
const change = (handle: string, op: "INSERT" | "UPDATE" | "DELETE") => ({ table: "person", handle, op, changedBy: null });

async function open(onDemand = true, persist = false): Promise<ViewStore> {
  const store = new ViewStore(PERSON_VIEW, getSql);
  store.setLoadOnDemand(onDemand);
  await store.runQuery(null, persist);
  await settle();
  return store;
}

beforeEach(() => {
  vi.clearAllMocks();
  failing = false;
  server = Array.from({ length: 95 }, (_, i) => person(i));
  serve();
});

describe("ViewStore loading on demand", () => {
  it("loads every row when it's off, as before", async () => {
    const store = await open(false);
    expect(cached(store)).toEqual(expected(95));
    expect(store.isMissingRows()).toBe(false);
  });

  it("stops after the first page, goes on when asked, and only that far", async () => {
    const store = await open();
    expect(pageRequests()).toBe(1);
    expect(store.getSnapshot()).toMatchObject({ loadedCount: 10, totalCount: 95, status: "ready" });
    store.ensureRows(8);
    await settle();
    expect(pageRequests()).toBe(1);
    store.ensureRows(35);
    store.ensureRows(35);
    await settle();
    expect(pageRequests()).toBe(4);
    expect(cached(store)).toEqual(expected(40));
  });

  it("loads the rest when turned off, and saves only the whole list", async () => {
    const store = await open(true, true);
    store.persistLiveState(5);
    await settle(1100);
    expect(saveToOpfs).not.toHaveBeenCalled();
    store.setLoadOnDemand(false);
    await settle();
    expect(cached(store)).toEqual(expected(95));
    expect(saveToOpfs).toHaveBeenCalledTimes(1);
  });

  it("whenFullyLoaded() still means the whole list", async () => {
    const store = await open();
    await store.whenFullyLoaded();
    expect(cached(store)).toEqual(expected(95));
  });

  it("goes on in the right place after live changes around where it stopped", async () => {
    const store = await open();
    // The last loaded row deleted, one added right at the end of what's
    // loaded, one renamed out of it, and one from far down moved into it.
    server = server.filter((r) => r.handle !== "h9");
    await store.applyLiveChange(change("h9", "DELETE"));
    server.push(person(200, "S008b"));
    await store.applyLiveChange(change("h200", "INSERT"));
    server = server.map((r) => (r.handle === "h3" ? { ...r, surname: "S050b" } : r));
    await store.applyLiveChange(change("h3", "UPDATE"));
    server = server.map((r) => (r.handle === "h80" ? { ...r, surname: "S002b" } : r));
    await store.applyLiveChange(change("h80", "UPDATE"));
    const { loadedCount } = store.getSnapshot();
    expect(cached(store)).toEqual(expected(loadedCount));
    store.ensureRows(60);
    await settle();
    expect(cached(store)).toEqual(expected(store.getSnapshot().loadedCount));
    await store.whenFullyLoaded();
    expect(cached(store)).toEqual(expected(95));
  });

  it("keeps the count right when records it doesn't hold are edited, added or deleted", async () => {
    const store = await open();
    await store.applyLiveChange(change("h70", "UPDATE"));
    expect(store.getSnapshot().totalCount).toBe(95);
    server.push(person(300));
    await store.applyLiveChange(change("h300", "INSERT"));
    await settle(150);
    expect(store.getSnapshot().totalCount).toBe(96);
    server = server.filter((r) => r.handle !== "h70");
    await store.applyLiveChange(change("h70", "DELETE"));
    await settle(150);
    expect(store.getSnapshot().totalCount).toBe(95);
  });

  it("keeps a selected record that's further down, until it's deleted", async () => {
    const store = await open();
    await store.navigateToHandle("h70");
    expect(store.getSnapshot()).toMatchObject({ selectedHandle: "h70", selectedIndex: 70 });
    server = server.filter((r) => r.handle !== "h2");
    await store.applyLiveChange(change("h2", "DELETE"));
    store.requeryDebounced();
    await settle(400);
    expect(store.getSnapshot().selectedHandle).toBe("h70");
    await store.whenFullyLoaded();
    expect(store.getSnapshot()).toMatchObject({ selectedHandle: "h70", selectedIndex: 69 });

    const other = await open();
    await other.navigateToHandle("h60");
    server = server.filter((r) => r.handle !== "h60");
    await other.applyLiveChange(change("h60", "DELETE"));
    expect(other.getSnapshot().selectedHandle).toBe("h0");
  });

  it("stays on a record whose new name moves it past what's loaded", async () => {
    const store = await open();
    store.select(4);
    server = server.map((r) => (r.handle === "h4" ? { ...r, surname: "Z" } : r));
    await store.applyLiveChange(change("h4", "UPDATE"));
    expect(store.getSnapshot()).toMatchObject({ selectedHandle: "h4", selectedIndex: 94 });
  });

  it("fetches the list afresh when the row it goes on from is gone unnoticed", async () => {
    const store = await open();
    server = server.filter((r) => r.handle !== "h9");
    store.ensureRows(30);
    await settle(200);
    expect(cached(store)).toEqual(expected(store.getSnapshot().loadedCount));
    expect(store.getSnapshot().loadedCount).toBeGreaterThanOrEqual(30);
  });

  it("doesn't ask forever while the server is down, and goes on once it's back", async () => {
    const store = await open();
    failing = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.ensureRows(30);
    await settle(200);
    expect(pageRequests()).toBeLessThan(6);
    failing = false;
    store.ensureRows(30);
    await settle();
    expect(cached(store)).toEqual(expected(30));
  });

  it("starts over with a search, and again when it's cleared", async () => {
    const store = await open();
    store.ensureRows(50);
    await settle();
    await store.applyWhereExpr("only:");
    await settle();
    expect(store.getSnapshot()).toMatchObject({ loadedCount: 10, totalCount: 48 });
    store.ensureRows(20);
    await settle();
    expect(store.getSnapshot().loadedCount).toBe(20);
    await store.applyWhereExpr(null);
    await settle();
    expect(cached(store)).toEqual(expected(10));
  });

  it("reads a record it doesn't hold from the server", async () => {
    const store = await open();
    expect(await store.readOrFetchRow("h70", ["surname"])).toEqual(["S070"]);
    expect(await store.readOrFetchRow("nobody", ["surname"])).toBeNull();
  });

  it("Ctrl+A selects every record, or none of them when the rest can't load", async () => {
    const store = await open();
    const all = store.selectAll();
    expect(store.getSnapshot().selectingAll).toBe(true);
    await all;
    expect(store.getSnapshot().selectedHandles).toEqual(expected(95));

    const cut = await open();
    vi.spyOn(console, "error").mockImplementation(() => {});
    failing = true;
    await cut.selectAll();
    expect(cut.getSnapshot()).toMatchObject({ selectedHandles: ["h0"], selectingAll: false });
  });

  it("Shift+click after a link to a record further down starts from the one clicked", async () => {
    const store = await open();
    await store.navigateToHandle("h70");
    store.selectRange(3);
    expect(store.getSnapshot().selectedHandles).toEqual(["h3"]);
    store.selectRange(5);
    expect(store.getSnapshot().selectedHandles).toEqual(["h3", "h4", "h5"]);
  });
});
