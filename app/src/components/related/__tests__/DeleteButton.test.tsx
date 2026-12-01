// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { GENERATED_VIEW, NOTE_VIEW, PLACE_VIEW, TOPICS_VIEW } from "../../../store/views";
import type { TransactionItem } from "../../../store/transactionsApi";

vi.mock("../../../auth/auth", () => ({
  getToken: vi.fn(async () => "tok"),
  hasPermissions: vi.fn(() => true),
}));
vi.mock("../../../store/objectsApi", () => ({ deleteObject: vi.fn(async () => {}) }));
vi.mock("../../../store/topicsApi", () => ({ deleteAllTopicMessages: vi.fn(async () => {}) }));
vi.mock("../../../store/topicWindows", () => ({ closeTopicWindow: vi.fn() }));
vi.mock("../../../store/registry", () => ({ getViewStore: vi.fn(() => ({ requeryDebounced: vi.fn() })) }));
vi.mock("../../../store/jobsApi", () => ({
  findJobReportNotes: vi.fn(async () => ["RN1"]),
  deleteNote: vi.fn(async () => {}),
}));
vi.mock("../../../store/placeReconnect", () => ({ reconnectPlaceChildren: vi.fn(async () => []) }));
vi.mock("../../../store/transactionsApi", () => ({
  postTransaction: vi.fn(async () => []),
  TransactionConflictError: class extends Error {},
}));

import { deleteObject } from "../../../store/objectsApi";
import { deleteAllTopicMessages } from "../../../store/topicsApi";
import { closeTopicWindow } from "../../../store/topicWindows";
import { deleteNote, findJobReportNotes } from "../../../store/jobsApi";
import { reconnectPlaceChildren } from "../../../store/placeReconnect";
import { postTransaction } from "../../../store/transactionsApi";
import { DeleteButton } from "../DeleteButton";

function detailFor(title: string): ObjectDetail {
  return { handle: "N1", text: { string: JSON.stringify({ title }) } } as unknown as ObjectDetail;
}

// The exact regression: DeleteButton's own confirm dialog and a
// discussion's FloatingTopicWindow are two independent component
// instances -- deleting the note server-side doesn't make an already-open
// window go away on its own (confirmed live: it stayed open, showing a
// record that no longer existed), so DeleteButton has to explicitly close
// it via topicWindows.ts's closeTopicWindow.
describe("DeleteButton", () => {
  beforeEach(() => {
    vi.mocked(deleteObject).mockReset().mockResolvedValue([]);
    vi.mocked(deleteAllTopicMessages).mockReset().mockResolvedValue(undefined);
    vi.mocked(closeTopicWindow).mockReset();
    vi.mocked(postTransaction).mockReset().mockResolvedValue([]);
  });

  it("deletes every message, then the discussion note, then closes its own floating window", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DeleteButton view={TOPICS_VIEW} detail={detailFor("Smith family origins")} />);

    await user.click(screen.getByRole("button", { name: "Delete this discussion" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(deleteObject).toHaveBeenCalledWith("tok", TOPICS_VIEW, "N1"));
    expect(deleteAllTopicMessages).toHaveBeenCalledWith("tok", "N1");
    expect(closeTopicWindow).toHaveBeenCalledWith("N1");
    // Messages are cleared out before the discussion note itself is, not
    // after -- once it's gone, nothing could find them to delete them by.
    expect(vi.mocked(deleteAllTopicMessages).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(deleteObject).mock.invocationCallOrder[0]);
  });

  it("never touches topic-message cleanup or any floating window for a non-discussion delete", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DeleteButton view={NOTE_VIEW} detail={detailFor("A plain note")} />);

    await user.click(screen.getByRole("button", { name: "Delete this note" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(deleteObject).toHaveBeenCalledWith("tok", NOTE_VIEW, "N1"));
    expect(deleteAllTopicMessages).not.toHaveBeenCalled();
    expect(closeTopicWindow).not.toHaveBeenCalled();
  });

  // Output rows used to have no header Delete at all -- only the "Don't
  // save" prompt after a Download -- so an item you hadn't just downloaded
  // couldn't be deleted.
  it("offers Delete on an Output item and removes its report note too", async () => {
    const user = userEvent.setup();
    const detail = { handle: "M1", desc: "Export — tree.gramps", note_list: ["RN1"] } as unknown as ObjectDetail;
    renderWithProviders(<DeleteButton view={GENERATED_VIEW} detail={detail} />);

    await user.click(screen.getByRole("button", { name: "Delete this output" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(deleteNote).toHaveBeenCalledWith("tok", "RN1"));
    expect(findJobReportNotes).toHaveBeenCalledWith("tok", ["RN1"]);
    expect(deleteObject).toHaveBeenCalledWith("tok", GENERATED_VIEW, "M1");
  });

  // Every change can be taken back: a deleted place comes back with one
  // Undo, together with the enclosed places that were reattached to its
  // parent first -- the delete's own transaction and theirs, reversed as one.
  it("offers Undo after deleting a place, reversing the reattachments and the delete together", async () => {
    const user = userEvent.setup();
    const reattach = { type: "update", _class: "Place", handle: "C1", old: {}, new: {} } as TransactionItem;
    const removal = { type: "delete", _class: "Place", handle: "P1", old: {}, new: null } as TransactionItem;
    vi.mocked(reconnectPlaceChildren).mockResolvedValueOnce([reattach]);
    vi.mocked(deleteObject).mockResolvedValueOnce([removal]);
    const detail = { handle: "P1", title: "Springfield", name: { value: "Springfield" } } as unknown as ObjectDetail;
    renderWithProviders(<DeleteButton view={PLACE_VIEW} detail={detail} />);

    await user.click(screen.getByRole("button", { name: "Delete this place" }));
    expect((await screen.findByRole("dialog")).textContent).toMatch(/You can undo this right after/);
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledTimes(1));
    const [items, options] = vi.mocked(postTransaction).mock.calls[0];
    expect(items).toEqual([reattach, removal]);
    expect(options).toMatchObject({ undo: true });
  });

  it("doesn't offer Undo for a discussion, whose messages are separate deletes", async () => {
    const user = userEvent.setup();
    vi.mocked(deleteObject).mockResolvedValueOnce([{ type: "delete", _class: "Note", handle: "N1", old: {}, new: null }]);
    renderWithProviders(<DeleteButton view={TOPICS_VIEW} detail={detailFor("Smith family origins")} />);

    await user.click(screen.getByRole("button", { name: "Delete this discussion" }));
    expect((await screen.findByRole("dialog")).textContent).toMatch(/This cannot be undone from here/);
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(closeTopicWindow).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
