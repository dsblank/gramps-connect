// @vitest-environment jsdom
// Where an address that names no page lands: a Guest on the welcome page,
// everyone else on Home.
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRouteTreeSource } from "../../hash";

const snapshot = { selectedHandle: null, selectionIsDefault: false };
vi.mock("../../store/registry", () => ({ getViewStore: () => ({ getSnapshot: () => snapshot, navigateToHandle: vi.fn(), clearSelection: vi.fn() }) }));
vi.mock("../useViewStore", () => ({ useViewStore: () => snapshot }));
let guest = true;
vi.mock("../../auth/auth", async (importOriginal) => ({ ...(await importOriginal<object>()), isGuest: () => guest }));

const { useHistorySync } = await import("../useHistorySync");

describe("the first page", () => {
  beforeEach(() => setRouteTreeSource(() => "mine"));
  afterEach(() => setRouteTreeSource(() => null));

  it.each([
    [true, "/", "welcome"], [true, "/#/t/mine", "welcome"], [true, "/#/t/mine/", "welcome"],
    [true, "/#/t/mine/home", "home"], [true, "/#/person", "person"], [true, "/#/nonsense", "home"],
    [false, "/", "home"], [false, "/#/t/mine", "home"], [false, "/#/welcome", "welcome"],
  ])("guest %s at %s opens %s", async (isGuest, url, page) => {
    guest = isGuest;
    window.history.replaceState(null, "", "/");
    window.history.replaceState(null, "", url);
    const before = window.history.length;
    const { result, unmount } = renderHook(() => useHistorySync());
    expect(result.current.activeKey).toBe(page);
    await waitFor(() => expect(window.location.hash).toBe(`#/t/mine/${page}`));
    // In place, or Back would only return to an address that leads here.
    if (page !== "home" || !url.includes("nonsense")) expect(window.history.length).toBe(before);
    unmount();
  });
});
