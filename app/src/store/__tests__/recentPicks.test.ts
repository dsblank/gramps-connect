import { beforeEach, describe, expect, it, vi } from "vitest";

class FakeLocalStorage {
  store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}
const storage = new FakeLocalStorage();
vi.stubGlobal("localStorage", storage);

const auth = { tree: "tree-1" as string | null, user: "alice" as string | null };
vi.mock("../../auth/auth", () => ({
  getTreeId: () => auth.tree,
  getCurrentUsername: () => auth.user,
}));

const { recordPick, getRecentHandles } = await import("../recentPicks");
const { recordVisit } = await import("../visitedHistory");

describe("recentPicks", () => {
  beforeEach(() => {
    storage.clear();
    auth.tree = "tree-1";
    auth.user = "alice";
  });

  it("lists picks first, newest first, without repeats", () => {
    recordPick("source", "s1");
    recordPick("source", "s2");
    recordPick("source", "s1");
    expect(getRecentHandles("source")).toEqual(["s1", "s2"]);
  });

  it("follows picks with visits of the same type", () => {
    recordVisit("person", "p1", 1);
    recordVisit("source", "s9", 2);
    recordVisit("person", "p2", 3);
    recordPick("person", "p1");
    expect(getRecentHandles("person")).toEqual(["p1", "p2"]);
  });

  it("keeps each tree and user separate", () => {
    recordPick("place", "a");
    auth.user = "bob";
    expect(getRecentHandles("place")).toEqual([]);
    auth.user = "alice";
    auth.tree = "tree-2";
    expect(getRecentHandles("place")).toEqual([]);
  });

  it("caps the list at the limit", () => {
    for (let i = 0; i < 10; i++) recordPick("note", `n${i}`);
    expect(getRecentHandles("note", 3)).toEqual(["n9", "n8", "n7"]);
  });
});
