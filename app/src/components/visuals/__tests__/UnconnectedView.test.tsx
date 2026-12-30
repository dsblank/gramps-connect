// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";

vi.mock("../../../auth/auth", () => ({
  getToken: async () => "tok", hasPermissions: () => true, getTreeId: () => null, getCurrentUsername: () => null,
}));

const server = vi.hoisted(() => ({
  /** Unconnected records by type, newest first. */
  records: {} as Record<string, { handle: string; change: number; [key: string]: unknown }[]>,
  queries: [] as { type: string; body: { where_expr: string; order_by: unknown; after?: string } }[],
}));
vi.mock("../../../store/apiFetch", () => ({
  apiFetch: async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url, "http://x");
    if (pathname.includes("/history/objects/")) {
      const handle = pathname.split("/").pop();
      return Response.json(handle === "imported"
        ? [{ trans_type: 1, timestamp: 5, connection: { user: { name: "ed" } } }]
        : [{ trans_type: 0, timestamp: 1700000000, connection: { user: { name: "cara", full_name: "Cara Jones" } } }]);
    }
    const [, type, query] = pathname.match(/\/api\/(\w+)\/(query\/)?$/) ?? [];
    const rows = server.records[type] ?? [];
    if (query) {
      const body = JSON.parse(String(init.body));
      server.queries.push({ type, body });
      const start = body.after ? rows.findIndex((r) => r.handle === body.after) + 1 : 0;
      const items = rows.slice(start, start + body.limit);
      return Response.json({ items, next_after: start + body.limit < rows.length ? items[items.length - 1].handle : null });
    }
    const wanted = searchParams.get("handles")?.split(",") ?? [];
    return Response.json(rows.filter((r) => wanted.includes(r.handle) && !r.gone));
  },
}));

import { UnconnectedView } from "../UnconnectedView";

const source = (handle: string, change: number, extra = {}) => ({ handle, change, title: `Source ${handle}`, gramps_id: "", ...extra });

beforeEach(() => {
  server.records = {};
  server.queries = [];
});

describe("UnconnectedView", () => {
  it("lists every type together, newest first, with who added each", async () => {
    server.records = {
      sources: [source("a", 300), source("imported", 100), source("deleted", 50, { gone: true })],
      repositories: [{ handle: "r", change: 200, name: "Archive", gramps_id: "" }],
    };
    renderWithProviders(<UnconnectedView />);
    await screen.findByText(/Source a/);
    const titles = screen.getAllByRole("button").map((b) => b.textContent).filter((s) => /Source \w|Archive/.test(s ?? ""));
    expect(titles).toEqual(["Source a", "Archive", "Source imported"].map((s) => expect.stringContaining(s)));
    await waitFor(() => expect(screen.getAllByText("Cara Jones")).toHaveLength(2));
    // The oldest entry in its history isn't the one that added it.
    expect(screen.getByText("Not recorded")).toBeInTheDocument();
    expect(server.queries).toHaveLength(9);
    expect(server.queries.every((q) => q.body.where_expr.startsWith("len(backlinks) == 0"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("loads the rest a page at a time, and one type on its own tab", async () => {
    const user = userEvent.setup();
    server.records = { sources: Array.from({ length: 25 }, (_, i) => source(`s${i}x`, 1000 - i)), notes: [] };
    renderWithProviders(<UnconnectedView />);
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText(/Source s24x/)).toBeInTheDocument();
    expect(screen.getAllByText(/Source s\d+x/)).toHaveLength(25);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    server.queries = [];
    await user.click(screen.getByRole("button", { name: "Notes" }));
    expect(await screen.findByText("Nothing here needs connecting.")).toBeInTheDocument();
    expect(server.queries.map((q) => q.type)).toEqual(["notes"]);
  });
});
