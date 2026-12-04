// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { fireEvent } from "@testing-library/react";
import { Modal } from "@mantine/core";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";
import { DraftStackContext } from "../../store/draftStackContext";
import type { DraftEntry, UseDraftStack } from "../../store/draftStack";

const findSourcesByTitle = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
vi.mock("../../store/citationPasteSave", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../store/citationPasteSave")>()),
  findSourcesByTitle,
}));

import { CitationPasteField } from "../CitationPasteField";

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

const draft = (data: Record<string, unknown> = {}) =>
  ({ handle: "C1", type: "citation", mode: "new", status: "ready", data: { _class: "Citation", handle: "C1", ...data }, active: true }) as unknown as DraftEntry;

function setup(entry: DraftEntry, stack: DraftEntry[] = []) {
  const draftStack = { openDraft: vi.fn(() => "S9"), hideDraft: vi.fn(), setExtraObjects: vi.fn() };
  const onChange = vi.fn();
  const onCloseDraft = vi.fn();
  const onFilled = vi.fn();
  renderWithProviders(
    <DraftStackContext.Provider value={draftStack as unknown as UseDraftStack}>
      <CitationPasteField draft={entry} stack={stack} onChange={onChange} onCloseDraft={onCloseDraft} onFilled={onFilled} />
    </DraftStackContext.Provider>,
  );
  return { draftStack, onChange, onCloseDraft, onFilled };
}

describe("CitationPasteField", () => {
  it("fills in the open editor, replacing a source it was making", async () => {
    const nested = { handle: "S1", type: "source", mode: "new", active: true, openedFrom: { handle: "C1", field: "source_handle" } } as unknown as DraftEntry;
    const { draftStack, onChange, onCloseDraft, onFilled } = setup(
      draft({ attribute_list: [{ _class: "SrcAttribute", type: "Note to self", value: "keep" }] }),
      [nested],
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Paste a citation…" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Pasted citation" }), { target: { value: FIND_A_GRAVE } });
    const formatButton = screen.getByRole("button", { name: "Split into elements" });
    await vi.waitFor(() => expect(formatButton).toBeEnabled());
    await user.click(formatButton);
    const go = screen.getByRole("button", { name: "Continue" });
    await vi.waitFor(() => expect(go).toBeEnabled());
    await user.click(go);

    expect(onCloseDraft).toHaveBeenCalledWith("S1");
    const patch = onChange.mock.calls[0][0];
    expect(patch.page).toBe("229749789");
    const types = (patch.attribute_list as { type: string }[]).map((a) => a.type);
    expect(types).toContain("Note to self");
    expect(types).toContain("Citation text");
    expect(draftStack.openDraft).toHaveBeenCalledWith("source", { handle: "C1", field: "source_handle" }, { data: expect.objectContaining({ title: "Find a Grave" }) });
    expect(draftStack.hideDraft).toHaveBeenCalledWith("S9");
    expect(onFilled).toHaveBeenCalled();
  });

  it("only on a new citation that has no pasted text yet", () => {
    setup({ ...draft(), mode: "edit" } as DraftEntry);
    expect(screen.queryByRole("button", { name: "Paste a citation…" })).toBeNull();
  });

  it("opens in front of the editor it was opened from", async () => {
    const draftStack = { openDraft: vi.fn(), hideDraft: vi.fn(), setExtraObjects: vi.fn() };
    renderWithProviders(
      <DraftStackContext.Provider value={draftStack as unknown as UseDraftStack}>
        <Modal.Stack>
          <Modal opened onClose={() => {}} title="New Citation" stackId="C1">
            <CitationPasteField draft={draft()} stack={[]} onChange={vi.fn()} onCloseDraft={vi.fn()} onFilled={vi.fn()} />
          </Modal>
        </Modal.Stack>
      </DraftStackContext.Provider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Paste a citation…" }));
    const paste = await screen.findByRole("dialog", { name: "Paste a citation" });
    const editor = screen.getByRole("dialog", { name: "New Citation" });
    // Mantine writes a stacked modal's z-index as calc(base + position + 1).
    const z = (dialog: HTMLElement) => {
      const value = dialog.closest<HTMLElement>(".mantine-Modal-root")!.style.getPropertyValue("--mb-z-index");
      return (value.match(/\d+/g) ?? []).map(Number).reduce((a, b) => a + b, 0);
    };
    expect(z(paste)).toBeGreaterThan(z(editor));
  });
});
