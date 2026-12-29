// @vitest-environment jsdom
// Places of the same name are told apart by the automatic title in the
// place pickers, both in the results and once one is picked.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewStore } from "../../store/viewStore";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue(null),
}));
const settings = vi.hoisted(() => ({ auto: true }));
vi.mock("../../store/displaySettings", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store/displaySettings")>();
  const on = real.getDisplaySettings();
  const both = { on: { ...on, place: { ...on.place, auto: true } }, off: { ...on, place: { ...on.place, auto: false } } };
  return { ...real, loadDisplaySettings: vi.fn().mockResolvedValue(undefined), getDisplaySettings: () => (settings.auto ? both.on : both.off) };
});
const PLACES = vi.hoisted(() => [
  { handle: "N1", gramps_id: "P1", title: "Nørre Vium", name: { value: "Nørre Vium" }, placeref_list: [{ ref: "R" }] },
  { handle: "N2", gramps_id: "P2", title: "Nørre Vium", name: { value: "Nørre Vium" }, placeref_list: [{ ref: "A" }] },
]);
vi.mock("../../store/listSearch", () => ({ searchList: vi.fn(async () => ({ items: PLACES, totalCount: 2 })) }));
vi.mock("../../store/objectsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../store/objectsApi")>()),
  fetchPlainObject: vi.fn(async (_token: string, _view: unknown, handle: string) => PLACES.find((p) => p.handle === handle)),
}));
vi.mock("../PlaceEditDialog", () => ({ PlaceEditDialog: () => null }));

import { attachDisplayStores } from "../../store/placeIndex";
import { EventPlaceField, type EventPlaceValue } from "../EventPlaceField";
import { pickerResultLabel } from "../RefPickerField";

const ROWS: [string, string, string | null][] = [
  ["R", "Ringkøbing", null], ["A", "Aalborg", null], ["N1", "Nørre Vium", "R"], ["N2", "Nørre Vium", "A"],
];
/** A Places cache that has loaded nothing until `load()`. */
function placeStore() {
  let loaded = 0;
  const listeners = new Set<() => void>();
  const store = {
    getSnapshot: () => ({ loadedCount: loaded, totalCount: ROWS.length, revision: loaded, whereExpr: null, pickerExpr: null, status: "idle" }),
    ensureLoaded: vi.fn().mockResolvedValue(undefined),
    subscribe: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
    hasWholeTreeRows: () => true,
    unfilteredCounts: () => ({ loaded, total: ROWS.length }),
    readColumns: () => ROWS.map(([handle, name, parent]) => [
      handle, JSON.stringify({ value: name, lang: "" }), "[]", 0, JSON.stringify(parent ? [{ ref: parent }] : []), name, handle,
    ]),
  } as unknown as ViewStore;
  return { store, load: () => { loaded = ROWS.length; for (const fn of listeners) fn(); } };
}

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});
const cache = placeStore();
attachDisplayStores({ place: cache.store, event: placeStore().store });
beforeEach(() => { settings.auto = true; });
afterEach(cleanup);

function Field() {
  const [value, setValue] = useState<EventPlaceValue | null>(null);
  return <MantineProvider><EventPlaceField id="birth" label="Birth place" value={value} onChange={setValue} /></MantineProvider>;
}

describe("place pickers with automatic place titles", () => {
  it("shows the enclosing places in the results, once the Places cache lands, and on the picked place", async () => {
    render(<Field />);
    fireEvent.click(screen.getByText("Select existing…"));
    expect(await screen.findByText("[P1] Nørre Vium")).toBeTruthy();
    act(() => cache.load());
    expect(screen.getByText("[P1] Nørre Vium, Ringkøbing")).toBeTruthy();
    fireEvent.click(screen.getByText("[P2] Nørre Vium, Aalborg"));
    expect(await screen.findByText("Nørre Vium, Aalborg")).toBeTruthy();
  });

  it("keeps to the stored title with automatic titles off", () => {
    settings.auto = false;
    expect(pickerResultLabel("place", { ...PLACES[0], title: "My own title" })).toBe("[P1] My own title");
  });
});
