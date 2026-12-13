// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SIDEBAR_LAYOUT,
  isDefaultOrder,
  loadSidebarLayout,
  orderedKeys,
  saveSidebarLayout,
  subscribeSidebarLayout,
} from "../sidebarLayout";
import { STORAGE_KEYS } from "../storageKeys";

const DEFAULTS = ["person", "family", "event", "topics", "story"];

describe("sidebarLayout", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the app's order until one is chosen", () => {
    expect(orderedKeys(DEFAULTS, DEFAULT_SIDEBAR_LAYOUT)).toEqual(DEFAULTS);
    expect(isDefaultOrder(DEFAULTS, DEFAULT_SIDEBAR_LAYOUT)).toBe(true);
  });

  it("uses a chosen order, drops unknown keys, and puts new views back after their usual neighbour", () => {
    const layout = { order: ["story", "topics", "gone", "person", "story"], hidden: [] };
    // family and event are missing: family follows person, event follows family.
    expect(orderedKeys(DEFAULTS, layout)).toEqual(["story", "topics", "person", "family", "event"]);
    expect(isDefaultOrder(DEFAULTS, layout)).toBe(false);
    // A missing first view goes first.
    expect(orderedKeys(DEFAULTS, { order: ["story", "family"], hidden: [] })[0]).toBe("person");
  });

  it("saves, notifies, and clears the key when back to the defaults", () => {
    let calls = 0;
    const unsubscribe = subscribeSidebarLayout(() => calls++);
    saveSidebarLayout({ order: ["story", "person"], hidden: ["topics"] });
    expect(loadSidebarLayout()).toEqual({ order: ["story", "person"], hidden: ["topics"] });
    expect(loadSidebarLayout()).toBe(loadSidebarLayout());
    saveSidebarLayout(DEFAULT_SIDEBAR_LAYOUT);
    expect(localStorage.getItem(STORAGE_KEYS.sidebarLayout)).toBeNull();
    expect(calls).toBe(2);
    unsubscribe();
  });

  it("ignores a damaged stored value", () => {
    localStorage.setItem(STORAGE_KEYS.sidebarLayout, "{not json");
    expect(loadSidebarLayout()).toEqual(DEFAULT_SIDEBAR_LAYOUT);
    localStorage.setItem(STORAGE_KEYS.sidebarLayout, JSON.stringify({ order: [1, "story"], hidden: "x" }));
    expect(loadSidebarLayout()).toEqual({ order: ["story"], hidden: [] });
  });
});
