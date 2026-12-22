// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { WriteUpBlock } from "../../../store/board/writeUp";
import { renderWithProviders, screen, within } from "../../../testUtils/renderWithProviders";
import { WriteUpDialog } from "../BoardPanels";

describe("the write-up's preview", () => {
  it("shows facts under their record, and in a table", async () => {
    const blocks: WriteUpBlock[] = [
      { kind: "subheading", text: "Original source" },
      { kind: "item", runs: [{ text: "p. 14" }], sub: [[{ text: "Death date: primary information" }]] },
      { kind: "table", head: ["Fact", "Source"], rows: [[[{ text: "Death date" }], [{ text: "Certificate" }, { text: "1", note: 1 }]]], groups: [] },
    ];
    renderWithProviders(<WriteUpDialog opened blocks={blocks} all={false} onAll={() => {}} standIn={false} canSave onSaveNote={() => {}} onClose={() => {}} />);
    expect(await screen.findByText("Original source")).toBeTruthy();
    expect(screen.getByText("Death date: primary information")).toBeTruthy();
    const cells = within(screen.getByRole("table")).getAllByRole("cell").map((c) => c.textContent);
    expect(cells).toEqual(["Death date", "Certificate1"]);
  });
});
