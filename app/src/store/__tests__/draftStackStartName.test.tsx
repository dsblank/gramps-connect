// @vitest-environment jsdom
// A new relative's guessed surname arrives after their dialog opens.
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: () => {} }) }));
vi.mock("../../auth/auth", () => ({ getToken: async () => "token" }));
let n = 0;
vi.mock("../objectsApi", () => ({ createHandle: () => `new${++n}`, createObjects: vi.fn(), updateObject: vi.fn(), fetchPlainObject: vi.fn() }));
const { useDraftStack } = await import("../draftStack");

const berg = { surname_list: [{ surname: "Berg", primary: true }] };

it("opens at once, then fills the surname in and keeps what was typed", async () => {
  const { result } = renderHook(() => useDraftStack());
  let arrive!: (name: typeof berg) => void;
  act(() => { result.current.openDraft("person", undefined, { startName: new Promise((r) => { arrive = r; }) }); });
  const [{ handle }] = result.current.stack;
  act(() => result.current.updateDraft(handle, { primary_name: { first_name: "Karl", surname_list: [{ surname: "" }] } }));
  await act(async () => arrive(berg));
  expect(result.current.stack[0].data.primary_name).toMatchObject({ first_name: "Karl", surname_list: [{ surname: "Berg" }] });
});

it("stays empty when the lookup fails", async () => {
  const { result } = renderHook(() => useDraftStack());
  await act(async () => { result.current.openDraft("person", undefined, { startName: Promise.reject(new Error("offline")) }); });
  expect(result.current.stack[0].data.primary_name).toMatchObject({ surname_list: [{ surname: "" }] });
});
