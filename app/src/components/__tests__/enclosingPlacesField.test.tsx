// @vitest-environment jsdom
// Enclosing places in the place editors (#400): picking or creating one,
// the title following along, and a place never ending up inside itself.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewStore } from "../../store/viewStore";

type Raw = Record<string, unknown> & { handle: string };
const place = (handle: string, name: string, parents: unknown[] = [], title = name): Raw => ({
  _class: "Place", handle, gramps_id: `ID_${handle}`, title, name: { _class: "PlaceName", value: name },
  placeref_list: parents.map((p) => (typeof p === "string" ? { _class: "PlaceRef", ref: p } : p)),
});
const db = vi.hoisted(() => new Map<string, any>());
const api = vi.hoisted(() => ({ createObjects: vi.fn(async (_t: string, _o: any[]) => []), updateObject: vi.fn(async (_t: string, _v: unknown, _h: string, _o: any) => []) }));
const show = vi.hoisted(() => vi.fn());

vi.mock("@mantine/notifications", () => ({ notifications: { show } }));
vi.mock("../../auth/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../auth/auth")>()),
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue(null),
}));
vi.mock("../../store/objectsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../store/objectsApi")>()),
  ...api,
  fetchPlainObject: vi.fn(async (_t: string, _v: unknown, handle: string) => {
    if (!db.has(handle)) throw new Error("404");
    return structuredClone(db.get(handle));
  }),
}));
vi.mock("../../store/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../store/api")>()),
  fetchPage: vi.fn(async (_v: unknown, _t: string, _a: unknown, _c: boolean, expr: string) => {
    const item = db.get(/"(.*)"/.exec(expr)![1]);
    return { page: { items: item ? [item] : [], next_after: null } };
  }),
}));
vi.mock("../../store/registry", () => ({
  getViewStore: () => ({ subscribe: () => () => {}, getSnapshot: () => null, requeryDebounced: () => {}, ensureLoaded: async () => {} }),
}));
vi.mock("../../store/placeTitlesBelow", () => ({ prepareTitlesBelow: vi.fn(async () => async () => {}) }));
// Every saved place, one button each.
vi.mock("../RecordPicker", () => ({
  RecordPicker: ({ onPick }: { onPick: (item: unknown) => void }) => (
    <>{[...db.values()].map((p) => <button key={p.handle} onClick={() => onPick(p)}>pick {p.handle}</button>)}</>
  ),
}));

import { useDraftStack, type UseDraftStack } from "../../store/draftStack";
import { attachDisplayStores } from "../../store/placeIndex";
import { EditDialogs } from "../EditDialogs";
import { PlaceEditDialog } from "../PlaceEditDialog";

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});
// The Places cache never loads: enclosing places are fetched one by one.
const empty = {
  getSnapshot: () => EMPTY, ensureLoaded: async () => {}, subscribe: () => () => {},
  hasWholeTreeRows: () => true, unfilteredCounts: () => ({ loaded: 0, total: 0 }),
} as unknown as ViewStore;
const EMPTY = { loadedCount: 0, totalCount: 0, revision: 0, whereExpr: null, pickerExpr: null, status: "idle" };
attachDisplayStores({ place: empty, event: empty });

beforeEach(() => {
  db.clear();
  for (const p of [
    place("IL", "Illinois"), place("SANG", "Sangamon", ["IL"], "Sangamon, Illinois"),
    place("SPR", "Springfield", ["SANG"], "Springfield, Sangamon, Illinois"),
  ]) db.set(p.handle, p);
  api.createObjects.mockClear();
  api.updateObject.mockClear();
  show.mockClear();
});
afterEach(cleanup);

let stack: UseDraftStack;
function App() {
  stack = useDraftStack();
  return <MantineProvider><EditDialogs draftStack={stack} /></MantineProvider>;
}
const data = (handle: string) => stack.stack.find((d) => d.handle === handle)!.data as any;
const dialog = (name: string) => within(screen.getAllByRole("dialog", { name, hidden: true }).slice(-1)[0]);
type Scope = ReturnType<typeof dialog>;
const section = (d: Scope) => within(d.getByText("Enclosing places").parentElement!);
const type = (d: Scope, label: string, value: string) => fireEvent.change(d.getAllByLabelText(label)[0], { target: { value } });
const pick = (d: Scope, handle: string) => {
  fireEvent.click(section(d).getByText("Select existing…"));
  fireEvent.click(section(d).getByText(`pick ${handle}`));
};

async function newPlace(name: string) {
  render(<App />);
  let handle = "";
  act(() => { handle = stack.openDraft("place"); });
  fireEvent.click(await screen.findByText(/Add manually/));
  type(dialog("New Place"), "Name", name);
  return handle;
}

