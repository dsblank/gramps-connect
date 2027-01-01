// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

const api = vi.hoisted(() => ({
  requestFirstAccountToken: vi.fn(),
  createFirstAccount: vi.fn(),
  requestPasswordReset: vi.fn(),
}));
const desktop = vi.hoisted(() => ({ isDesktopServer: vi.fn() }));
const features = vi.hoisted(() => ({ fetchServerFeatures: vi.fn() }));
const auth = vi.hoisted(() => ({ login: vi.fn() }));
vi.mock("../../store/api", () => api);
vi.mock("../auth", () => auth);
vi.mock("../../store/desktopTrees", () => desktop);
vi.mock("../../store/serverFeatures", () => features);

import { LoginForm } from "../LoginForm";

describe("LoginForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    desktop.isDesktopServer.mockResolvedValue(false);
    features.fetchServerFeatures.mockResolvedValue({ email: true });
    api.requestPasswordReset.mockResolvedValue(undefined);
    auth.login.mockResolvedValue(undefined);
    api.createFirstAccount.mockResolvedValue(undefined);
  });

  it("shows the sign-in form once accounts exist", async () => {
    api.requestFirstAccountToken.mockResolvedValue(null);
    renderWithProviders(<LoginForm />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
  });

  it("creates the first account, then signs in with it", async () => {
    const user = userEvent.setup();
    api.requestFirstAccountToken.mockResolvedValue("setup-token");
    renderWithProviders(<LoginForm />);

    const create = await screen.findByRole("button", { name: "Create account" });
    await user.type(screen.getByLabelText(/Username/), "doug");
    await user.type(screen.getByLabelText("Your name"), "Doug");
    await user.type(screen.getByLabelText(/Email/), "doug@example.invalid");
    await user.type(screen.getByLabelText(/^Password/), "a long password");
    await user.type(screen.getByLabelText(/Repeat password/), "a long passwore");
    expect(screen.getByText("The passwords don't match.")).toBeTruthy();
    expect((create as HTMLButtonElement).disabled).toBe(true);

    await user.clear(screen.getByLabelText(/Repeat password/));
    await user.type(screen.getByLabelText(/Repeat password/), "a long password");
    await user.click(create);

    expect(api.createFirstAccount).toHaveBeenCalledWith("setup-token", {
      username: "doug",
      password: "a long password",
      email: "doug@example.invalid",
      fullName: "Doug",
    });
    expect(auth.login).toHaveBeenCalledWith("doug", "a long password");
  });

  it("switches to sign-in if someone else created the first account meanwhile", async () => {
    const user = userEvent.setup();
    api.requestFirstAccountToken.mockResolvedValueOnce("setup-token").mockResolvedValueOnce(null);
    renderWithProviders(<LoginForm />);

    await screen.findByRole("button", { name: "Create account" });
    await user.type(screen.getByLabelText(/Username/), "doug");
    await user.type(screen.getByLabelText(/Email/), "doug@example.invalid");
    await user.type(screen.getByLabelText(/^Password/), "pw");
    await user.type(screen.getByLabelText(/Repeat password/), "pw");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(api.createFirstAccount).not.toHaveBeenCalled();
  });

  it("emails a link to someone who forgot their password", async () => {
    const user = userEvent.setup();
    api.requestFirstAccountToken.mockResolvedValue(null);
    renderWithProviders(<LoginForm />);
    await user.type(await screen.findByLabelText("Username"), "doug ");
    await user.click(await screen.findByRole("button", { name: "Forgot password?" }));

    // the name already typed is kept
    expect(screen.getByLabelText<HTMLInputElement>("Username").value).toBe("doug ");
    api.requestPasswordReset.mockRejectedValueOnce(new Error("HTTP 500"));
    await user.click(screen.getByRole("button", { name: "Send email" }));
    expect(await screen.findByText(/couldn't be sent/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Send email" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/If this account has an email address/);
    expect(api.requestPasswordReset).toHaveBeenLastCalledWith("doug");

    await user.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("doesn't offer that on a server without email", async () => {
    features.fetchServerFeatures.mockResolvedValue({ email: false });
    api.requestFirstAccountToken.mockResolvedValue(null);
    renderWithProviders(<LoginForm />);
    await screen.findByRole("button", { name: "Sign in" });
    await vi.waitFor(() => expect(features.fetchServerFeatures).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Forgot password?" })).toBeNull();
  });
});
