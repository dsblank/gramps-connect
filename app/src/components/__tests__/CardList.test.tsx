// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, fireEvent, renderWithProviders, screen } from "../../testUtils/renderWithProviders";

const fake = vi.hoisted(() => ({
  snapshot: {} as Record<string, unknown>,
  rows: [] as unknown[][],
  listeners: new Set<() => void>(),
  select: vi.fn(),
  selectRange: vi.fn(),
  toggleSelect: vi.fn(),
  selectAll: vi.fn(async () => {}),
  fetchEventParticipants: vi.fn(),
  ensureRows: vi.fn(),
  setSort: vi.fn(async () => {}),
  onDemand: false,
  fetchPersonPictures: vi.fn(),
  fetchStoryPictures: vi.fn(),
}));
vi.mock("../../auth/auth", async (original) => ({
  ...(await original<typeof import("../../auth/auth")>()),
  getToken: async () => "token",
}));
vi.mock("../../store/articleCards", () => ({
  fetchPersonPictures: fake.fetchPersonPictures,
  fetchStoryPictures: fake.fetchStoryPictures,
  fetchArticlePictures: vi.fn(),
}));
vi.mock("../../store/eventPrincipals", () => ({ fetchEventParticipants: fake.fetchEventParticipants }));
vi.mock("../related/MediaThumbnail", () => ({
  isThumbnailable: (mime: string) => /^image|pdf$/.test(mime),
  MediaThumbnail: ({ handle }: { handle: string }) => <i data-testid="photo">{handle}</i> }));
vi.mock("../../store/registry", () => ({
  getViewStore: () => ({
    subscribe: (l: () => void) => {
      fake.listeners.add(l);
      return () => fake.listeners.delete(l);
    },
    getSnapshot: () => fake.snapshot,
    getRows: (start: number, count: number) => fake.rows.slice(start, start + count),
    select: fake.select,
    selectRange: fake.selectRange,
    toggleSelect: fake.toggleSelect,
    selectAll: fake.selectAll,
    ensureRows: fake.ensureRows,
    setSort: fake.setSort,
    loadsOnDemand: () => fake.onDemand,
  }),
}));
vi.mock("../../store/placeIndex", async (original) => ({
  ...(await original<typeof import("../../store/placeIndex")>()),
  useDisplayFormatVersion: () => 0,
}));

import { CardList } from "../CardList";
import { CardSort } from "../CardSort";
import { publishTreeChange } from "../../store/treeChangeBus";
import { EVENT_VIEW, FAMILY_VIEW, MEDIA_VIEW, PERSON_VIEW, SOURCE_VIEW, STORY_VIEW, type ViewConfig } from "../../store/views";

function setSnapshot(changes: Record<string, unknown>) {
  if (typeof changes.selectedHandle === "string") changes = { selectedHandles: [changes.selectedHandle], ...changes };
  fake.snapshot = { ...fake.snapshot, ...changes };
  fake.listeners.forEach((l) => l());
}

function rowOf(view: ViewConfig, values: Record<string, unknown>, handle: string): unknown[] {
  return [...view.columns.map((c) => values[c.key] ?? null), handle];
}

function sources(n: number) {
  return Array.from({ length: n }, (_, i) => rowOf(SOURCE_VIEW, { title: `Source ${i + 1}`, author: i === 0 ? "Ann" : null }, `h${i}`));
}

beforeEach(() => {
  // jsdom has no scrollIntoView, which an opened Select calls.
  Element.prototype.scrollIntoView = () => {};
  fake.select.mockClear();
  fake.ensureRows.mockClear();
  fake.setSort.mockClear();
  fake.onDemand = false;
  fake.rows = sources(60);
  fake.snapshot = {
    orderBy: { column: "title", direction: "asc" },
    loadedCount: 60, totalCount: 60, whereExpr: null, pickerExpr: null, status: "ready", revision: 0,
    selectedIndex: 0, selectedIndices: [0], selectedHandle: "h0", selectedHandles: ["h0"],
  };
});

