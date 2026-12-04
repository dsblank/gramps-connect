// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import { CITATION_VIEW, SOURCE_VIEW } from "../../../store/views";
import type { UseDraftStack } from "../../../store/draftStack";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true }));

import { AddButton } from "../AddButton";

const draftStack = { openDraft: vi.fn() } as unknown as UseDraftStack;

describe("AddButton", () => {
  it("offers pasting a citation beside Add a Citation", async () => {
    renderWithProviders(<AddButton view={CITATION_VIEW} draftStack={draftStack} />);
    expect(screen.getByRole("button", { name: "Add a Citation" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Paste a citation…" }));
    expect(await screen.findByRole("textbox", { name: "Pasted citation" })).toBeInTheDocument();
  });
  it("only for citations", () => {
    renderWithProviders(<AddButton view={SOURCE_VIEW} draftStack={draftStack} />);
    expect(screen.queryByRole("button", { name: "Paste a citation…" })).toBeNull();
  });
});
