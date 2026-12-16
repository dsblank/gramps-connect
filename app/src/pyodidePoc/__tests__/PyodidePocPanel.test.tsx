// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, renderWithProviders, screen, within } from "../../testUtils/renderWithProviders";
import type { Gramplet, PyodideWorkerResponse, RunGrampletRequest } from "../types";

const GRAMPLETS: Gramplet[] = [
  { id: "a", label: "Alpha", code: "print('a')", kind: "view", views: ["person"] },
  { id: "b", label: "Beta", code: "print('b')", kind: "view", views: ["person"] },
];

// The list's selection, which a test can change: setSelection() tells the
// panel, as ViewStore does.
const view = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    snapshot: { selectedHandle: null as string | null, selectedHandles: [] as string[], whereExpr: null, pickerExpr: null, status: "ready" },
  };
  return {
    state,
    listeners,
    setSelection(selectedHandle: string | null, selectedHandles: string[]) {
      state.snapshot = { ...state.snapshot, selectedHandle, selectedHandles };
      for (const listener of listeners) listener();
    },
  };
});

vi.mock("../grampletMedia", () => ({
  canAuthorGramplets: () => false,
  effectiveAddedViews: () => ["person"],
  fetchGramplets: vi.fn(async () => GRAMPLETS),
  openGrampletHelp: vi.fn(),
  writeLocalAddedViews: vi.fn(),
}));
vi.mock("../../store/registry", () => ({
  getViewStore: () => ({
    getSnapshot: () => view.state.snapshot,
    subscribe: (listener: () => void) => {
      view.listeners.add(listener);
      return () => view.listeners.delete(listener);
    },
  }),
}));
vi.mock("../../store/treeChangeBus", () => ({ subscribeTreeChange: () => () => {} }));
vi.mock("../../store/homePersonPreference", () => ({ getHomePersonHandle: () => null }));
vi.mock("../GrampletEditDialog", () => ({ GrampletEditDialog: () => null }));

type Reply = PyodideWorkerResponse extends infer R ? (R extends unknown ? Omit<R, "runId"> : never) : never;

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<PyodideWorkerResponse>) => void) | null = null;
  posted: unknown[] = [];
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  terminate() {}
  runs(): RunGrampletRequest[] {
    return this.posted.filter((m) => (m as { type: string }).type === "run-gramplet") as RunGrampletRequest[];
  }
  /** Answers the latest run of Gramplet `grampletId`. */
  reply(grampletId: string, message: Reply) {
    const run = this.runs().filter((r) => r.grampletId === grampletId).slice(-1)[0];
    act(() => this.onmessage?.({ data: { ...message, runId: run.runId } } as MessageEvent<PyodideWorkerResponse>));
  }
}
vi.stubGlobal("Worker", FakeWorker);
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  }
);

import { PyodidePocPanel } from "../PyodidePocPanel";
import { viewGrampletPanelCollapsedKey } from "../../store/storageKeys";

async function flush() {
  await act(async () => {});
}

function windowNamed(name: string) {
  return screen.getByRole("dialog", { name });
}

describe("PyodidePocPanel expanded windows", () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    GRAMPLETS[0].listensToSelection = undefined;
    view.state.snapshot = { ...view.state.snapshot, selectedHandle: null, selectedHandles: [] };
    localStorage.clear();
    localStorage.setItem(viewGrampletPanelCollapsedKey("person"), "0");
  });

  it("gives each expanded View Gramplet its own window, each showing its own result", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PyodidePocPanel viewKey="person" />);
    await flush();

    const worker = FakeWorker.instances[0];
    worker.reply("a", { type: "blocks", blocks: [{ type: "html", markup: "<pre>alpha out</pre>" }] });
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(within(windowNamed("Alpha")).getByText("alpha out")).toBeTruthy();
    expect(screen.getByText("Shown in its own window.")).toBeTruthy();

    // Switching tabs leaves Alpha's window on Alpha and runs Beta in the panel.
    await user.click(screen.getByRole("tab", { name: /Beta/ }));
    await flush();
    worker.reply("b", { type: "blocks", blocks: [{ type: "html", markup: "<pre>beta out</pre>" }] });
    expect(within(windowNamed("Alpha")).getByText("alpha out")).toBeTruthy();
    expect(screen.queryByText("Shown in its own window.")).toBeNull();

    // Expanding Beta opens a second window rather than replacing Alpha's.
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(within(windowNamed("Beta")).getByText("beta out")).toBeTruthy();
    expect(within(windowNamed("Alpha")).getByText("alpha out")).toBeTruthy();

    // Show here closes only the active tab's window.
    await user.click(screen.getByRole("button", { name: "Show here" }));
    expect(screen.queryByRole("dialog", { name: "Beta" })).toBeNull();
    expect(within(windowNamed("Alpha")).getByText("alpha out")).toBeTruthy();
    expect(screen.getByText("beta out")).toBeTruthy();
  });

  it("keeps running an expanded Gramplet with the panel collapsed", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PyodidePocPanel viewKey="person" />);
    await flush();
    const worker = FakeWorker.instances[0];
    worker.reply("a", { type: "blocks", blocks: [{ type: "html", markup: "<pre>alpha out</pre>" }] });
    await user.click(screen.getByRole("button", { name: "Expand" }));

    await user.click(screen.getByRole("button", { name: /View Gramplets/ }));
    expect(within(windowNamed("Alpha")).getByText("alpha out")).toBeTruthy();
    expect(worker.runs().map((r) => r.grampletId)).toEqual(["a"]);
  });

  it("re-runs a Gramplet that follows the selection when rows are added to it", async () => {
    GRAMPLETS[0].listensToSelection = true;
    view.state.snapshot = { ...view.state.snapshot, selectedHandle: "h1", selectedHandles: ["h1"] };
    renderWithProviders(<PyodidePocPanel viewKey="person" />);
    await flush();
    const worker = FakeWorker.instances[0];
    worker.reply("a", { type: "blocks", blocks: [] });
    expect(worker.runs().map((r) => r.selectionHandles)).toEqual([["h1"]]);

    // Ctrl+A keeps the same record in the detail pane: only the ticked
    // rows change.
    act(() => view.setSelection("h1", ["h1", "h2", "h3"]));
    await flush();
    expect(worker.runs().map((r) => r.selectionHandles)).toEqual([["h1"], ["h1", "h2", "h3"]]);
  });
});
