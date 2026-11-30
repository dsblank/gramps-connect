// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen } from "../../../testUtils/renderWithProviders";

const perms = vi.hoisted(() => ({ allowed: true }));
vi.mock("../../../auth/auth", async (orig) => ({
  ...(await orig<object>()),
  hasPermissions: () => perms.allowed,
  getToken: vi.fn(async () => "tok"),
}));

import { NewStoryButton } from "../NewStoryButton";

describe("NewStoryButton", () => {
  it("asks whose story it is, a person or a family", async () => {
    perms.allowed = true;
    renderWithProviders(<NewStoryButton />);
    fireEvent.click(screen.getByText("New story"));
    expect(await screen.findByText("Whose story is it?")).toBeTruthy();
    expect(screen.getByText("A person")).toBeTruthy();
    expect(screen.getByText("A family")).toBeTruthy();
  });

  it("isn't offered to someone who can't add and edit", () => {
    perms.allowed = false;
    renderWithProviders(<NewStoryButton />);
    expect(screen.queryByText("New story")).toBeNull();
  });
});
