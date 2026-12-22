import { beforeEach, describe, expect, it, vi } from "vitest";

const items = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => items.get(k) ?? null,
  setItem: (k: string, v: string) => void items.set(k, v),
});
let treeId = "tree1";
vi.mock("../../auth/auth", () => ({ getTreeId: () => treeId, getToken: async () => "token" }));
let person: string | null = null;
const loadLinkedPerson = vi.fn(async () => {});
vi.mock("../homePersonPreference", () => ({
  getHomePersonHandle: () => person,
  loadLinkedPerson: () => loadLinkedPerson(),
}));
const apiFetch = vi.fn();
vi.mock("../apiFetch", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

const { getHomeFamilyHandle, resolveHomeFamily, setHomeFamilyHandle } = await import("../homeFamilyPreference");
const { goqlEnvValues } = await import("../goqlEnv");

const answer = (body: object, status = 200) =>
  apiFetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

describe("home family", () => {
  beforeEach(() => {
    items.clear();
    treeId = "tree1";
    person = "P1";
    apiFetch.mockReset();
    loadLinkedPerson.mockReset();
    loadLinkedPerson.mockResolvedValue(undefined);
  });

  it("starts as the home person's first family", async () => {
    answer({ family_list: ["F1", "F2"], parent_family_list: ["F0"] });
    expect(await resolveHomeFamily()).toBe("F1");
    expect(String(apiFetch.mock.calls[0][0])).toContain("/api/people/P1?");
  });

  it("else their first parents' family, else none", async () => {
    answer({ family_list: [], parent_family_list: ["F0", "F9"] });
    expect(await resolveHomeFamily()).toBe("F0");
    setHomeFamilyHandle(null);
    person = "P2";
    answer({ family_list: [], parent_family_list: [] });
    expect(await resolveHomeFamily()).toBeNull();
    person = "GONE";
    answer({}, 404);
    expect(await resolveHomeFamily()).toBeNull();
  });

  it("stays put when the home person changes", async () => {
    answer({ family_list: ["F1"] });
    await resolveHomeFamily();
    person = "P2";
    expect(await resolveHomeFamily()).toBe("F1");
    person = null;
    expect(await resolveHomeFamily()).toBe("F1");
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("tries again later when there was nothing to start from, or it failed", async () => {
    answer({ family_list: [], parent_family_list: [] });
    expect(await resolveHomeFamily()).toBeNull();
    answer({ error: { message: "down" } }, 500);
    await expect(resolveHomeFamily()).rejects.toThrow();
    answer({ family_list: ["F2"] });
    expect(await resolveHomeFamily()).toBe("F2");
  });

  it("keeps a family picked while the first one was loading", async () => {
    apiFetch.mockImplementationOnce(async () => {
      setHomeFamilyHandle("MINE");
      return new Response(JSON.stringify({ family_list: ["F1"] }));
    });
    expect(await resolveHomeFamily()).toBe("MINE");
    expect(getHomeFamilyHandle()).toBe("MINE");
  });

  it("waits for the account's linked person when there's no home person yet", async () => {
    person = null;
    loadLinkedPerson.mockImplementation(async () => void (person = "LINKED"));
    answer({ family_list: ["F3"] });
    expect(await resolveHomeFamily()).toBe("F3");
  });

  it("is the chosen family, per tree, until started over", async () => {
    setHomeFamilyHandle("MINE");
    expect(await resolveHomeFamily()).toBe("MINE");
    expect(apiFetch).not.toHaveBeenCalled();
    treeId = "tree2";
    expect(getHomeFamilyHandle()).toBeNull();
    treeId = "tree1";
    setHomeFamilyHandle(null);
    answer({ family_list: ["F1"] });
    expect(await resolveHomeFamily()).toBe("F1");
  });

  it("fills in Env.HOME_FAMILY, or says there isn't one", async () => {
    setHomeFamilyHandle("MINE");
    expect(await goqlEnvValues(["HOME_FAMILY"], "token")).toEqual({ HOME_FAMILY: "MINE" });
    setHomeFamilyHandle(null);
    person = null;
    await expect(goqlEnvValues(["HOME_FAMILY"], "token")).rejects.toThrow(/No home family is set/);
  });
});
