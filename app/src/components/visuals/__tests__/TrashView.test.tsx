// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";

const auth = vi.hoisted(() => ({ canEdit: true }));
vi.mock("../../../auth/auth", () => ({
  getToken: async () => "tok", hasPermissions: () => auth.canEdit, getTreeId: () => null, getCurrentUsername: () => null,
}));
const posted = vi.hoisted(() => [] as { url: string; body: unknown }[]);
const SOURCE = { _class: "Source", handle: "S1", gramps_id: "S0001", title: "Parish register" };
vi.mock("../../../store/apiFetch", () => ({
  apiFetch: async (url: string, init: RequestInit = {}) => {
    const changes = [{ obj_class: "Source", obj_handle: "S1", trans_type: 2, old_data: SOURCE, new_data: {} }];
    if (url.includes("/history/objects/")) return Response.json([{ old_data: SOURCE }]);
    if (url.includes("/history/")) {
      const entry = { id: 5, timestamp: Date.now() / 1000 - 3600, description: "Delete Source", changes, connection: { user: { name: "anna" } } };
      return Response.json(url.includes("/history/5") ? entry : [entry]);
    }
    if (url.includes("/query/")) return Response.json({ items: [] });
    if (url.includes("/api/transactions/?")) {
      posted.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json([]);
    }
    return Response.json({});
  },
}));

import { TrashView } from "../TrashView";

beforeEach(() => {
  auth.canEdit = true;
  posted.length = 0;
});

describe("TrashView", () => {
  it("lists a deleted record and restores it", async () => {
    const user = userEvent.setup();
    renderWithProviders(<TrashView />);
    const name = "[S0001] Parish register";
    await user.click(await screen.findByRole("button", { name: `Restore ${name}` }));
    const restore = await screen.findByRole("button", { name: "Restore" });
    await waitFor(() => expect(restore).toBeEnabled());
    await user.click(restore);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].url).toContain("undo=true");
    expect(posted[0].body).toMatchObject([{ type: "delete", _class: "Source", handle: "S1", old: SOURCE }]);
    expect(await screen.findByText("Nothing has been deleted.")).toBeInTheDocument();
  });

  it("tells someone who can't edit why it's empty", () => {
    auth.canEdit = false;
    renderWithProviders(<TrashView />);
    expect(screen.getByText(/Only people who can edit this tree/)).toBeInTheDocument();
  });
});
