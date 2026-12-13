// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";
import { SidebarSettings } from "../SidebarSettings";
import { Sidebar } from "../Sidebar";
import { loadSidebarLayout } from "../../store/sidebarLayout";

describe("SidebarSettings", () => {
  beforeEach(() => localStorage.clear());

  it("hides an unticked icon from the rail, keeps Home, and resets", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Sidebar activeKey="person" onSelect={() => {}} />
        <SidebarSettings />
      </>,
    );
    expect(screen.getByRole("button", { name: "Families" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset sidebar" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Show Families" }));
    expect(loadSidebarLayout().hidden).toEqual(["family"]);
    expect(screen.queryByRole("button", { name: "Families" })).toBeNull();
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset sidebar" }));
    expect(screen.getByRole("button", { name: "Families" })).toBeInTheDocument();
  });
});
