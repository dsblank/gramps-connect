// @vitest-environment jsdom
import { Menu } from "@mantine/core";
import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import { inMenuOrDialog } from "../selection";

describe("Escape in a sidebar menu", () => {
  it("is the menu's own, and the board's again once it has closed", async () => {
    const seen: boolean[] = [];
    const listen = (e: KeyboardEvent) => seen.push(inMenuOrDialog(e.target));
    window.addEventListener("keydown", listen);
    renderWithProviders(
      <Menu transitionProps={{ duration: 0 }}>
        <Menu.Target><button>⋯</button></Menu.Target>
        <Menu.Dropdown><Menu.Item>Remove</Menu.Item></Menu.Dropdown>
      </Menu>,
    );
    fireEvent.click(screen.getByText("⋯"));
    fireEvent.keyDown(await screen.findByRole("menuitem"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
    fireEvent.keyDown(screen.getByText("⋯"), { key: "Escape" });
    window.removeEventListener("keydown", listen);
    expect(seen).toEqual([true, false]);
  });
});