const cards = () => screen.getAllByRole("button").filter((b) => b.hasAttribute("aria-pressed"));

describe("CardList", () => {
  it("shows one page, with the first column as heading and empty columns left out", async () => {
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    expect(cards()).toHaveLength(24);
    expect(cards()[0].textContent).toBe("Source 1Author: Ann");
    expect(cards()[1].textContent).toBe("Source 2");
    expect(screen.getByText("1–24 of 60")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "3" }));
    expect(cards()).toHaveLength(12);
    await userEvent.click(cards()[5]);
    expect(fake.select).toHaveBeenCalledWith(53);
  });

  it("follows the selection, but starts a new search at its first page", () => {
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    act(() => setSnapshot({ selectedIndex: 30, selectedIndices: [30], selectedHandle: "h30" }));
    expect(screen.getByText("25–48 of 60")).toBeTruthy();
    act(() => setSnapshot({ whereExpr: "x", selectedIndex: 50, selectedIndices: [50], selectedHandle: "h50" }));
    expect(screen.getByText("1–24 of 60")).toBeTruthy();
    act(() => setSnapshot({ whereExpr: null, selectedIndex: 51, selectedIndices: [51], selectedHandle: "h51" }));
    expect(screen.getByText("49–60 of 60")).toBeTruthy();
  });

  it("stays on the page when the selected record only moves a place", async () => {
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    await userEvent.click(screen.getByRole("button", { name: "2" }));
    act(() => setSnapshot({ selectedIndex: 1, selectedIndices: [1] }));
    expect(screen.getByText("25–48 of 60")).toBeTruthy();
  });

  it("asks for the rows of this page and the next, and offers no last page", async () => {
    fake.onDemand = true;
    fake.snapshot = { ...fake.snapshot, totalCount: 100_000 };
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    expect(fake.ensureRows).toHaveBeenLastCalledWith(48);
    expect(screen.queryByRole("button", { name: "4167" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(fake.ensureRows).toHaveBeenLastCalledWith(72);
  });

  it("offers the last page where getting there is cheap", async () => {
    fake.snapshot = { ...fake.snapshot, totalCount: 100_000 };
    const { unmount } = renderWithProviders(<CardList view={SOURCE_VIEW} />);
    await userEvent.click(screen.getByRole("button", { name: "4167" }));
    expect(screen.getByText("99,985–100,000 of 100,000")).toBeTruthy();
    unmount();
    fake.onDemand = true;
    fake.snapshot = { ...fake.snapshot, totalCount: 2400 };
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    expect(screen.getByRole("button", { name: "100" })).toBeTruthy();
  });

  it("reverses the order, and starts it at the first page without loading up to the old one", async () => {
    fake.onDemand = true;
    renderWithProviders(<><CardSort view={SOURCE_VIEW} /><CardList view={SOURCE_VIEW} /></>);
    await userEvent.click(screen.getByRole("button", { name: "3" }));
    await userEvent.click(screen.getByRole("button", { name: "Reverse order" }));
    expect(fake.setSort).toHaveBeenLastCalledWith("title", "desc");
    fake.ensureRows.mockClear();
    act(() => setSnapshot({ orderBy: { column: "title", direction: "desc" }, selectedIndex: 59 }));
    expect(screen.getByText("1–24 of 60")).toBeTruthy();
    expect(fake.ensureRows.mock.calls.every(([rows]) => rows === 48)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Reverse order" }));
    expect(fake.setSort).toHaveBeenLastCalledWith("title", "asc");
  });

  it("sorts by the columns the table's headers do", async () => {
    fake.snapshot = { ...fake.snapshot, orderBy: { column: "change", direction: "desc" }, totalCount: 100_000 };
    renderWithProviders(<CardSort view={PERSON_VIEW} />);
    await userEvent.click(screen.getByRole("textbox", { name: "Sort by" }));
    const birth = screen.getByRole("option", { name: "Birth", hidden: true });
    expect(birth.hasAttribute("data-combobox-disabled")).toBe(true);
    await userEvent.click(screen.getByRole("option", { name: "Name", hidden: true }));
    expect(fake.setSort).toHaveBeenCalledWith("surname", "asc");
  });

  it("can always go back to the list's own order, by a column that isn't shown", async () => {
    fake.snapshot = { ...fake.snapshot, orderBy: { column: "change", direction: "asc" } };
    renderWithProviders(<CardSort view={FAMILY_VIEW} />);
    await userEvent.click(screen.getByRole("textbox", { name: "Sort by" }));
    await userEvent.click(screen.getByRole("option", { name: "Gramps ID", hidden: true }));
    expect(fake.setSort).toHaveBeenCalledWith("gramps_id", "asc");
  });

  it("doesn't load its way down to a record far down the list", () => {
    fake.onDemand = true;
    fake.snapshot = { ...fake.snapshot, totalCount: 100_000 };
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    act(() => setSnapshot({ selectedIndex: 70_000, selectedIndices: [70_000], selectedHandle: "far" }));
    expect(screen.getByText("1–24 of 100,000")).toBeTruthy();
    expect(fake.ensureRows).toHaveBeenLastCalledWith(48);
    act(() => setSnapshot({ selectedIndex: 2400, selectedIndices: [2400], selectedHandle: "near" }));
    expect(fake.ensureRows).toHaveBeenLastCalledWith(2448);
  });

  it("holds the place of cards that aren't loaded yet", () => {
    fake.rows = sources(5);
    fake.snapshot = { ...fake.snapshot, loadedCount: 5 };
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    expect(cards()).toHaveLength(5);
    expect(screen.getAllByText("loading…")).toHaveLength(19);
  });

  it("asks for a page's photos once, and again for someone whose record changed", async () => {
    const person = (i: number, change: number) => rowOf(PERSON_VIEW, { surname: "S", change }, `p${i}`);
    fake.rows = [person(0, 1), person(1, 1)];
    fake.snapshot = { ...fake.snapshot, loadedCount: 2, totalCount: 2 };
    fake.fetchPersonPictures.mockImplementation(async (_token: string, handles: string[]) =>
      new Map(handles.map((h) => [h, { photo: h === "p1" ? { handle: "m1", private: false } : null, gender: 1 }])));
    renderWithProviders(<CardList view={PERSON_VIEW} />);
    expect((await screen.findAllByTestId("photo")).map((p) => p.textContent)).toEqual(["m1"]);
    act(() => setSnapshot({ revision: 1 }));
    expect(fake.fetchPersonPictures).toHaveBeenCalledTimes(1);
    fake.rows = [person(0, 2), person(1, 1)];
    await act(async () => setSnapshot({ revision: 2 }));
    expect(fake.fetchPersonPictures).toHaveBeenCalledTimes(2);
    expect(fake.fetchPersonPictures).toHaveBeenLastCalledWith("token", ["p0"]);
  });

  it("shows a figure by gender for people without a photo, the partners of a family by their own", async () => {
    fake.rows = [rowOf(FAMILY_VIEW, { change: 1, father_name: { first_name: "A", surname_list: [] }, mother_name: { first_name: "B", surname_list: [] }, father_handle: "p1", mother_handle: "p2" }, "f")];
    fake.snapshot = { ...fake.snapshot, loadedCount: 1, totalCount: 1 };
    fake.fetchPersonPictures.mockResolvedValue(new Map([["p1", { photo: null, gender: 0 }], ["p2", { photo: null, gender: 2 }]]));
    renderWithProviders(<CardList view={FAMILY_VIEW} />);
    const icons = await screen.findAllByRole("img") as HTMLImageElement[];
    expect(icons.map((i) => i.alt)).toEqual(["female", "unknown gender"]);
    // Each shirt really is recolored: the icon file still has these blues.
    expect(decodeURIComponent(icons[0].src)).toContain("#8c4f38");
    expect(icons.every((i) => !/#3b74bc|#2d5990|#204a87/i.test(decodeURIComponent(i.src)))).toBe(true);
  });

  it("asks again when a person changes elsewhere, keeping the photo meanwhile", async () => {
    fake.rows = [rowOf(PERSON_VIEW, { change: 1 }, "p1")];
    fake.snapshot = { ...fake.snapshot, loadedCount: 1, totalCount: 1 };
    fake.fetchPersonPictures.mockResolvedValue(new Map([["p1", { photo: { handle: "m1", private: false }, gender: 0 }]]));
    fake.fetchPersonPictures.mockClear();
    renderWithProviders(<CardList view={PERSON_VIEW} />);
    await screen.findByTestId("photo");
    act(() => publishTreeChange({ table: "note", handle: "n", op: "UPDATE", changedBy: null }));
    expect(fake.fetchPersonPictures).toHaveBeenCalledTimes(1);
    await act(async () => publishTreeChange({ table: "person", handle: "p1", op: "UPDATE", changedBy: null }));
    expect(screen.getByTestId("photo").textContent).toBe("m1");
    expect(fake.fetchPersonPictures).toHaveBeenCalledTimes(2);
  });

  it("scrolls to a card selected from elsewhere, once those above it have loaded, but not when turning pages", async () => {
    // Ten to a screen, 100px each, in a pane 1000px high.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const grid = this.parentElement;
      const pane = grid?.parentElement;
      if (!this.matches("[class*=card]") || !grid || !pane) return { top: 0, bottom: 1000 } as DOMRect;
      const top = [...grid.children].indexOf(this) * 100 - pane.scrollTop;
      return { top, bottom: top + 100 } as DOMRect;
    });
    const all = fake.rows;
    const { container } = renderWithProviders(<CardList view={SOURCE_VIEW} />);
    const pane = container.querySelector("[class*=scroll]")!;
    expect(pane.scrollTop).toBe(0);
    fake.rows = all.slice(0, 30);
    act(() => setSnapshot({ selectedHandle: "h44", selectedIndex: 44, revision: 1 }));
    expect(screen.getByText("25–48 of 60")).toBeTruthy();
    expect(pane.scrollTop).toBe(1104);
    // The rest arrive: looked at again, then left alone.
    pane.scrollTop = 0;
    fake.rows = all;
    act(() => setSnapshot({ revision: 2 }));
    expect(pane.scrollTop).toBe(1104);
    pane.scrollTop = 300;
    act(() => setSnapshot({ revision: 3 }));
    expect(pane.scrollTop).toBe(300);
    vi.restoreAllMocks();
  });

  it("shows a story's image, and no empty tile for one without", async () => {
    fake.rows = ["s1", "s2"].map((h) => rowOf(STORY_VIEW, { title: JSON.stringify({ title: `Story ${h}` }), change: 1 }, h));
    fake.snapshot = { ...fake.snapshot, loadedCount: 2, totalCount: 2 };
    fake.fetchStoryPictures.mockResolvedValue(new Map([["s1", { photo: { handle: "m1", private: false } }], ["s2", { photo: null }]]));
    const { container } = renderWithProviders(<CardList view={STORY_VIEW} />);
    expect((await screen.findAllByTestId("photo")).map((p) => p.textContent)).toEqual(["m1"]);
    expect(container.querySelectorAll('[class*="photo"]')).toHaveLength(1);
    expect(screen.getByText("Story s2")).toBeTruthy();
  });

  it("shows a thumbnail of each file that has one, without asking the server about them", () => {
    fake.rows = [["m1", "image/jpeg"], ["m2", "audio/mpeg"], ["m3", "application/pdf"]].map(([h, mime]) => rowOf(MEDIA_VIEW, { desc: h, mime }, h));
    fake.snapshot = { ...fake.snapshot, loadedCount: 3, totalCount: 3 };
    fake.fetchPersonPictures.mockClear();
    renderWithProviders(<CardList view={MEDIA_VIEW} />);
    expect(screen.getAllByTestId("photo").map((p) => p.textContent)).toEqual(["m1", "m3"]);
    expect(fake.fetchPersonPictures).not.toHaveBeenCalled();
  });

  it("names who an event is about, the first few of many", async () => {
    const name = (first: string) => ({ first_name: first, surname_list: [] });
    fake.rows = [rowOf(EVENT_VIEW, { description: "Wed" }, "e1"), rowOf(EVENT_VIEW, { description: "Census" }, "e2")];
    fake.snapshot = { ...fake.snapshot, loadedCount: 2, totalCount: 2 };
    fake.fetchEventParticipants.mockResolvedValue(new Map([
      ["e1", [[name("Abe"), name("Mary")]]],
      ["e2", ["A", "B", "C", "D", "E"].map((n) => [name(n)])],
    ]));
    renderWithProviders(<CardList view={EVENT_VIEW} />);
    expect(await screen.findByText(/Abe & .*Mary/)).toBeTruthy();
    expect(screen.getByText(/and 2 more/).textContent).not.toContain("D");
  });

  it("selects with Shift, Ctrl and Ctrl+A like the table, by handle", async () => {
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    fireEvent.click(cards()[3], { shiftKey: true });
    expect(fake.selectRange).toHaveBeenCalledWith(3);
    fireEvent.click(cards()[4], { ctrlKey: true });
    expect(fake.toggleSelect).toHaveBeenCalledWith(4);
    expect(fake.select).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });
    expect(fake.selectAll).toHaveBeenCalledTimes(1);
    act(() => setSnapshot({ selectedHandle: "h2", selectedHandles: ["h0", "h2"], selectedIndices: [0, 9], selectedIndex: 9 }));
    expect(cards().flatMap((c, i) => (c.hasAttribute("data-selected") ? [i] : []))).toEqual([0, 2]);
  });

  it("stays on the page when a card there is deselected and another page's is left", async () => {
    renderWithProviders(<CardList view={SOURCE_VIEW} />);
    await userEvent.click(screen.getByRole("button", { name: "2" }));
    act(() => setSnapshot({ selectedHandle: "h30", selectedHandles: ["h0", "h30"], selectedIndex: 30, selectedIndices: [0, 30] }));
    act(() => setSnapshot({ selectedHandle: "h0", selectedHandles: ["h0"], selectedIndex: 0, selectedIndices: [0] }));
    expect(screen.getByText("25–48 of 60")).toBeTruthy();
  });

  it("heads a family with both partners and their photos", async () => {
    const name = (first: string, surname: string) => JSON.stringify({
      first_name: first, surname_list: [{ surname, primary: true, prefix: "", connector: "" }],
    });
    fake.rows = [rowOf(FAMILY_VIEW, { father_name: name("Abe", "Lincoln"), mother_name: name("Mary", "Todd"), father_handle: "p1", mother_handle: "p2" }, "f")];
    fake.snapshot = { ...fake.snapshot, loadedCount: 1, totalCount: 1 };
    fake.fetchPersonPictures.mockImplementation(async (_token: string, handles: string[]) =>
      new Map(handles.map((h) => [h, { photo: { handle: `photo-${h}`, private: false }, gender: 2 }])));
    renderWithProviders(<CardList view={FAMILY_VIEW} />);
    expect((await screen.findAllByTestId("photo")).map((p) => p.textContent)).toEqual(["photo-p1", "photo-p2"]);
    expect(cards()[0].textContent).toMatch(/Abe.*Mary|Lincoln.*Todd/);
    expect(cards()[0].textContent).not.toContain("Mother");
  });
});
