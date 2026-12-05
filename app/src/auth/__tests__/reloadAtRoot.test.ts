// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logout, reloadAtRoot } from "../auth";

describe("reloadAtRoot / logout", () => {
  let reload: ReturnType<typeof vi.fn>;
  const original = window.location;

  beforeEach(() => {
    reload = vi.fn();
    // jsdom can't reload: read the real address through, stub reload().
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get pathname() {
          return original.pathname;
        },
        get search() {
          return original.search;
        },
        get hash() {
          return original.hash;
        },
        reload,
      },
    });
    window.history.replaceState(null, "", "/app/?x=1#/t/old-tree/people/I0001");
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: original });
  });

  it("drops the tree and record from the address before reloading", () => {
    reloadAtRoot();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname + window.location.search).toBe("/app/?x=1");
    expect(reload).toHaveBeenCalledOnce();
  });

  it("signing out goes to the start page", () => {
    logout({ toRoot: true });
    expect(window.location.hash).toBe("");
    expect(reload).toHaveBeenCalledOnce();
  });

  it("a plain logout (an expired session) keeps the address for the sign-in that follows", () => {
    logout();
    expect(window.location.hash).toBe("#/t/old-tree/people/I0001");
    expect(reload).toHaveBeenCalledOnce();
  });
});
