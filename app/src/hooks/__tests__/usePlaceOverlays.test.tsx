// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** The two lists: places are cached, Media isn't until it's loaded. */
const lists = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { loaded: false, snapshot: {}, refs: "" };
  const media = {
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    getSnapshot: () => state.snapshot,
    readRowByHandle: () => (state.loaded ? ["application/geo+json", 1] : null),
    ensureLoaded: async () => { await null; state.loaded = true; state.snapshot = {}; listeners.forEach((fn) => fn()); },
  };
  const place = { readRowByHandle: () => [state.refs] };
  return { state, media, place };
});
vi.mock("../../store/registry", () => ({ getViewStore: (key: string) => (key === "media" ? lists.media : lists.place) }));

import { usePlaceOverlays } from "../usePlaceOverlays";

const ensureLoaded = vi.spyOn(lists.media, "ensureLoaded");
beforeEach(() => { lists.state.loaded = false; lists.state.snapshot = {}; ensureLoaded.mockClear(); });
afterEach(cleanup);

it("loads the Media list to find a place's overlays, and shows them when it has", async () => {
  lists.state.refs = "o1";
  const { result } = renderHook(() => usePlaceOverlays("p1"));
  expect(result.current).toEqual([]);
  await act(async () => {});
  expect(ensureLoaded).toHaveBeenCalledTimes(1);
  expect(result.current).toEqual(["o1"]);
});

it("doesn't load it for a place with no media", async () => {
  lists.state.refs = "";
  renderHook(() => usePlaceOverlays("p1"));
  await act(async () => {});
  expect(ensureLoaded).not.toHaveBeenCalled();
});
