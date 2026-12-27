// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ getToken: async () => "token" }));
vi.mock("../../store/metadataApi", async (original) => ({
  ...(await original<object>()),
  fetchServerMetadata: async () => { throw new Error("server down"); },
}));
vi.mock("../../store/desktopTrees", () => ({ isDesktopServer: async () => true }));

import { FeedbackDialog } from "../FeedbackDialog";

afterEach(() => vi.restoreAllMocks());

it("opens a filled-in issue, even when the server doesn't answer", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  renderWithProviders(<FeedbackDialog opened onClose={() => {}} />);
  const post = screen.getByRole("button", { name: "Post on GitHub" });
  expect(post).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "It broke" } });
  await waitFor(() => expect(screen.getByText(/running as: desktop app/)).toBeInTheDocument());
  fireEvent.click(post);
  await waitFor(() => expect(open).toHaveBeenCalledOnce());
  const body = new URL(String(open.mock.calls[0][0])).searchParams.get("body");
  expect(body).toMatch(/^It broke\n\n- Gramps Connect /);
});

it("says how to make suggestions when there are none to send", () => {
  renderWithProviders(<FeedbackDialog opened onClose={() => {}} initialKind="translation" />);
  expect(screen.getByText(/no translations to send yet/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Post on GitHub" })).toBeNull();
});
