import { beforeEach, describe, expect, it, vi } from "vitest";

const below = vi.hoisted(() => ({ items: [] as unknown[], calls: 0 }));
vi.mock("../placeMoves", () => ({
  titleUpdatesBelow: vi.fn(async () => {
    below.calls++;
    return below.items;
  }),
}));
vi.mock("../../pyodidePoc/grampletCommit", () => ({ canChangeData: () => true }));
const posted = vi.hoisted(() => ({ items: null as unknown[] | null }));
vi.mock("../transactionsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../transactionsApi")>()),
  postTransaction: vi.fn(async (items: unknown[]) => {
    posted.items = items;
    return items;
  }),
}));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: () => {} }) }));
const notice = vi.hoisted(() => ({ message: null as string | null }));
vi.mock("../../components/undoNotice", () => ({
  showUndoNotice: (n: { message: string }) => {
    notice.message = n.message;
  },
}));

import { changesTitlesBelow, prepareTitlesBelow } from "../placeTitlesBelow";

const IL = { handle: "IL", name: { value: "Illinois Territory" }, title: "Illinois Territory", code: "" };
const ITEM = { type: "update", _class: "Place", handle: "SPR", old: {}, new: {} };

beforeEach(() => {
  below.items = [];
  below.calls = 0;
  posted.items = null;
  notice.message = null;
});

describe("changesTitlesBelow", () => {
  it("is true for a new name, other names, type or enclosing places", () => {
    expect(changesTitlesBelow({ before: IL, after: { ...IL, name: { value: "Illinois" } } })).toBe(true);
    expect(changesTitlesBelow({ before: IL, after: { ...IL, placeref_list: [{ ref: "USA" }] } })).toBe(true);
  });

  it("is false for anything else, the place's own title included", () => {
    expect(changesTitlesBelow({ before: IL, after: { ...IL, code: "IL", title: "Illinois!" } })).toBe(false);
  });
});

describe("prepareTitlesBelow", () => {
  it("doesn't look below when nothing a title is built from changed", async () => {
    const after = await prepareTitlesBelow([{ handle: "IL", before: IL, after: { ...IL, code: "IL" } }]);
    await after();
    expect(below.calls).toBe(0);
    expect(posted.items).toBeNull();
  });

  it("saves the titles below after the place, as one transaction with an Undo notice", async () => {
    below.items = [ITEM, { ...ITEM, handle: "CHI" }];
    const after = await prepareTitlesBelow([{ handle: "IL", before: IL, after: { ...IL, name: { value: "Illinois" } } }]);
    expect(posted.items).toBeNull(); // not before the place is saved
    await after();
    expect(posted.items).toHaveLength(2);
    expect(notice.message).toBe("Updated the titles of 2 places inside it.");
  });

  it("writes nothing when no title below followed the place", async () => {
    const after = await prepareTitlesBelow([{ handle: "IL", before: IL, after: { ...IL, name: { value: "Illinois" } } }]);
    await after();
    expect(below.calls).toBe(1);
    expect(posted.items).toBeNull();
  });
});
