// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import { PLACE_VIEW } from "../../../store/views";

vi.mock("../../../auth/auth", () => ({ getToken: vi.fn(async () => "tok") }));
vi.mock("../../../store/objectsApi", () => ({ fetchPlainObject: vi.fn(), updateObject: vi.fn(async () => []) }));
vi.mock("../../../store/mergeApi", () => ({
  mergeObjects: vi.fn(async () => {}),
  mergeTags: vi.fn(async () => {}),
  mergeMessageFor: () => "Choose the place to keep.",
}));
vi.mock("../../../store/mergeUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../store/mergeUndo")>()),
  fetchMergeTransaction: vi.fn(async () => null),
}));
vi.mock("../../undoNotice", () => ({ showUndoNotice: vi.fn() }));
const store = { requeryDebounced: vi.fn(), removeDeleted: vi.fn(), navigateToHandle: vi.fn(async () => true) };
vi.mock("../../../store/registry", () => ({ getViewStore: vi.fn(() => store) }));

import { fetchPlainObject, updateObject } from "../../../store/objectsApi";
import { mergeObjects } from "../../../store/mergeApi";
import { fetchMergeTransaction } from "../../../store/mergeUndo";
import { showUndoNotice } from "../../undoNotice";
import { MergeDialog } from "../MergeDialog";

const name = (value: string) => ({ _class: "PlaceName", value, date: null, lang: "" });
const place = (handle: string, value: string, title: string, alt_names: unknown[] = []) =>
  ({ handle, gramps_id: handle, title, name: name(value), alt_names });

/** Fetches return `before` for each place until the merge, then the kept
 * place as Gramps leaves it: the other name added to its alternate names. */
function serve(a: Record<string, unknown>, b: Record<string, unknown>) {
  let merged = false;
  vi.mocked(mergeObjects).mockImplementation(async () => { merged = true; });
  vi.mocked(fetchPlainObject).mockImplementation(async (_t, _v, handle) => {
    if (merged && handle === "A") return { ...a, alt_names: [...(a.alt_names as unknown[]), b.name] };
    return handle === "A" ? a : b;
  });
}

describe("MergeDialog: the removed place's name", () => {
  beforeEach(() => {
    vi.mocked(fetchPlainObject).mockReset();
    vi.mocked(updateObject).mockClear();
    vi.mocked(mergeObjects).mockReset();
  });

  it("starts unticked for the same name written differently, and takes it back out", async () => {
    serve(place("A", "Indiana", "Indiana, USA"), place("B", ", , indiana", ", , Indiana"));
    const user = userEvent.setup();
    renderWithProviders(<MergeDialog opened onClose={() => {}} view={PLACE_VIEW} handles={["A", "B"]} onMerged={() => {}} />);

    await user.click(await screen.findByRole("radio", { name: /Indiana, USA/ }));
    const keep = screen.getByRole("checkbox", { name: /Keep ", , indiana" as an alternate name/ });
    expect(keep).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Merge" }));

    await vi.waitFor(() => expect(updateObject).toHaveBeenCalled());
    const [, , handle, data] = vi.mocked(updateObject).mock.calls[0];
    expect(handle).toBe("A");
    expect(data.alt_names).toEqual([]);
  });

  it("starts ticked for a different name, and leaves it", async () => {
    serve(place("A", "Kentucky", "Kentucky, USA"), place("B", "Kentuky", "Kentuky"));
    const user = userEvent.setup();
    renderWithProviders(<MergeDialog opened onClose={() => {}} view={PLACE_VIEW} handles={["A", "B"]} onMerged={() => {}} />);

    await user.click(await screen.findByRole("radio", { name: /Kentucky, USA/ }));
    expect(screen.getByRole("checkbox", { name: /Keep "Kentuky"/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Merge" }));

    await vi.waitFor(() => expect(mergeObjects).toHaveBeenCalled());
    expect(updateObject).not.toHaveBeenCalled();
  });

  it("selects the place that was kept, not the first row", async () => {
    serve(place("A", "Kentucky", "Kentucky, USA"), place("B", "Kentuky", "Kentuky"));
    store.navigateToHandle.mockClear();
    store.removeDeleted.mockClear();
    const user = userEvent.setup();
    renderWithProviders(<MergeDialog opened onClose={() => {}} view={PLACE_VIEW} handles={["B", "A"]} onMerged={() => {}} />);

    await user.click(await screen.findByRole("radio", { name: /Kentucky, USA/ }));
    await user.click(screen.getByRole("button", { name: "Merge" }));

    await vi.waitFor(() => expect(store.navigateToHandle).toHaveBeenCalledWith("A", { dropWhereExpr: false, dropPickerFilter: false }));
    expect(store.removeDeleted).toHaveBeenCalledWith(["B"]);
  });

  it("isn't offered when the kept place already has that name", async () => {
    serve(place("A", "Kentucky", "Kentucky, USA", [name("KY")]), place("B", "KY", "KY"));
    const user = userEvent.setup();
    renderWithProviders(<MergeDialog opened onClose={() => {}} view={PLACE_VIEW} handles={["A", "B"]} onMerged={() => {}} />);

    await user.click(await screen.findByRole("radio", { name: /Kentucky, USA/ }));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("offers one Undo for the merge and the name taken back out", async () => {
    serve(place("A", "Indiana", "Indiana, USA"), place("B", ", , indiana", ", , Indiana"));
    const mergeTx = [
      { type: "update" as const, _class: "Place", handle: "A", old: { v: 0 }, new: { v: 1 } },
      { type: "delete" as const, _class: "Place", handle: "B", old: { v: "b" }, new: null },
    ];
    vi.mocked(fetchMergeTransaction).mockResolvedValueOnce(mergeTx);
    vi.mocked(updateObject).mockResolvedValueOnce([{ type: "update", _class: "Place", handle: "A", old: { v: 1 }, new: { v: 2 } }]);
    vi.mocked(showUndoNotice).mockClear();
    const user = userEvent.setup();
    renderWithProviders(<MergeDialog opened onClose={() => {}} view={PLACE_VIEW} handles={["A", "B"]} onMerged={() => {}} />);

    await user.click(await screen.findByRole("radio", { name: /Indiana, USA/ }));
    await user.click(screen.getByRole("button", { name: "Merge" }));

    await vi.waitFor(() => expect(showUndoNotice).toHaveBeenCalled());
    expect(fetchMergeTransaction).toHaveBeenCalledWith("tok", "Place", "B");
    const { transaction, message } = vi.mocked(showUndoNotice).mock.calls[0][0];
    expect(message).toBe("Merged [B] , , Indiana into [A] Indiana, USA.");
    expect(transaction).toEqual([
      { type: "update", _class: "Place", handle: "A", old: { v: 0 }, new: { v: 2 } },
      { type: "delete", _class: "Place", handle: "B", old: { v: "b" }, new: null },
    ]);
  });
});
