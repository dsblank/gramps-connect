// @vitest-environment jsdom
// Escape in a picker shown inside an edit form puts the picker away and
// leaves the form's dialog alone; the next Escape is the dialog's.
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider, Modal } from "@mantine/core";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue(null),
}));
const PLACES = vi.hoisted(() => [{ handle: "N1", gramps_id: "P1", title: "Sample Town", name: { value: "Sample Town" } }]);
vi.mock("../../store/listSearch", () => ({ searchList: vi.fn(async () => ({ items: PLACES, totalCount: 1 })) }));
vi.mock("../PlaceEditDialog", () => ({ PlaceEditDialog: () => null }));

import { attachDisplayStores } from "../../store/placeIndex";
import { PLACE_VIEW } from "../../store/views";
import type { ViewStore } from "../../store/viewStore";
import { EventPlaceField } from "../EventPlaceField";
import { RecordPicker } from "../RecordPicker";
import { NoteEditor } from "../notes/NoteEditor";
import { MediaListField, RefSlot, SearchOrCreate } from "../RefPickerField";
import { StoryPhotosField } from "../story/StoryPhotosField";

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  // jsdom has no layout, which the note editor's scrolling asks for.
  for (const proto of [Range.prototype, Text.prototype] as unknown as Record<string, unknown>[]) {
    proto.getClientRects ??= () => [];
    proto.getBoundingClientRect ??= () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 });
  }
});
// Result labels ask the Places cache for titles; an empty one will do.
const noRows = {
  getSnapshot: () => ({ loadedCount: 0, totalCount: 0, revision: 0, whereExpr: null, pickerExpr: null, status: "idle" }),
  ensureLoaded: async () => {},
  subscribe: () => () => {},
  hasWholeTreeRows: () => true,
  unfilteredCounts: () => ({ loaded: 0, total: 0 }),
  readColumns: () => [],
} as unknown as ViewStore;
attachDisplayStores({ place: noRows, event: noRows });

const onClose = vi.fn();
beforeEach(() => onClose.mockClear());
afterEach(cleanup);

function inDialog(field: ReactNode) {
  render(
    <MantineProvider>
      <Modal opened onClose={onClose} title="Edit" transitionProps={{ duration: 0 }}>{field}</Modal>
    </MantineProvider>
  );
}

const none = () => {};
const ref = { view: PLACE_VIEW, searchField: "title", placeholder: "Search here", onPick: none };
const FIELDS: [string, string, ReactNode][] = [
  ["a birth or death place", "Select existing…", <EventPlaceField id="birth" label="Birth place" value={null} onChange={none} />],
  ["a reference", "Select existing…", <SearchOrCreate {...ref} />],
  ["a required reference", "Change…",
    <RefSlot {...ref} label="Source" required handle="S1" pickedLabel="Sample source" onRemovePicked={none} />],
  ["media", "Select existing…",
    <MediaListField label="Media" refs={[]} labels={{}} onAddExisting={none} onAdded={none} onRemove={none} onMove={none} />],
  ["a story's photos", "Select existing…",
    <StoryPhotosField photos={[]} info={{}} onChange={none} onAdd={none} onPicked={none} />],
];

describe("Escape in a picker inside an edit form", () => {
  it.each(FIELDS)("%s: closes the picker, then the dialog", async (_name, opener, field) => {
    const user = userEvent.setup();
    inDialog(field);
    await user.click(await screen.findByRole("button", { name: opener }));
    await user.type(await screen.findByRole("textbox"), "x");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: opener }));

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("works from the picker's buttons too, not only its search box", async () => {
    const user = userEvent.setup();
    inDialog(<SearchOrCreate {...ref} onOpenNew={none} createLabel="Place" />);
    await user.click(await screen.findByRole("button", { name: "Select existing…" }));
    await screen.findByText(/Sample Town/);
    await user.tab({ shift: true });
    expect(document.activeElement?.textContent).toContain("Create");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("in a note: closes the picker and goes back to the text", async () => {
    const user = userEvent.setup();
    inDialog(<NoteEditor value={{ string: "Some text", tags: [] }} onChange={none} />);
    await user.click(await screen.findByRole("button", { name: "Link to a record" }));
    const search = document.querySelector<HTMLInputElement>("input[data-autofocus]")!;
    await user.click(search);
    await user.keyboard("{Escape}");
    expect(document.querySelector("input[data-autofocus]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.activeElement?.classList.contains("ProseMirror")).toBe(true));
  });

  it("leaves Escape to the dialog when the picker is all it holds", async () => {
    const user = userEvent.setup();
    inDialog(<RecordPicker {...ref} />);
    await user.click(await screen.findByRole("textbox"));
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
