// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../store/apiFetch";

vi.mock("../../store/apiFetch", async (original) => ({
  ...(await original<typeof import("../../store/apiFetch")>()),
  apiFetch: vi.fn(),
}));
vi.mock("../../auth/auth", async (original) => ({
  ...(await original<typeof import("../../auth/auth")>()),
  getToken: async () => "token",
  hasPermissions: () => false,
}));
import { NewUserForm } from "../UserManagementPanel";

let email: boolean;
let version: string;
let welcomeStatus: number;
let calls: { url: string; body: any }[];
const onCreated = vi.fn();

beforeEach(() => {
  [email, version, welcomeStatus, calls] = [true, "3.27.4", 201, []];
  onCreated.mockReset();
  vi.mocked(apiFetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/metadata/server/")) return Response.json({ server: { email }, gramps_webapi: { version } });
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.includes("/welcome/")) {
      return Response.json(welcomeStatus === 201 ? "" : { error: { code: 1, message: "No mail today" } }, { status: welcomeStatus });
    }
    return Response.json("", { status: 201 });
  });
});
afterEach(cleanup);

async function fillIn() {
  const user = userEvent.setup();
  render(<MantineProvider><Notifications /><NewUserForm trees={[]} requireTree={false} onCreated={onCreated} /></MantineProvider>);
  await user.type(screen.getByLabelText("Username"), "ann");
  await user.type(screen.getByLabelText("Full Name"), "Ann");
  await user.type(screen.getByLabelText("Email"), "ann@example.com");
  return user;
}

describe("adding a user", () => {
  it("emails an invitation, with no password to make up", async () => {
    const user = await fillIn();
    expect((await screen.findByRole("checkbox", { name: "Email them an invitation" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText("Password")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(calls.map(({ url }) => url.replace(/^.*\/api/, ""))).toEqual(["/users/ann/", "/users/ann/welcome/?locale=en"]);
    expect(calls[0].body.password).toMatch(/^[0-9a-f]{64}$/);
    expect(await screen.findByText(/on its way to ann@example.com/)).toBeTruthy();
  });

  it("takes a password instead, and then sends nothing", async () => {
    const user = await fillIn();
    await user.click(await screen.findByRole("checkbox", { name: "Email them an invitation" }));
    expect(screen.getByRole("button", { name: "Create" }).hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("Password"), "her password");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(calls).toHaveLength(1);
    expect(calls[0].body.password).toBe("her password");
  });

  it("says that the account exists when only the invitation failed", async () => {
    welcomeStatus = 500;
    const user = await fillIn();
    await screen.findByRole("checkbox", { name: "Email them an invitation" });
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("User created, but the invitation couldn't be sent.")).toBeTruthy();
    expect(onCreated).toHaveBeenCalled();
  });

  it.each([["without email", false, "3.27.4"], ["of an older version", true, "3.26.1"]])(
    "asks for a password at a server %s", async (_what, hasEmail, webApi) => {
      [email, version] = [hasEmail, webApi];
      await fillIn();
      expect(await screen.findByLabelText("Password")).toBeTruthy();
      expect(screen.queryByRole("checkbox")).toBeNull();
    },
  );
});
