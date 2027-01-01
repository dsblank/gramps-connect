// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";

const auth = vi.hoisted(() => ({ canEdit: true, afterRefresh: true, refreshed: 0 }));
vi.mock("../../auth/auth", () => ({
  getToken: async () => "token",
  hasPermissions: (p: string) => p === "ViewPrivate" || (p === "EditObject" && auth.canEdit),
  refreshTokenNow: async () => {
    auth.refreshed++;
    auth.canEdit = auth.afterRefresh;
  },
}));

const features = vi.hoisted(() => ({ hosting: true }));
vi.mock("../../store/serverFeatures", () => ({ fetchServerFeatures: async () => ({ email: true, ...features }) }));

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString();
const FULL = { owner: true, access: "full", ends: inDays(5), ends_reason: "trial", switched_off: null, contact_email: "me@host.example" };
const plan = (id: string, month: string, year: string, fits = true) => ({
  id, name: id, description: "", max_people: 1000, max_media_bytes: 2e9, trial: "open", fits,
  price: null, prices: [
    { amount: month, currency: "USD", period: "month" }, { amount: year, currency: "USD", period: "year" },
  ],
});
const SAPLING = plan("Sapling", "9.00", "90.00");
const PLANS = [plan("Seedling", "5.00", "50.00", false), SAPLING, plan("Oak", "15.00", "150.00")];
const TRIAL = { ...FULL, plan: SAPLING, payments: { subscribed: false, price: null, next_payment: null, plans: PLANS } };
const PAID = {
  ...TRIAL, ends: null, ends_reason: null,
  payments: { subscribed: true, price: SAPLING.prices[0], next_payment: inDays(20), plans: PLANS },
};
const assign = vi.fn();
const reload = vi.fn();

const answers = vi.fn();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function open() {
  vi.resetModules();
  const { HostedPlanNotice } = await import("../HostedPlanNotice");
  const show = () => render(<MantineProvider><HostedPlanNotice /></MantineProvider>);
  show();
  if (features.hosting) await waitFor(() => expect(answers).toHaveBeenCalled());
  await new Promise((done) => setTimeout(done, 20));
  return show;
}

beforeEach(() => {
  answers.mockReset();
  assign.mockReset();
  reload.mockReset();
  sessionStorage.clear();
  features.hosting = true;
  Object.assign(auth, { canEdit: true, afterRefresh: true, refreshed: 0 });
  vi.stubGlobal("location", { ...window.location, assign, reload });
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
    ["a trial with more time", { ...FULL, ends: inDays(10) }],
    ["a tree without a trial", { ...FULL, ends: null }],
    ["a relative during the trial", { owner: false, access: "full" }],
  ])("says nothing for %s", async (_what, answer) => {
    answers.mockImplementation(async () => json(answer));
    await open();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers the owner of a read-only tree the backup", async () => {
    answers.mockImplementation(async () => json({ ...FULL, access: "read_only", ends: inDays(-1), switched_off: inDays(29) }));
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

  it("doesn't ask a server without a hosting service", async () => {
    features.hosting = false;
    const show = await open();
    show();
    await new Promise((done) => setTimeout(done, 20));
    expect(answers).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renews the session once when the tree became read-only or was paid for", async () => {
    auth.afterRefresh = false;
    answers.mockImplementation(async () => json({ ...FULL, access: "read_only" }));
    await open();
    expect(auth.refreshed).toBe(1);
    expect(reload).toHaveBeenCalledTimes(1);

    // Paid for: what came of it is shown after the reload, not before.
    Object.assign(auth, { canEdit: false, afterRefresh: true });
    sessionStorage.setItem("gramps-connect:paying", "1");
    answers.mockImplementation(async () => json(PAID));
    await open();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem("gramps-connect:paying")).toBe("1");
    sessionStorage.clear();

    Object.assign(auth, { canEdit: false, afterRefresh: false, refreshed: 0 });
    reload.mockReset();
    answers.mockImplementation(async () => json(PAID));
    await open();
    expect(auth.refreshed).toBe(1);
    expect(reload).not.toHaveBeenCalled(); // nothing changed, so no loop
  });

  describe("payments", () => {
    const sent = () => JSON.parse(answers.mock.lastCall![1].body);

    it("chooses a plan and goes to the payment page", async () => {
      answers.mockImplementation(async (url: string) =>
        json(url.endsWith("/payments") ? { url: "https://pay.example/1" } : TRIAL));
      await open();
      await userEvent.click(screen.getByRole("button", { name: "Manage payments" }));
      expect(await screen.findByText(/The first payment is taken then/)).toBeInTheDocument();
      expect(screen.getByText("This family tree is too big for this plan.")).toBeInTheDocument();
      await userEvent.click(screen.getByText("Yearly"));
      expect(screen.getByText("$90.00 a year")).toBeInTheDocument();
      await userEvent.click(screen.getAllByRole("button", { name: "Choose this plan" })[0]);
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://pay.example/1"));
      expect(sent()).toEqual({ plan: "Sapling", period: "year" });
    });

    it("shows how it stands after coming back, once", async () => {
      sessionStorage.setItem("gramps-connect:paying", "1");
      answers.mockImplementation(async () => json(PAID));
      await open();
      expect(await screen.findByText(/^Next payment: /)).toBeInTheDocument();
      expect(screen.queryByText(/can be looked at but not changed/)).toBeNull();
      expect(sessionStorage.getItem("gramps-connect:paying")).toBeNull();
      // the plan it has isn't offered again, but its yearly price is
      expect(screen.getAllByRole("button", { name: "Change to this plan" })).toHaveLength(1);
      await userEvent.click(screen.getByText("Yearly"));
      expect(screen.getAllByRole("button", { name: "Change to this plan" })).toHaveLength(2);
    });

    it("asks only for another card after a failed payment", async () => {
      answers.mockImplementation(async (url: string) =>
        url.endsWith("/payments")
          ? json({ error: { code: "payments_unavailable", message: "English" } }, 502)
          : json({ ...PAID, ends: inDays(9), ends_reason: "failed", payments: { ...PAID.payments, next_payment: null } }));
      await open();
      expect(screen.getByText(/didn't go through. After /)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Manage payments" }));
      expect(screen.queryByText("Monthly")).toBeNull();
      await userEvent.click(await screen.findByRole("button", { name: "Enter another card" }));
      expect(await screen.findByText(/The payment service isn't answering/)).toBeInTheDocument();
      expect(sent()).toEqual({});
      expect(assign).not.toHaveBeenCalled();
    });

    it("says when a cancelled plan ends", async () => {
      sessionStorage.setItem("gramps-connect:paying", "1");
      answers.mockImplementation(async () => json({ ...PAID, ends: inDays(20), ends_reason: "cancelled" }));
      await open();
      expect(await screen.findByText(/^Cancelled. It runs until /)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /plan/ })).toBeNull();
      expect(screen.queryByText(/can be looked at/)).toBeNull(); // still a while
    });
  });
});
