// @vitest-environment jsdom
import { fireEvent, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { factsOf, formatFact, parseFact, withFact } from "../../../store/board/facts";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";

const date = { modifier: 0, quality: 0, calendar: 0, dateval: [12, 3, 1923, false], text: "", sortval: 2423490, newyear: 0 };
const store = vi.hoisted(() => ({ citation: {} as Record<string, unknown>, post: vi.fn(), undo: vi.fn() }));
vi.mock("../../../store/board/records", async (real) => ({ ...(await real<object>()), loadRecords: async () => ({ C: store.citation }) }));
vi.mock("../../../store/livingPeople", async (real) => ({
  ...(await real<object>()),
  peopleTiedTo: async () => [
    { handle: "a", id: "I1", name: "Ann", birth: null, death: null },
    { handle: "b", id: "I2", name: "Bob", birth: null, death: { ...date, dateval: [0, 0, 1915, false], sortval: 2420499 } },
    { handle: "c", id: "I3", name: "Cat", birth: null, death: null },
  ],
}));
vi.mock("../../../store/transactionsApi", async (real) => ({ ...(await real<object>()), postTransaction: store.post }));
vi.mock("../../undoNotice", () => ({ showUndoNotice: store.undo }));
vi.mock("../PersonPickDialog", () => ({ PersonPickDialog: () => null }));

vi.mock("../../../auth/auth", async (real) => ({ ...(await real<object>()), getToken: async () => "token" }));
vi.mock("../../../store/viewableImage", () => ({ fetchViewableImage: async (handle: string) => ({ blob: { handle }, converted: false }) }));
// jsdom has no layout, which the zoom library needs.
vi.mock("react-zoom-pan-pinch", () => ({
  TransformWrapper: ({ children }: { children: (c: unknown) => React.ReactNode }) => <>{children({ state: { scale: 1 } })}</>,
  TransformComponent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { WhoWasLivingDialog } from "../WhoWasLivingDialog";

const open = async (images?: string[]) => {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderWithProviders(<WhoWasLivingDialog handle="C" citing={{ person: [], family: [], event: [] }} images={images} onClose={onClose} onSaved={onSaved} />);
  await screen.findByText("Ann");
  return { onClose, onSaved };
};
const pick = (who: string, what: string) => fireEvent.click(within(screen.getByRole("radiogroup", { name: who })).getByLabelText(what));
const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

describe("WhoWasLivingDialog", () => {
  beforeEach(() => {
    store.citation = { _class: "Citation", handle: "C", gramps_id: "C1", date, attribute_list: withFact([], null, parseFact("Alive (I3); Direct")) };
    store.post.mockReset().mockResolvedValue(["saved"]);
    store.undo.mockReset();
  });
  it("saves everyone in one change that can be undone", async () => {
    const { onClose, onSaved } = await open();
    expect(saveButton().disabled).toBe(true);
    pick("Ann", "Living");
    pick("Bob", "Deceased");
    fireEvent.click(saveButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(store.post).toHaveBeenCalledOnce();
    const [item] = store.post.mock.calls[0][0];
    expect(item.old).toBe(store.citation);
    expect(factsOf(item.new).map((f) => formatFact(f.fact))).toEqual(["Alive (I3, I1); Direct", "Deceased (I2)"]);
    expect(store.undo.mock.calls[0][0].transaction).toEqual(["saved"]);
    expect(onSaved).toHaveBeenCalled();
  });
  it("has nothing to save once a choice is put back", async () => {
    await open();
    pick("Cat", "Not said");
    expect(saveButton().disabled).toBe(false);
    pick("Cat", "Living");
    expect(saveButton().disabled).toBe(true);
  });
  it("points out a date that says otherwise", async () => {
    await open();
    expect(screen.queryByText(/different date for their death/)).toBeNull();
    pick("Bob", "Living");
    expect(screen.getByText(/different date for their death/)).toBeTruthy();
  });
  it("marks the rest as living, but nobody the tree has dead by then", async () => {
    store.citation = { ...store.citation, attribute_list: [] };
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Mark the other 2 as living" }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(store.post).toHaveBeenCalled());
    expect(factsOf(store.post.mock.calls[0][0][0].new).map((f) => formatFact(f.fact))).toEqual(["Alive (I1, I3)"]);
  });
  it("stays open with the choices when saving fails", async () => {
    store.post.mockRejectedValue(new Error("no"));
    const { onClose } = await open();
    pick("Ann", "Living");
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
  });
  it("shows the citation's images beside the people, keeping the choices from one to the next", async () => {
    URL.createObjectURL = vi.fn((blob) => `blob:${(blob as unknown as { handle: string }).handle}`);
    URL.revokeObjectURL = vi.fn();
    const shown = (handle: string) => waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toBe(`blob:${handle}`));
    await open(["M1", "M2", "M1"]);
    await shown("M1");
    expect(screen.getByText("1 / 2")).toBeTruthy();
    pick("Ann", "Living");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await shown("M2");
    expect(saveButton().disabled).toBe(false);
  });
  it("has no image controls when the citation has no image", async () => {
    await open();
    expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
  });
});
