import { beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("../apiFetch", async (importOriginal) => ({ ...(await importOriginal<object>()), apiFetch: (...args: unknown[]) => apiFetch(...args) }));
const fetchObjectExtended = vi.fn();
vi.mock("../objectDetail", async (importOriginal) => ({ ...(await importOriginal<object>()), fetchObjectExtended: (...args: unknown[]) => fetchObjectExtended(...args) }));
vi.mock("../jobsApi", () => ({ getOrCreateTagHandle: vi.fn(async () => "W") }));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../board/validate", () => ({ validateRecords: vi.fn() }));
let records: Record<string, { _class: string; handle: string; tag_list: string[] }> = {};
vi.mock("../board/records", () => ({ loadRecords: vi.fn(async (_: string, handles: string[]) => Object.fromEntries(handles.map((h) => [h, records[h]]))) }));
const postTransaction = vi.fn(async (..._args: unknown[]) => []);
vi.mock("../transactionsApi", () => ({ postTransaction: (...args: unknown[]) => postTransaction(...args) }));

import { fetchWelcomeArticle, hiddenFromGuests, setWelcomeArticle } from "../welcomeArticle";

/** The tree's tags, and the Sources that have the welcome one. */
function tree(tagged: string[] | null) {
  apiFetch.mockImplementation(async (url: string) => new Response(JSON.stringify(
    url.includes("?keys=") ? [{ handle: "A", name: "Article" }, ...(tagged ? [{ handle: "W", name: "Welcome page" }] : [])]
      : { handle: "W", backlinks: tagged?.length ? { source: tagged } : {} },
  )));
}
const source = (handle: string, ...tag_list: string[]) => ({ _class: "Source", handle, tag_list });

beforeEach(() => {
  vi.clearAllMocks();
  records = { S1: source("S1", "A", "W"), S2: source("S2", "A") };
});

describe("fetchWelcomeArticle", () => {
  it("finds none without the tag, or with it on nothing this user can see", async () => {
    tree(null);
    expect(await fetchWelcomeArticle("tok")).toBeNull();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    tree(["S1"]);
    fetchObjectExtended.mockRejectedValue(new Error("404"));
    expect(await fetchWelcomeArticle("tok")).toBeNull();
  });

  it("takes the newest of several", async () => {
    tree(["S1", "S2"]);
    fetchObjectExtended.mockImplementation(async (_t, _v, handle) => ({ handle, change: handle === "S2" ? 9 : 1 }));
    expect((await fetchWelcomeArticle("tok"))?.handle).toBe("S2");
  });
});

describe("setWelcomeArticle", () => {
  const saved = () => (postTransaction.mock.calls[0][0] as { handle: string; new: { tag_list: string[] } }[]).map((i) => [i.handle, i.new.tag_list]);

  it("moves the tag in one transaction", async () => {
    tree(["S1"]);
    await setWelcomeArticle("tok", "S2");
    expect(postTransaction).toHaveBeenCalledTimes(1);
    expect(saved()).toEqual([["S1", ["A"]], ["S2", ["A", "W"]]]);
  });

  it("takes it off, and writes nothing when nothing changes", async () => {
    tree(["S1"]);
    await setWelcomeArticle("tok", null);
    expect(saved()).toEqual([["S1", ["A"]]]);
    postTransaction.mockClear();
    await setWelcomeArticle("tok", "S1");
    tree(null);
    await setWelcomeArticle("tok", null);
    expect(postTransaction).not.toHaveBeenCalled();
  });
});

it("knows when Guests can't read it", () => {
  expect(hiddenFromGuests({ handle: "S1" } as never)).toBe(false);
  expect(hiddenFromGuests({ handle: "S1", private: true } as never)).toBe(true);
  expect(hiddenFromGuests({ handle: "S1", extended: { notes: [{ private: true }] } } as never)).toBe(true);
});
