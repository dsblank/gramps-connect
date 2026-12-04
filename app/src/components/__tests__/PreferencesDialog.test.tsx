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

describe("PreferencesDialog", () => {
  it("has a tab for each part of the tree's settings, and one Save keeps edits from any of them", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PreferencesDialog opened onClose={() => {}} initialTab="living" />);
    for (const name of ["General", "Dates", "Names", "Places", "Citations", "Living people", "New records"]) {
      expect(screen.getByRole("tab", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
    // Opened on Living people; change it, then look at Citations and General.
    const age = await screen.findByRole("textbox", { name: /Living age limit/ });
    fireEvent.change(age, { target: { value: "95" } });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Living people •" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Citations" }));
    expect(screen.getByRole("textbox", { name: /Citation formatter/ })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Living age limit/ })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "General" }));
    await user.click(screen.getByRole("tab", { name: /^Living people/ }));
    // The edit is still there, and saved with the rest.
    expect(screen.getByRole("textbox", { name: /Living age limit/ })).toHaveValue("95");
    expect(screen.getByText("Unsaved changes: Living people")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(saveDisplaySettings).toHaveBeenCalledWith(expect.objectContaining({ living: { maxAge: 95 } }));
  });
});
