// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ hasPermissions: vi.fn(() => true), getToken: vi.fn(async () => "tok") }));
vi.mock("../../store/desktopTrees", () => ({ desktopFetch: vi.fn() }));
const ONE = { name: "One", url: "https://one.example" };
const HOSTS = vi.hoisted(() => ({ list: [] as { name: string; url: string }[] }));
vi.mock("../../store/treeMoves", async (original) => ({ ...(await original() as object), fetchHosts: vi.fn(async () => HOSTS.list) }));
vi.mock("../../store/confirmDialog", () => ({ confirmDialog: vi.fn(async () => true) }));

import { desktopFetch } from "../../store/desktopTrees";
import { HostedBanner } from "../HostedBanner";
import { MoveToHostDialog } from "../MoveToHostDialog";

const EMPTY = { hosted: null, busy: false, other: false, action: null, look: null, plan: null, email: null, requested: null, progress: null, error: null, saved: null };
const plan = (id: string, people: number) => ({ id, name: id, description: "", max_people: people, max_media_bytes: 5e9, price: null, fits: people > 2000 });
const LOOK = {
  host: "https://h.example", name: "A host", min_password_length: 8, plans: [plan("Small", 100), plan("Large", 5000)],
  smallest: "Large", version_problem: null, trials: null,
  size: { id: "t1", name: "Our tree", people: 2000, media: 10, media_bytes: 2_500_000 },
};
const SAVED = { host: "https://h.example", username: "me", tree_id: "t2", stage: "done", done_at: 1, media_problems: [], settings_too_big: false, trial_ends: null };

let status: Record<string, unknown>;
let onPost: (action: string, body: any) => void;

// jsdom has no scrolling, which a Mantine Select uses when it opens.
Element.prototype.scrollIntoView ??= () => {};

beforeEach(() => {
  HOSTS.list = [ONE];
  status = { ...EMPTY };
  onPost = () => {};
  vi.mocked(desktopFetch).mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") onPost(path.replace("/move/", ""), JSON.parse(String(init.body)));
    return new Response(JSON.stringify(status), { status: 200 });
  });
});

const open = () => renderWithProviders(<MoveToHostDialog opened onClose={() => {}} />);

