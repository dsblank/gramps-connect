// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn(async () => "tok"),
  getTreeId: vi.fn(() => "current"),
  getCurrentUsername: vi.fn(() => "admin"),
  hasPermissions: vi.fn(() => true),
  refreshTokenNow: vi.fn(),
  reloadAtRoot: vi.fn(),
}));
vi.mock("../../store/metadataApi", () => ({
  fetchMetadata: vi.fn(async () => ({ object_counts: { people: 3 } })),
  fetchServerMetadata: vi.fn(async () => ({ server: { multi_tree: true } })),
}));
vi.mock("../../store/adminApi", () => ({
  fetchTrees: vi.fn(),
  createTree: vi.fn(),
  renameTree: vi.fn(),
  setTreeEnabled: vi.fn(async () => undefined),
  updateUser: vi.fn(),
}));
vi.mock("../../store/desktopTrees", () => ({
  fetchGrampsTrees: vi.fn(async () => null),
  unlinkGrampsTree: vi.fn(),
  describeOwnTree: vi.fn(),
  deleteOwnTree: vi.fn(async () => undefined),
}));
vi.mock("../../store/opfs", () => ({ clearOpfsOfTree: vi.fn(async () => undefined) }));

import { fetchTrees, setTreeEnabled } from "../../store/adminApi";
import { deleteOwnTree, describeOwnTree, fetchGrampsTrees } from "../../store/desktopTrees";
import { ManageTreesDialog } from "../ManageTreesDialog";

const TREES = [
  { id: "current", name: "Family tree 1", enabled: true },
  { id: "other", name: "Family tree 2", enabled: true },
];

describe("ManageTreesDialog", () => {
  beforeEach(() => {
    vi.mocked(fetchTrees).mockReset().mockResolvedValue(TREES as never);
    vi.mocked(setTreeEnabled).mockClear();
  });

  // #249: disabling the tree in use locks the account out at next sign-in.
  it("won't disable the tree in use", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ManageTreesDialog opened onClose={() => {}} onTreeRenamed={() => {}} />);
    await user.click(await screen.findByText("Family tree 1"));
    expect(screen.getByRole("button", { name: "Disable" }).hasAttribute("disabled")).toBe(true);
  });

  it("disables another tree", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ManageTreesDialog opened onClose={() => {}} onTreeRenamed={() => {}} />);
    await user.click(await screen.findByText("Family tree 2"));
    await user.click(screen.getByRole("button", { name: "Disable" }));
    expect(setTreeEnabled).toHaveBeenCalledWith("tok", "other", false);
  });

  describe("deleting", () => {
    const LISTING = { linked: {}, can_delete_trees: true, recycle_bin: false };
    const INFO = { people: 12, media: 4, size: 2048, media_elsewhere: false, accounts: 0, problem: null };
    const open = () => renderWithProviders(<ManageTreesDialog opened onClose={() => {}} onTreeRenamed={() => {}} />);

    beforeEach(() => {
      vi.mocked(fetchGrampsTrees).mockReset().mockResolvedValue(LISTING as never);
      vi.mocked(describeOwnTree).mockReset().mockResolvedValue(INFO);
      vi.mocked(deleteOwnTree).mockClear();
    });

    it("isn't offered on a hosted server, or away from the computer", async () => {
      const user = userEvent.setup();
      for (const listing of [null, { ...LISTING, can_delete_trees: false }]) {
        vi.mocked(fetchGrampsTrees).mockResolvedValue(listing as never);
        const { unmount } = open();
        await user.click(await screen.findByText("Family tree 2"));
        expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
        unmount();
      }
    });

    it("isn't offered for the tree in use, or one from Gramps", async () => {
      const user = userEvent.setup();
      vi.mocked(fetchGrampsTrees).mockResolvedValue({ ...LISTING, linked: { other: { db_path: "/g" } } } as never);
      open();
      await user.click(await screen.findByText("Family tree 1"));
      expect(screen.getByRole("button", { name: "Delete…" }).hasAttribute("disabled")).toBe(true);
      await user.click(screen.getByText("Family tree 2"));
      expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();
      expect(screen.getByRole("button", { name: "Stop using…" })).toBeTruthy();
    });

    it("says what goes, asks, and then says how to get it back", async () => {
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByText("Family tree 2"));
      await user.click(screen.getByRole("button", { name: "Delete…" }));
      expect(await screen.findByText('Move "Family tree 2" to the Trash?')).toBeTruthy();
      expect(screen.getByText(/People: 12\. Media files: 4\./)).toBeTruthy();
      expect(deleteOwnTree).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Move to Trash" }));
      expect(deleteOwnTree).toHaveBeenCalledWith("other");
      expect(await screen.findByText(/"Family tree 2" is now in the Trash\. To get it back/)).toBeTruthy();
    });

    it("drops the question when another tree is selected", async () => {
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByText("Family tree 2"));
      await user.click(screen.getByRole("button", { name: "Delete…" }));
      await screen.findByText('Move "Family tree 2" to the Trash?');
      await user.click(screen.getByText("Family tree 1"));
      expect(screen.queryByRole("button", { name: "Move to Trash" })).toBeNull();
    });

    it("explains instead of asking when Windows would erase it for good", async () => {
      const user = userEvent.setup();
      vi.mocked(fetchGrampsTrees).mockResolvedValue({ ...LISTING, recycle_bin: true } as never);
      vi.mocked(describeOwnTree).mockResolvedValue({ ...INFO, problem: "too_big" });
      open();
      await user.click(await screen.findByText("Family tree 2"));
      await user.click(screen.getByRole("button", { name: "Delete…" }));
      expect(await screen.findByText(/too big for the Recycle Bin/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Move to Recycle Bin" })).toBeNull();
    });
  });
});
