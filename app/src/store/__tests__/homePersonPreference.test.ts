import { beforeEach, describe, expect, it, vi } from "vitest";

// Node test environment: Map-backed stand-ins for browser storage.
class FakeStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  clear() {
    this.store.clear();
  }
}
vi.stubGlobal("localStorage", new FakeStorage());
vi.stubGlobal("sessionStorage", new FakeStorage());

let treeId = "tree1";
vi.mock("../../auth/auth", () => ({ getTreeId: () => treeId, getToken: async () => "token" }));
const fetchOwnUser = vi.fn();
vi.mock("../usersApi", () => ({ fetchOwnUser: (token: string) => fetchOwnUser(token) }));
const fetchMetadata = vi.fn();
vi.mock("../metadataApi", () => ({ fetchMetadata: (token: string) => fetchMetadata(token) }));

const {
  getHomePersonHandle, setHomePersonHandle, clearHomePersonHandle, resetHomePersonToLinked,
  homePersonOverridesLinked, loadLinkedPerson, resetLinkedPersonLoad, getLinkedPersonHandle,
} = await import("../homePersonPreference");

describe("homePersonPreference", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    treeId = "tree1";
    resetLinkedPersonLoad();
    fetchOwnUser.mockReset();
    fetchMetadata.mockReset();
    fetchMetadata.mockResolvedValue({ default_person: null });
  });

  async function link(handle: string | null) {
    fetchOwnUser.mockResolvedValueOnce({ name: "ann", role: 1, person_handle: handle });
    await loadLinkedPerson();
  }

  it("falls back to the person linked to the account", async () => {
    expect(getHomePersonHandle()).toBeNull();
    await link("LINKED");
    expect(getHomePersonHandle()).toBe("LINKED");
  });

  it("prefers this browser's choice, and goes back to the link on request", async () => {
    await link("LINKED");
    setHomePersonHandle("MINE");
    expect(getHomePersonHandle()).toBe("MINE");
    expect(homePersonOverridesLinked()).toBe(true);
    resetHomePersonToLinked();
    expect(getHomePersonHandle()).toBe("LINKED");
    expect(homePersonOverridesLinked()).toBe(false);
  });

  it("keeps 'No home person' even with a linked person", async () => {
    await link("LINKED");
    clearHomePersonHandle();
    expect(getHomePersonHandle()).toBeNull();
    expect(homePersonOverridesLinked()).toBe(true);
  });

  it("has nothing to go back to without a link", async () => {
    await link(null);
    setHomePersonHandle("MINE");
    expect(homePersonOverridesLinked()).toBe(false);
  });

  it("reads an older server's missing field as no link", async () => {
    fetchOwnUser.mockResolvedValueOnce({ name: "ann", role: 1 });
    await loadLinkedPerson();
    expect(getLinkedPersonHandle()).toBeNull();
  });

  it("only uses the link for the tree it was read in", async () => {
    await link("LINKED");
    treeId = "tree2";
    expect(getHomePersonHandle()).toBeNull();
  });

  it("reads the server once, and again after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchOwnUser.mockRejectedValueOnce(new Error("offline"));
    await loadLinkedPerson();
    await link("LINKED");
    await loadLinkedPerson();
    expect(fetchOwnUser).toHaveBeenCalledTimes(2);
    expect(getHomePersonHandle()).toBe("LINKED");
  });
  it("falls back to the tree's own Home Person after the linked person", async () => {
    fetchMetadata.mockResolvedValue({ default_person: "gramps-home" });
    await link(null);
    expect(getHomePersonHandle()).toBe("gramps-home");
    resetLinkedPersonLoad();
    await link("linked");
    expect(getHomePersonHandle()).toBe("linked");
    clearHomePersonHandle();
    expect(getHomePersonHandle()).toBeNull();
  });

  it("still reads the linked person when the metadata can't be read", async () => {
    fetchMetadata.mockRejectedValue(new Error("offline"));
    await link("linked");
    expect(getHomePersonHandle()).toBe("linked");
  });
});
