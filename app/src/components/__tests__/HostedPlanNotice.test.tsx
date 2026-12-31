// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";

vi.mock("../../auth/auth", () => ({ getToken: async () => "token", hasPermissions: (p: string) => p === "ViewPrivate" }));

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString();
const FULL = { owner: true, access: "full", trial_ends: inDays(5), switched_off: null, contact_email: "me@host.example" };

const answers = vi.fn();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function open() {
  vi.resetModules();
  const { HostedPlanNotice } = await import("../HostedPlanNotice");
  const show = () => render(<MantineProvider><HostedPlanNotice /></MantineProvider>);
  show();
  await waitFor(() => expect(answers).toHaveBeenCalled());
  await new Promise((done) => setTimeout(done, 20));
  return show;
}

beforeEach(() => {
  answers.mockReset();
  vi.stubGlobal("fetch", answers);
});
afterEach(() => vi.unstubAllGlobals());

describe("HostedPlanNotice", () => {
  it("tells the owner when the trial ends soon", async () => {
    answers.mockImplementation(async () => json(FULL));
    await open();
    expect(screen.getByText(/Your free trial runs until/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "me@host.example" })).toHaveAttribute("href", "mailto:me@host.example");
  });

  it.each([
    ["a trial with more time", { ...FULL, trial_ends: inDays(10) }],
    ["a tree without a trial", { ...FULL, trial_ends: null }],
    ["a relative during the trial", { owner: false, access: "full" }],
  ])("says nothing for %s", async (_what, answer) => {
    answers.mockImplementation(async () => json(answer));
    await open();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers the owner of a read-only tree the backup", async () => {
    answers.mockImplementation(async () => json({ ...FULL, access: "read_only", trial_ends: inDays(-1), switched_off: inDays(29) }));
    await open();
    expect(screen.getByText(/Your free trial has ended/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing is deleted/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Make Backup…" }));
    expect(await screen.findByRole("button", { name: "Download media" })).toBeInTheDocument();
  });

  it("tells relatives only that the tree can't be changed", async () => {
    answers.mockImplementation(async () => json({ owner: false, access: "read_only" }));
    await open();
    expect(screen.getByText(/can be looked at but not changed/)).toBeInTheDocument();
    expect(screen.queryByText(/free trial/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks a server without a hosting service only once", async () => {
    answers.mockImplementation(async () => new Response("<html>", { headers: { "Content-Type": "text/html" } }));
    const show = await open();
    show();
    await new Promise((done) => setTimeout(done, 20));
    expect(answers).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
