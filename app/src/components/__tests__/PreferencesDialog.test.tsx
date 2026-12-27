// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

const saveDisplaySettings = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../store/displaySettings", async (orig) => {
  const real = await orig<typeof import("../../store/displaySettings")>();
  return { ...real, loadDisplaySettings: vi.fn(async () => real.DEFAULT_DISPLAY_SETTINGS), saveDisplaySettings, fetchCustomNameFormats: vi.fn(async () => []) };
});
vi.mock("../../auth/auth", async (orig) => ({ ...(await orig<object>()), hasPermissions: () => true }));
vi.mock("../../store/translationsApi", () => ({ fetchLanguages: vi.fn(async () => []) }));

import { PreferencesDialog } from "../PreferencesDialog";
import { getConfirmDialogRequest } from "../../store/confirmDialog";

describe("PreferencesDialog", () => {
  it("puts the tree's settings in a tab named after the tree, with one Save for edits on any of its tabs", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(<PreferencesDialog opened onClose={onClose} initialTab="living" treeName="Royal Family" />);
    expect(await screen.findByRole("tab", { name: "Royal Family" })).toHaveAttribute("aria-selected", "true");
    for (const name of ["General", "Dates", "Names", "Places", "Citations", "Living People", "New records", "Import"]) {
      expect(screen.getByRole("tab", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
    // Opened on Living people; change it, then look at Citations and General.
    const age = await screen.findByRole("textbox", { name: /Living age limit/ });
    fireEvent.change(age, { target: { value: "95" } });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Living People •" })).toBeInTheDocument());
    expect(screen.getByRole("tab", { name: "Royal Family •" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Citations" }));
    expect(screen.getByRole("textbox", { name: /Default display template/ })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Living age limit/ })).toBeNull();
    // General is only this browser's settings: no tree text, no Save.
    await user.click(screen.getByRole("tab", { name: "General" }));
    expect(screen.getByText(/apply to everyone using this tree/)).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Citations" })).toBeNull();
    // General has its own tabs down the left, one part at a time.
    expect(screen.getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("textbox", { name: "Language" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Notifications" }));
    expect(screen.getByRole("switch", { name: /Check for Gramps Connect news/ })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Import & export" }));
    expect(screen.getByRole("button", { name: "Export settings" })).toBeInTheDocument();
    // Back on the tree's tab, the subtab last shown is still selected.
    await user.click(screen.getByRole("tab", { name: /^Royal Family/ }));
    expect(screen.getByRole("tab", { name: "Citations" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: /^Living People/ }));
    // The edit is still there, and saved with the rest.
    expect(screen.getByRole("textbox", { name: /Living age limit/ })).toHaveValue("95");
    expect(screen.getByText("Unsaved changes: Living People")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(saveDisplaySettings).toHaveBeenCalledWith(expect.objectContaining({ living: { maxAge: 95, maxSiblingGap: 34, minGeneration: 14, avgGeneration: 20 } }));
  });

  it("asks before closing with unsaved tree changes", async () => {
    const onClose = vi.fn();
    renderWithProviders(<PreferencesDialog opened onClose={onClose} initialTab="living" treeName="Royal Family" />);
    const age = await screen.findByRole("textbox", { name: /Living age limit/ });
    fireEvent.change(age, { target: { value: "96" } });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Living People •" })).toBeInTheDocument());
    fireEvent.keyDown(age, { key: "Escape" });
    await waitFor(() => expect(getConfirmDialogRequest()?.message).toBe("Discard your unsaved changes to Living People?"));
    expect(onClose).not.toHaveBeenCalled();
    getConfirmDialogRequest()!.resolve(true);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
