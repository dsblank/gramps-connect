import { describe, expect, it, vi } from "vitest";

vi.mock("../apiFetch", () => ({ apiFetch: vi.fn() }));
vi.mock("../../config", () => ({ API_BASE: "/api" }));

const { toEditEntries, fetchOwnEdits, resetUserFilterSupport } = await import("../activityEdits");
const { apiFetch } = await import("../apiFetch");
const mockFetch = vi.mocked(apiFetch);

const tx = (id: number, user: string | null, changes: [string, number, string][], extra = {}) => ({
  id,
  timestamp: id * 10 + 0.5,
  connection: { user: user === null ? null : { name: user } },
  changes: changes.map(([obj_class, trans_type, obj_handle]) => ({ obj_class, trans_type, obj_handle })),
  ...extra,
});

describe("toEditEntries", () => {
  it("keeps only this user's transactions, oldest first", () => {
    const entries = toEditEntries([
      tx(3, "alice", [["Person", 1, "P1"]]),
      tx(2, "bob", [["Person", 1, "P2"]]),
      tx(1, "alice", [["Event", 0, "E1"]]),
      tx(4, null, [["Person", 1, "P3"]]),
    ], "alice");
    expect(entries.map((e) => [e.txId, e.at, e.changes])).toEqual([
      [1, 10, [{ type: "event", handle: "E1", op: "added" }]],
      [3, 30, [{ type: "person", handle: "P1", op: "edited" }]],
    ]);
  });

  it("drops backlink rows and repeats, and transactions left empty", () => {
    const entries = toEditEntries([
      tx(1, "alice", [["Person", 1, "P1"], ["7", 1, "x"], ["Person", 1, "P1"], ["Family", 2, "F1"]]),
      tx(2, "alice", [["7", 0, "y"]]),
    ], "alice");
    expect(entries).toHaveLength(1);
    expect(entries[0].changes).toEqual([
      { type: "person", handle: "P1", op: "edited" },
      { type: "family", handle: "F1", op: "deleted" },
    ]);
  });

  it("leaves out estimated dates stored after an edit", () => {
    const est = { description: "Update estimated birth and death dates" };
    expect(toEditEntries([tx(1, "alice", [["Event", 1, "E1"]]), tx(2, "alice", [["Person", 1, "P1"]], est)], "alice").map((e) => e.txId)).toEqual([1]);
  });

  it("marks undos", () => {
    expect(toEditEntries([tx(1, "alice", [["Person", 1, "P1"]], { undo: true })], "alice")[0].undo).toBe(true);
  });
});

describe("fetchOwnEdits", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const userParam = (call: number) => new URL(String(mockFetch.mock.calls[call][0]), "http://x").searchParams.get("user");

  it("asks the server for this user's transactions only", async () => {
    resetUserFilterSupport();
    mockFetch.mockReset().mockResolvedValueOnce(json([tx(1, "alice", [["Person", 1, "P1"]])]));
    const entries = await fetchOwnEdits("t", "alice", 0);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(userParam(0)).toBe("alice");
    expect(entries.map((e) => e.txId)).toEqual([1]);
  });

  it("falls back to filtering here when an older server rejects user=", async () => {
    resetUserFilterSupport();
    mockFetch
      .mockReset()
      .mockResolvedValueOnce(json({ errors: { query: { user: ["Unknown field."] } } }, 422))
      .mockResolvedValueOnce(json([tx(1, "alice", [["Person", 1, "P1"]]), tx(2, "bob", [["Person", 1, "P2"]])]))
      .mockResolvedValueOnce(json([]));
    const entries = await fetchOwnEdits("t", "alice", 0);
    expect(userParam(0)).toBe("alice");
    expect(userParam(1)).toBeNull();
    expect(entries.map((e) => e.txId)).toEqual([1]);
    // Remembered: the next read doesn't ask again.
    await fetchOwnEdits("t", "alice", 0);
    expect(userParam(2)).toBeNull();
  });
});