describe("MoveToHostDialog", () => {
  it("goes from the address to the move", async () => {
    const user = userEvent.setup();
    const sent: Record<string, any> = {};
    onPost = (action, body) => {
      sent[action] = body;
      if (action === "look") status = { ...EMPTY, look: LOOK };
      if (action === "code") status = { ...status, plan: { ...LOOK.plans[1], fits: true } };
      if (action === "start") status = { ...EMPTY, busy: true, action: "start", progress: { stage: "media", done: 3, total: 10 } };
    };
    open();
    await user.click(await screen.findByRole("textbox", { name: "Host" }));
    await user.click(await screen.findByRole("option", { name: "Another host", hidden: true }));
    await user.type(await screen.findByLabelText("Address of the host"), "https://h.example{Enter}");
    expect(sent.look).toEqual({ host: "https://h.example" });
    expect(await screen.findByText("Our tree: 2,000 people, 10 media files (2.5 MB)")).toBeTruthy();
    expect(screen.getAllByText("Smallest that fits")).toHaveLength(1);
    expect(screen.getByText("Up to 5,000 people and 5 GB of media")).toBeTruthy();
    await user.type(screen.getByLabelText("Your code"), "abc{Enter}");
    await user.type(await screen.findByLabelText("Your name"), "Me");
    await user.type(screen.getByLabelText("Email"), "me@example.com");
    await user.type(screen.getByLabelText("Username"), "me");
    await user.type(screen.getByLabelText("Password"), "short");
    expect(screen.getByRole("button", { name: "Move" }).hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("Password"), "-no-more");
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText("3 of 10 files")).toBeTruthy();
    expect(sent.start).toMatchObject({ host: "https://h.example", code: "abc", username: "me", password: "short-no-more" });
    expect(sent.start.settings.format).toBe("gramps-connect-settings");
  });

  it("asks only for the address while no host is registered", async () => {
    HOSTS.list = [];
    const user = userEvent.setup();
    let asked: any;
    onPost = (_action, body) => (asked = body);
    open();
    await user.type(await screen.findByLabelText("Address of the host"), "https://mine.example");
    expect(screen.queryByRole("textbox", { name: "Host" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(asked).toEqual({ host: "https://mine.example" }));
  });

  it("offers a registered host without typing its address", async () => {
    const user = userEvent.setup();
    let asked: any;
    onPost = (_action, body) => (asked = body);
    open();
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Host" })).value).toBe("One (one.example)");
    expect(screen.queryByLabelText("Address of the host")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(asked).toEqual({ host: "https://one.example" }));
  });

  const PRICES = { price: { amount: "9.00", currency: "USD", period: "month" }, prices: [
    { amount: "9.00", currency: "USD", period: "month" }, { amount: "90.00", currency: "USD", period: "year" }] };
  const TRIALS = {
    ...LOOK, trials: { days: 14, open: true },
    plans: [{ ...LOOK.plans[0], trial: "open" }, { ...LOOK.plans[1], ...PRICES, trial: "open" }, { ...plan("Huge", 90000), trial: "ask" }],
  };
  const answerEmail = (action: string, body: any) => {
    if (action === "email") status = { ...status, email: { address: body.email, confirmed: false, trial_used: false } };
    if (action === "confirm") status = { ...status, email: { address: body.email, confirmed: true, trial_used: false } };
  };
  async function confirmEmail(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText("Email"), "me@example.com{Enter}");
    await user.type(await screen.findByLabelText("The six digits sent to me@example.com"), "123456{Enter}");
  }

  it("starts a free trial without a code, after confirming the address", async () => {
    const user = userEvent.setup();
    const sent: Record<string, any> = {};
    onPost = (action, body) => {
      sent[action] = body;
      answerEmail(action, body);
    };
    status = { ...EMPTY, look: TRIALS };
    open();
    expect(await screen.findByText("$9.00 a month, or $90.00 a year")).toBeTruthy();
    // one that fits, one that is too small, one that needs a yes first
    expect(screen.getAllByRole("button", { name: "Start free trial" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Ask for a free trial" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Start free trial" }));
    await confirmEmail(user);
    expect(await screen.findByText(/No credit card needed/)).toBeTruthy();
    await user.type(screen.getByLabelText("Your name"), "Me");
    await user.type(screen.getByLabelText("Username"), "me");
    await user.type(screen.getByLabelText("Password"), "long enough");
    await user.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(sent.start).toMatchObject({
      plan: "Large", code: "", email: "me@example.com", email_code: "123456", username: "me",
    }));
  });

  it("asks the host for a trial of a plan it approves first", async () => {
    const user = userEvent.setup();
    let asked: any;
    onPost = (action, body) => {
      answerEmail(action, body);
      if (action === "request") {
        asked = body;
        status = { ...status, requested: { plan: body.plan, email: body.email } };
      }
    };
    status = { ...EMPTY, look: TRIALS };
    open();
    await user.click(await screen.findByRole("button", { name: "Ask for a free trial" }));
    await confirmEmail(user);
    await user.type(await screen.findByLabelText("Your name"), "Me");
    await user.click(screen.getByRole("button", { name: "Ask for a free trial" }));
    expect(await screen.findByText(/The host has been asked for a free trial of Huge/)).toBeTruthy();
    expect(asked).toEqual({ host: LOOK.host, plan: "Huge", email: "me@example.com", email_code: "123456", full_name: "Me" });
  });

  it("offers no trial while too many are running, but takes a code", async () => {
    status = { ...EMPTY, look: { ...TRIALS, trials: { days: 14, open: false } } };
    open();
    expect(await screen.findByText(/All free trials are taken/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start free trial/ })).toBeNull();
    expect(screen.getByLabelText("Or enter a code from the host")).toBeTruthy();
  });

  it("doesn't ask again for the address an approved trial's code was sent to", async () => {
    const user = userEvent.setup();
    onPost = () => {
      status = { ...status, plan: { ...plan("Huge", 90000), trial_days: 14 } };
    };
    status = { ...EMPTY, look: TRIALS };
    open();
    await user.type(await screen.findByLabelText("Or enter a code from the host"), "abc{Enter}");
    expect(await screen.findByText(/^Free for 14 days/)).toBeTruthy();
    expect(screen.getByLabelText("Username")).toBeTruthy();
  });

  it("confirms the address for a no-cost code too, where the host can send email", async () => {
    const user = userEvent.setup();
    const sent: Record<string, any> = {};
    onPost = (action, body) => {
      sent[action] = body;
      answerEmail(action, body);
      if (action === "code") status = { ...status, plan: { ...plan("Free", 90000), trial_days: null } };
    };
    status = { ...EMPTY, look: TRIALS };
    open();
    await user.type(await screen.findByLabelText("Or enter a code from the host"), "abc{Enter}");
    await confirmEmail(user);
    await user.type(await screen.findByLabelText("Your name"), "Me");
    expect(screen.queryByText(/No credit card needed/)).toBeNull();
    await user.type(screen.getByLabelText("Username"), "me");
    await user.type(screen.getByLabelText("Password"), "long enough");
    await user.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(sent.start).toMatchObject({ code: "abc", plan: "", email_code: "123456" }));
  });

  it("asks to agree to the host's terms, and again when they have changed", async () => {
    const user = userEvent.setup();
    const sent: Record<string, any> = {};
    onPost = (action, body) => {
      sent[action] = body;
      if (action === "code") status = { ...status, plan: { ...plan("Free", 90000), trial_days: null } };
      if (action === "start") {
        status = { ...status, look: { ...LOOK, terms_version: "2" }, error: { code: "terms_not_agreed", message: "" } };
      }
    };
    status = { ...EMPTY, look: { ...LOOK, terms_version: "1" } };
    open();
    await user.type(await screen.findByLabelText("Your code"), "abc{Enter}");
    await user.type(await screen.findByLabelText("Your name"), "Me");
    await user.type(screen.getByLabelText("Email"), "me@example.com");
    await user.type(screen.getByLabelText("Username"), "me");
    await user.type(screen.getByLabelText("Password"), "long enough");
    const move = () => screen.getByRole("button", { name: "Move" });
    const box = () => screen.getByRole("checkbox", { name: "I agree to the terms of A host." }) as HTMLInputElement;
    expect(move().hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("link", { name: "terms" }).getAttribute("href")).toBe("https://h.example/hosting/terms");
    await user.click(box());
    await user.click(move());
    expect(sent.start).toMatchObject({ agreed_terms: "1" });
    expect(await screen.findByText(/terms have changed/)).toBeTruthy();
    expect(box().checked).toBe(false);
    expect(move().hasAttribute("disabled")).toBe(true);
  });

  it("says when the free trial ends", async () => {
    status = { ...EMPTY, saved: { ...SAVED, trial_ends: "2027-01-14T12:00:00+00:00" } };
    open();
    expect(await screen.findByText(/^Your free trial runs until January 14, 2027\./)).toBeTruthy();
  });

  it("lets another code be tried when the tree is too big for the plan", async () => {
    const user = userEvent.setup();
    onPost = () => {
      status = { ...status, plan: { ...LOOK.plans[0], fits: false } };
    };
    status = { ...EMPTY, look: LOOK };
    open();
    await user.type(await screen.findByLabelText("Your code"), "abc{Enter}");
    expect(await screen.findByRole("alert")).toBeTruthy(); // besides the note on the plan itself
    expect(screen.getByLabelText("Your code")).toBeTruthy();
    expect(screen.queryByLabelText("Your name")).toBeNull();
  });

  it("carries on with an unfinished move", async () => {
    const user = userEvent.setup();
    let resumed: any;
    onPost = (_action, body) => (resumed = body);
    status = { ...EMPTY, saved: { ...SAVED, stage: "records_sent" }, error: { code: "wrong_password", message: "x" } };
    open();
    expect(await screen.findByText("This password isn't right.")).toBeTruthy();
    await user.type(screen.getByLabelText("Password for me at the host"), "pw");
    await user.click(screen.getByRole("button", { name: "Carry on" }));
    await waitFor(() => expect(resumed.password).toBe("pw"));
  });

  it("says when a move ends after the dialog was closed", async () => {
    status = { ...EMPTY, busy: true, action: "resume", progress: { stage: "media", done: 3, total: 10 }, saved: { ...SAVED, stage: "settings_sent" } };
    const { rerender } = open();
    expect(await screen.findByText("3 of 10 files")).toBeTruthy();
    vi.useFakeTimers();
    try {
      rerender(<MoveToHostDialog opened={false} onClose={() => {}} />);
      status = { ...EMPTY, saved: SAVED };
      await vi.advanceTimersByTimeAsync(6000);
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByText("This family tree has been copied to https://h.example. Sign in there as me.")).toBeTruthy();
  });

  it("says plainly when the app doesn't answer, and recovers", async () => {
    status = { ...EMPTY, busy: true, action: "start", progress: { stage: "media", done: 3, total: 10 } };
    open();
    expect(await screen.findByText("3 of 10 files")).toBeTruthy();
    vi.mocked(desktopFetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await screen.findByText(/^Gramps Connect isn't answering/, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText("Failed to fetch")).toBeNull();
    await waitFor(() => expect(screen.queryByText(/isn't answering/)).toBeNull(), { timeout: 3000 });
  });

  it("names the files that didn't arrive, and the banner appears", async () => {
    status = {
      ...EMPTY, hosted: { host: SAVED.host, tree_id: "t2", done_at: 1 },
      saved: { ...SAVED, media_problems: [{ handle: "m", gramps_id: "O1", path: "a.jpg", problem: "gone" }] },
    };
    renderWithProviders(<><HostedBanner /><MoveToHostDialog opened onClose={() => {}} /></>);
    expect(await screen.findByText("O1: a.jpg")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open my hosted tree" }).getAttribute("href")).toBe("https://h.example/#/t/t2/home");
    expect(screen.getByText("https://h.example")).toBeTruthy();
  });
});
