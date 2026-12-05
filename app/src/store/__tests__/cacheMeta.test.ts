import { beforeEach, describe, expect, it, vi } from "vitest";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import { TAG_VIEW, type ViewConfig } from "../views";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue("alice"),
}));

import { getCurrentUsername } from "../../auth/auth";
import {
  fetchServerState,
  isCacheStale,
  resetServerState,
  schemaSignature,
  STALE_CHECK_PAGESIZE,
  updateCachedCursor,
  writeCacheMeta,
} from "../cacheMeta";

let sqlPromise: Promise<SqlJsStatic> | null = null;
function getSql(): Promise<SqlJsStatic> {
  if (!sqlPromise) sqlPromise = initSqlJs();
  return sqlPromise;
}

interface FakeServer {
  dbName?: string;
  dbId?: string;
  counts?: Record<string, number>;
  /** null => the history endpoint 403s, as it does for a user without
   * PERM_VIEW_PRIVATE. */
  cursor?: number | null;
  metadataFails?: boolean;
  /** What tableTouchedSince()'s after_id walk finds -- object classes of
   * changes committed since the cache's cursor. Defaults to none (some
   * *other* tree activity moved the cursor, unrelated to whatever view a
   * test is checking). */
  changedClasses?: string[];
  /** Adds a bulk transaction (an import, say) to that walk: one whose
   * history entry has no changes at all. */
  bulkTransaction?: boolean;
  /** Changes with handles, for a view's dependsOn walk. */
  changes?: { obj_class: string; obj_handle: string }[];
  /** The desktop app's "changed in Gramps" stamp for a Gramps tree used
   * in place. Undefined => any other server, where /api/desktop/ 404s. */
  outsideChange?: string;
}

/** Stands in for the two endpoints fetchServerState() reads, plus the
 * after_id walk tableTouchedSince() does when those two cursors disagree --
 * distinguished by `sort`: `-id` is the newest-id probe (fetchCursor()),
 * plain `id` is the walk. */
function mockServer({
  dbName = "Fixture Tree",
  dbId = "sqlite",
  counts = { tags: 2 },
  cursor = 7,
  metadataFails = false,
  changedClasses = [],
  bulkTransaction = false,
  changes = [],
  outsideChange,
}: FakeServer = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/api/metadata/")) {
        if (metadataFails) return { ok: false, status: 500 } as unknown as Response;
        return {
          ok: true,
          json: async () => ({ database: { name: dbName, id: dbId }, object_counts: counts }),
        } as unknown as Response;
      }
      if (url.includes("/api/transactions/history/")) {
        if (cursor === null) return { ok: false, status: 403 } as unknown as Response;
        if (url.includes("sort=-id")) {
          return { ok: true, json: async () => (cursor === 0 ? [] : [{ id: cursor }]) } as unknown as Response;
        }
        return {
          ok: true,
          json: async () => [
            ...changedClasses.map((obj_class) => ({ changes: [{ obj_class }] })),
            ...(bulkTransaction ? [{ changes: [] }] : []),
            ...changes.map((change) => ({ changes: [change] })),
          ],
        } as unknown as Response;
      }
      if (url.includes("/api/desktop/status")) {
        if (outsideChange === undefined) return { ok: false, status: 404 } as unknown as Response;
        return { ok: true, status: 200, json: async () => ({ linked: true, changed: outsideChange }) } as unknown as Response;
      }
      throw new Error(`unexpected fetch: ${url}`);
    })
  );
}

/** A cache database stamped with the server state currently mocked --
 * i.e. exactly what runQuery()'s persist path writes -- holding `rowCount`
 * rows, as a real full load would. */
async function cachedDb(view: ViewConfig = TAG_VIEW, rowCount = 2): Promise<Database> {
  const SQL = await getSql();
  const db = new SQL.Database();
  db.run(`CREATE TABLE ${view.key} (handle TEXT PRIMARY KEY);`);
  for (let i = 0; i < rowCount; i++) db.run(`INSERT INTO ${view.key} (handle) VALUES (?);`, [`H${i}`]);
  writeCacheMeta(db, view, await fetchServerState(), rowCount);
  return db;
}

