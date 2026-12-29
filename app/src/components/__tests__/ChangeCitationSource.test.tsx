// @vitest-environment jsdom
// Pointing a citation at another source (#390), from the edit form and from
// the side panel. The old source must stay until another one is chosen.
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

const CITATION = {
  _class: "Citation", handle: "C1", gramps_id: "C0001", source_handle: "S1", page: "p. 5",
  note_list: ["N1"], media_list: [], attribute_list: [], tag_list: [], confidence: 2,
};
const SOURCES = [
  { handle: "S1", gramps_id: "S0001", title: "Wrong source" },
  { handle: "S2", gramps_id: "S0002", title: "Right source" },
];
const updateObject = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
const createObjects = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
const canEdit = vi.hoisted(() => ({ value: true }));
vi.mock("../../auth/auth", async (original) => ({
  ...(await original<object>()), getToken: async () => "tok", hasPermissions: () => canEdit.value,
}));
vi.mock("../../store/objectsApi", async (original) => ({
  ...(await original<object>()), fetchPlainObject: async () => ({ ...CITATION }), updateObject, createObjects,
}));
vi.mock("../../store/api", async (original) => ({
  ...(await original<object>()), fetchPage: async () => ({ page: { items: [SOURCES[0]] }, totalCount: 1 }),
}));
vi.mock("../../store/listSearch", async (original) => ({
  ...(await original<object>()), searchList: async () => ({ items: SOURCES, totalCount: 2 }),
}));
vi.mock("../../store/registry", async (original) => ({
  ...(await original<object>()), getViewStore: () => ({ requeryDebounced: () => {} }),
}));

import { useDraftStack } from "../../store/draftStack";
import { CITATION_VIEW } from "../../store/views";
import type { ObjectDetail } from "../../store/objectDetail";
import { EditDialogs } from "../EditDialogs";
import { SourceSection } from "../related/sections/SourceSection";

function Editor() {
  const draftStack = useDraftStack();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { draftStack.openEditDraft("citation", "C1"); }, []);
  return <EditDialogs draftStack={draftStack} />;
}

beforeEach(() => {
  updateObject.mockClear();
  createObjects.mockClear();
  canEdit.value = true;
});

describe("the citation edit form", () => {
  async function startChanging() {
    const user = userEvent.setup();
    renderWithProviders(<Editor />);
    await screen.findByText(/Wrong source/);
    await user.click(screen.getByRole("button", { name: "Change…" }));
    return user;
  }

  it("changes only the source", async () => {
    const user = await startChanging();
    // Nothing is lost by opening the picker.
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(await screen.findByText(/Right source/));
    expect(screen.queryByText(/Wrong source/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(updateObject).toHaveBeenCalledTimes(1));
    expect(updateObject.mock.calls[0][3]).toEqual({ ...CITATION, source_handle: "S2" });
  });

  it("can be backed out of", async () => {
    const user = await startChanging();
    await user.click(screen.getByRole("button", { name: "Keep original" }));
    expect(screen.queryByText(/Right source/)).toBeNull();
    expect(screen.getByText(/Wrong source/)).toBeInTheDocument();
  });

  it("keeps the old source when a new one is started and cancelled", async () => {
    const user = await startChanging();
    await user.click(await screen.findByRole("button", { name: /Create source/i }));
    const cancels = await vi.waitFor(() => {
      const found = screen.getAllByRole("button", { name: "Cancel" });
      expect(found.length).toBe(2);
      return found;
    });
    await user.click(cancels[1]);
    await user.click(await screen.findByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(updateObject).toHaveBeenCalledTimes(1));
    expect(updateObject.mock.calls[0][3]).toEqual(CITATION);
    expect(createObjects).not.toHaveBeenCalled();
  });

  it("points the citation at a source made on the spot", async () => {
    const user = await startChanging();
    await user.click(await screen.findByRole("button", { name: /Create source/i }));
    await user.click(await screen.findByRole("button", { name: "Done" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(updateObject).toHaveBeenCalledTimes(1));
    const [made] = createObjects.mock.calls[0][1] as { handle: string; _class: string }[];
    expect(made._class).toBe("Source");
    expect(updateObject.mock.calls[0][3]).toEqual({ ...CITATION, source_handle: made.handle });
  });
});

describe("the side panel's Source section", () => {
  const detail = { ...CITATION, extended: { source: SOURCES[0] } } as unknown as ObjectDetail;
  const section = (onRefetch = vi.fn()) => {
    renderWithProviders(<SourceSection type="citation" view={CITATION_VIEW} detail={detail} onNavigate={vi.fn()} onRefetch={onRefetch} />);
    return onRefetch;
  };

  it("changes only the source", async () => {
    const user = userEvent.setup();
    const onRefetch = section();
    await user.click(screen.getByRole("button", { name: "Change the source" }));
    await user.click(await screen.findByText(/Right source/));
    expect(updateObject).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Select" }));
    await vi.waitFor(() => expect(onRefetch).toHaveBeenCalled());
    expect(updateObject).toHaveBeenCalledTimes(1);
    expect(updateObject.mock.calls[0][3]).toEqual({ ...CITATION, source_handle: "S2" });
  });

  it("isn't offered to someone who can't edit", () => {
    canEdit.value = false;
    section();
    expect(screen.queryByRole("button", { name: "Change the source" })).toBeNull();
  });
});