describe("the main place editor", () => {
  it("adds an existing enclosing place, and the title follows", async () => {
    const handle = await newPlace("Chatham");
    pick(dialog("New Place"), "SANG");
    await waitFor(() => expect(data(handle).title).toBe("Chatham, Sangamon, Illinois"));
    await act(async () => { await stack.saveAll(); });
    expect(api.createObjects.mock.calls[0][1]).toMatchObject([
      { handle, title: "Chatham, Sangamon, Illinois", placeref_list: [{ _class: "PlaceRef", ref: "SANG" }] },
    ]);
  });

  it("creates the enclosing place too: its name reaches the title before it's saved, and it's saved first", async () => {
    const handle = await newPlace("Chatham");
    fireEvent.click(section(dialog("New Place")).getByText("+ New Place"));
    const county = stack.stack[1].handle;
    fireEvent.click(await screen.findByText(/Add manually/));
    expect(data(handle).title).toBe("Chatham");
    type(dialog("New Place"), "Name", "Menard");
    await waitFor(() => expect(data(handle).title).toBe("Chatham, Menard"));
    pick(dialog("New Place"), "IL");
    await waitFor(() => expect(data(handle).title).toBe("Chatham, Menard, Illinois"));
    expect(data(county).title).toBe("Menard, Illinois");
    await act(async () => { await stack.saveAll(); });
    expect(api.createObjects).toHaveBeenCalledTimes(1);
    expect(api.createObjects.mock.calls[0][1].map((o) => o.handle)).toEqual([county, handle]);
  });

  it("takes a cancelled new enclosing place back out of the list and the title", async () => {
    const handle = await newPlace("Chatham");
    fireEvent.click(section(dialog("New Place")).getByText("+ New Place"));
    fireEvent.click(await screen.findByText(/Add manually/));
    type(dialog("New Place"), "Name", "Menard");
    await waitFor(() => expect(data(handle).title).toBe("Chatham, Menard"));
    act(() => stack.closeDraft(stack.stack[1].handle));
    await waitFor(() => expect(data(handle).title).toBe("Chatham"));
    expect(data(handle).placeref_list).toEqual([]);
  });

  it("keeps a title typed by hand", async () => {
    const handle = await newPlace("Chatham");
    type(dialog("New Place"), "Title", "Grandma's town");
    pick(dialog("New Place"), "SANG");
    expect(await screen.findByText(/Chatham, Sangamon, Illinois/)).toBeTruthy(); // offered, not applied
    expect(data(handle).title).toBe("Grandma's town");
  });

  async function edit(handle: string) {
    render(<App />);
    act(() => stack.openEditDraft("place", handle));
    await waitFor(() => expect(stack.stack[0].status).toBe("ready"));
  }

  it("refuses a place inside the one being edited, and adds nothing", async () => {
    await edit("IL");
    pick(dialog("Edit Place"), "SPR");
    await waitFor(() => expect(show).toHaveBeenCalled());
    expect(data("IL").placeref_list).toEqual([]);
  });

  it("refuses a loop through an enclosing place that isn't saved yet", async () => {
    await edit("SPR");
    fireEvent.click(section(dialog("Edit Place")).getByText("+ New Place"));
    const added = stack.stack[1].handle;
    fireEvent.click(await screen.findByText(/Add manually/));
    pick(dialog("New Place"), "SPR");
    await waitFor(() => expect(show).toHaveBeenCalled());
    expect(data(added).placeref_list ?? []).toEqual([]);
  });

  it("changes nothing just by opening a place, and rebuilds the title when one is removed", async () => {
    await edit("SPR");
    const d = dialog("Edit Place");
    expect(await section(d).findByText(/Sangamon/)).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(data("SPR")).toEqual(db.get("SPR"));
    fireEvent.click(section(d).getByLabelText("Remove"));
    await waitFor(() => expect(data("SPR").title).toBe("Springfield"));
    expect(data("SPR").placeref_list).toEqual([]);
  });

  it("removes only the entry clicked when a place is listed twice, keeping the other's date", async () => {
    const date = { _class: "Date", dateval: [0, 0, 1900, false], modifier: 0, quality: 0, calendar: 0, sortval: 2415021, text: "", newyear: 0 };
    db.set("TWICE", place("TWICE", "Twice", ["IL", { _class: "PlaceRef", ref: "IL", date }]));
    await edit("TWICE");
    const s = section(dialog("Edit Place"));
    expect(s.getByText("1900")).toBeTruthy();
    fireEvent.click(s.getAllByLabelText("Remove")[0]);
    expect(data("TWICE").placeref_list).toEqual([{ _class: "PlaceRef", ref: "IL", date }]);
  });
});

describe("the birth/death place editor", () => {
  let current: any;
  function Small({ start, isNew }: { start: Record<string, unknown>; isNew: boolean }) {
    const [value, setValue] = useState(start);
    current = value;
    return (
      <MantineProvider>
        <PlaceEditDialog stackId="p" opened title="Place" isNew={isNew} data={value} onDone={() => {}} onChange={(patch) => setValue((v) => ({ ...v, ...patch }))} />
      </MantineProvider>
    );
  }

  it("picks an existing enclosing place, and the title follows", async () => {
    render(<Small isNew start={place("NEW", "Chatham")} />);
    const d = dialog("Place");
    expect(section(d).queryByText("+ New Place")).toBeNull();
    pick(d, "SANG");
    await waitFor(() => expect(current.title).toBe("Chatham, Sangamon, Illinois"));
    expect(current.placeref_list).toEqual([{ _class: "PlaceRef", ref: "SANG" }]);
  });

  it("refuses a place inside the one being edited", async () => {
    render(<Small isNew={false} start={db.get("IL")} />);
    pick(dialog("Place"), "SPR");
    await waitFor(() => expect(show).toHaveBeenCalled());
    expect(current.placeref_list).toEqual([]);
  });
});