describe("isCacheStale", () => {
  beforeEach(() => {
    resetServerState();
    vi.mocked(getCurrentUsername).mockReturnValue("alice");
  });

  it("accepts a cache written against the server's current state", async () => {
    mockServer();
    const db = await cachedDb();

    resetServerState(); // next page load refetches, same answers
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false });
  });

  it("rejects a cache of a Gramps tree that was changed in Gramps since", async () => {
    mockServer({ outsideChange: "100.000" });
    const db = await cachedDb();

    resetServerState();
    mockServer({ outsideChange: "100.000" });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false });

    // Same undo log, same counts: only the stamp says Gramps edited it.
    resetServerState();
    mockServer({ outsideChange: "200.000" });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("rejects a cache with no meta table at all (written before this existed)", async () => {
    mockServer();
    const SQL = await getSql();
    const db = new SQL.Database();
    db.run(`CREATE TABLE ${TAG_VIEW.key} (handle TEXT PRIMARY KEY);`);

    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("rejects a cache from a different database on the same URL", async () => {
    mockServer({ dbName: "Fixture Tree" });
    const db = await cachedDb();

    // The dev case: same backend restarted on another fixture.
    resetServerState();
    mockServer({ dbName: "Other Tree" });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("rejects a cache built for a different user's permissions", async () => {
    mockServer();
    const db = await cachedDb();

    vi.mocked(getCurrentUsername).mockReturnValue("bob");
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("rejects a cache whose view config has since changed", async () => {
    mockServer();
    const db = await cachedDb();

    const edited: ViewConfig = {
      ...TAG_VIEW,
      columns: TAG_VIEW.columns.map((c) => (c.key === "name" ? { ...c, select: "renamed" } : c)),
    };
    resetServerState();
    expect(await isCacheStale(db, edited)).toEqual({ stale: true });
  });

  it("rejects a cache once a transaction touching its own table has been committed", async () => {
    mockServer({ cursor: 7 });
    const db = await cachedDb();

    resetServerState();
    mockServer({ cursor: 8, changedClasses: ["Tag"] });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("keeps a cache current (and advances its cursor) when only an unrelated table changed", async () => {
    mockServer({ cursor: 7 });
    const db = await cachedDb();

    resetServerState();
    mockServer({ cursor: 8, changedClasses: ["Person"] });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false, advanceCursorTo: 8 });
  });

  it("keeps a cache whose copied-from table changed, reporting which records to refresh", async () => {
    // Tags pretending to copy data from Places, like Events' place title.
    const view: ViewConfig = { ...TAG_VIEW, dependsOn: [{ table: "place", via: "name" }] };
    mockServer({ cursor: 7 });
    const db = await cachedDb(view);

    resetServerState();
    mockServer({
      cursor: 9,
      changes: [
        { obj_class: "Place", obj_handle: "P1" },
        { obj_class: "Place", obj_handle: "P1" },
        { obj_class: "Note", obj_handle: "N1" },
      ],
    });
    expect(await isCacheStale(db, view)).toEqual({ stale: false, advanceCursorTo: 9, dependents: { place: ["P1"] } });
  });

  it("treats a bulk transaction (an import, with no recorded changes) as touching every table", async () => {
    // A tree cached while still empty, then imported into elsewhere: the
    // import's history entry lists no changes, so without this the empty
    // cache would be kept.
    mockServer({ cursor: 0, counts: { tags: 0 } });
    const db = await cachedDb(TAG_VIEW, 0);

    resetServerState();
    mockServer({ cursor: 1, counts: { tags: 13 }, bulkTransaction: true });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("treats an unreadable walk (a full page, more possibly beyond it) as stale", async () => {
    mockServer({ cursor: 7 });
    const db = await cachedDb();

    resetServerState();
    mockServer({ cursor: 8, changedClasses: Array(STALE_CHECK_PAGESIZE).fill("Person") });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("rejects a cache whose rows no longer match the server's count, even with an unchanged cursor", async () => {
    // A tree whose data was swapped underneath the history log (here: an
    // empty tree repointed at a populated database) -- same tree id, same
    // newest transaction id, but 0 cached rows against 13 on the server.
    mockServer({ cursor: 7, counts: { tags: 0 } });
    const db = await cachedDb(TAG_VIEW, 0);

    resetServerState();
    mockServer({ cursor: 7, counts: { tags: 13 } });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("counts the cached rows themselves, so a live-synced add doesn't read as stale", async () => {
    // _cache_meta's rowCount is only written on a full load; a row added
    // later by live sync is in the table but not in that number.
    mockServer({ cursor: 7, counts: { tags: 2 } });
    const db = await cachedDb(TAG_VIEW, 2);
    db.run(`INSERT INTO ${TAG_VIEW.key} (handle) VALUES ('LIVE');`);
    updateCachedCursor(db, 8);

    resetServerState();
    mockServer({ cursor: 8, counts: { tags: 3 } });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false });
  });

  it("falls back to row counts when the history endpoint is forbidden", async () => {
    mockServer({ cursor: null, counts: { tags: 2 } });
    const db = await cachedDb(TAG_VIEW, 2);

    resetServerState();
    mockServer({ cursor: null, counts: { tags: 2 } });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false });

    resetServerState();
    mockServer({ cursor: null, counts: { tags: 3 } });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: true });
  });

  it("refetches server state after an in-session login as another user", async () => {
    mockServer({ dbName: "Alice Tree" });
    await fetchServerState();

    vi.mocked(getCurrentUsername).mockReturnValue("bob");
    mockServer({ dbName: "Bob Tree" });
    // Memoized per identity, so this doesn't keep describing Alice's tree
    // even though nothing called resetServerState().
    expect((await fetchServerState()).dbName).toBe("Bob Tree");
  });

  it("keeps the cache when the server can't be reached at all", async () => {
    mockServer();
    const db = await cachedDb();

    // Offline reload: showing the last known rows beats wiping them and
    // then failing to refetch.
    resetServerState();
    mockServer({ metadataFails: true });
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false });
  });
});

describe("updateCachedCursor", () => {
  beforeEach(() => {
    resetServerState();
    vi.mocked(getCurrentUsername).mockReturnValue("alice");
  });

  it("rewrites the stamped cursor in place, so a later check against it settles on the fast path", async () => {
    mockServer({ cursor: 7 });
    const db = await cachedDb();

    updateCachedCursor(db, 8);

    resetServerState();
    mockServer({ cursor: 8, changedClasses: ["Person"] }); // would be walked (and found unrelated) if not advanced already
    expect(await isCacheStale(db, TAG_VIEW)).toEqual({ stale: false });
  });

  it("is a no-op on a cache with no _cache_meta table yet", async () => {
    const SQL = await getSql();
    const db = new SQL.Database();
    db.run(`CREATE TABLE ${TAG_VIEW.key} (handle TEXT PRIMARY KEY);`);

    expect(() => updateCachedCursor(db, 8)).not.toThrow();
  });
});

describe("schemaSignature", () => {
  it("changes when a column's stored value would change", () => {
    const before = schemaSignature(TAG_VIEW);
    const withNewToSql: ViewConfig = {
      ...TAG_VIEW,
      columns: TAG_VIEW.columns.map((c) => (c.key === "name" ? { ...c, toSql: (v: unknown) => String(v).trim() } : c)),
    };

    expect(schemaSignature(withNewToSql)).not.toBe(before);
  });

  it("ignores render-only changes, which need no refetch", () => {
    const before = schemaSignature(TAG_VIEW);
    const withNewLabel: ViewConfig = {
      ...TAG_VIEW,
      columns: TAG_VIEW.columns.map((c) => (c.key === "name" ? { ...c, label: "Renamed", toDisplay: (v: unknown) => `${v}!` } : c)),
    };

    expect(schemaSignature(withNewLabel)).toBe(before);
  });
});
