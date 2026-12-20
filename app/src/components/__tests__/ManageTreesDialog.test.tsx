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
}));

import { fetchTrees, setTreeEnabled } from "../../store/adminApi";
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
});
