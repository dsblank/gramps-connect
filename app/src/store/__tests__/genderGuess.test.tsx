// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const counts = vi.hoisted(() => ({ of: {} as Record<string, [male: number, female: number]>, asked: [] as string[] }));
vi.mock("../../auth/auth", () => ({ getToken: async () => "token" }));
vi.mock("../views", () => ({ PERSON_VIEW: {} }));
vi.mock("../familyLinks", () => ({ FEMALE: 0, MALE: 1 }));
vi.mock("../api", () => ({
  fetchPage: async (...args: unknown[]) => {
    const where = args[4] as string;
    counts.asked.push(where);
    const name = /like\(given_name, "([^"]*)"\)/.exec(where)![1];
    return { page: { items: [] }, totalCount: (counts.of[name] ?? [0, 0])[where.endsWith("== 1") ? 0 : 1] };
  },
}));

const { countedName, genderByCounts, useGenderGuess } = await import("../genderGuess");
const [FEMALE, MALE, UNKNOWN] = [0, 1, 2];

it("goes by the first word, without question marks", () => {
  expect(countedName("  Anna Mae ")).toBe("Anna");
  expect(countedName("Anna?")).toBe("Anna");
  expect(countedName("?")).toBe("");
  expect(countedName("A%")).toBe("");
});

it("needs more than twice as many of one as the other", () => {
  expect(genderByCounts(1, 0)).toBe(MALE);
  expect(genderByCounts(2, 5)).toBe(FEMALE);
  expect(genderByCounts(2, 4)).toBe(UNKNOWN);
  expect(genderByCounts(0, 0)).toBe(UNKNOWN);
});

describe("while a new person is named", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    counts.of = { Anna: [0, 9], Karl: [7, 0] };
    counts.asked = [];
  });
  afterEach(() => vi.useRealTimers());

  function form(gender = UNKNOWN) {
    const state = { given: "", gender };
    const hook = renderHook(() => useGenderGuess({ ...state, enabled: true, onGuess: (g) => { state.gender = g; } }));
    const type = async (given: string) => {
      state.given = given;
      hook.rerender();
      await act(() => vi.advanceTimersByTimeAsync(500));
      hook.rerender();
    };
    return { state, hook, type };
  }

  it("follows the name, and says where it's from", async () => {
    const { state, hook, type } = form();
    await type("Anna Mae");
    expect(state.gender).toBe(FEMALE);
    expect(hook.result.current.guessedFrom).toBe("Anna");
    await type("Karl");
    expect(state.gender).toBe(MALE);
    await type("Zed");
    expect(state.gender).toBe(UNKNOWN);
    await type("Anna");
    await type("");
    expect(state.gender).toBe(UNKNOWN);
    expect(hook.result.current.guessedFrom).toBeNull();
  });

  it("asks once typing pauses, not for every letter", async () => {
    const { state, hook, type } = form();
    for (const given of ["A", "An", "Ann"]) {
      state.given = given;
      hook.rerender();
    }
    await type("Anna");
    expect(counts.asked).toHaveLength(2);
  });

  it("leaves a chosen gender alone, Unknown too", async () => {
    const { state, hook, type } = form();
    await type("Anna");
    act(() => hook.result.current.chosen());
    state.gender = UNKNOWN;
    await type("Karl");
    expect(state.gender).toBe(UNKNOWN);
    act(() => hook.result.current.restart());
    await type("Anna");
    expect(state.gender).toBe(FEMALE);
  });

  it("doesn't touch a gender the form started with", async () => {
    const { state, type } = form(MALE);
    await type("Anna");
    expect(state.gender).toBe(MALE);
    expect(counts.asked).toEqual([]);
  });
});
