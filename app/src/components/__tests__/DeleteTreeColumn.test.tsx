// @vitest-environment jsdom
// Issue #434: a shared column can be deleted for good from the Columns dialog.
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

const COLUMN = { id: "goql_gc", view: "person", expr: "len(children)", title: "Grandchildren", handle: "h1" };
const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  rules: vi.fn(),
  deleteObject: vi.fn(),
  undo: vi.fn(),
}));

vi.mock("../../auth/auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getToken: vi.fn(async () => "token"),
  getTreeId: () => "tree-a",
  hasPermissions: (...wanted: string[]) => wanted.every((p) => mocks.permissions.has(p)),
}));
vi.mock("../../store/customRuleMedia", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshCustomRules: mocks.rules,
}));
vi.mock("../../store/objectsApi", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deleteObject: mocks.deleteObject,
}));
vi.mock("../../store/treeColumnMedia", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshTreeColumns: vi.fn(async () => []),
}));
vi.mock("../undoNotice", () => ({ showUndoNotice: mocks.undo }));

import { getTreeColumns, setColumnLayout, setTreeColumns } from "../../store/columnSettings";
import { PERSON_VIEW } from "../../store/views";
import { ColumnSettingsDialog } from "../ColumnSettingsDialog";

async function openColumn() {
  const user = userEvent.setup();
  renderWithProviders(<ColumnSettingsDialog view={PERSON_VIEW} opened onClose={() => {}} />);
  await user.click(await screen.findByRole("button", { name: /^Grandchildren/ }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.permissions = new Set(["AddObject", "EditObject", "DeleteObject"]);
  mocks.rules.mockResolvedValue([]);
  mocks.deleteObject.mockResolvedValue([{ type: "delete" }]);
  setTreeColumns([COLUMN]);
  setColumnLayout("person", { shared: ["goql_gc"], custom: [], order: [], hidden: [] });
});

describe("Delete from the tree", () => {
  it("names the rules that use the column, then deletes it with an Undo", async () => {
    mocks.rules.mockResolvedValue([
      { id: "r1", name: "Many grandchildren", namespace: "Person", whereExpr: "`goql_gc` > 5" },
      { id: "r2", name: "Unrelated", namespace: "Person", whereExpr: "gender == 1" },
    ]);
    const user = await openColumn();
    await user.click(screen.getByRole("button", { name: "Delete from the tree…" }));
    expect(await screen.findByText(/will stop working: Many grandchildren$/)).toBeTruthy();
    expect(mocks.deleteObject).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mocks.undo).toHaveBeenCalled());
    expect(mocks.deleteObject.mock.calls[0][2]).toBe("h1");
    expect(mocks.undo.mock.calls[0][0].transaction).toEqual([{ type: "delete" }]);
    expect(getTreeColumns("person")).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Grandchildren/ })).toBeNull();

    // Undo puts the row back.
    mocks.undo.mock.calls[0][0].onUndone();
    expect(await screen.findByRole("button", { name: /^Grandchildren/ })).toBeTruthy();
  });

  it("keeps the column when the delete fails", async () => {
    mocks.deleteObject.mockRejectedValue(new Error("Nope"));
    const user = await openColumn();
    await user.click(screen.getByRole("button", { name: "Delete from the tree…" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(false));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Nope")).toBeTruthy();
    expect(getTreeColumns("person")).toHaveLength(1);
    expect(mocks.undo).not.toHaveBeenCalled();
  });

  it("isn't offered to someone who can't delete", async () => {
    mocks.permissions = new Set(["AddObject", "EditObject"]);
    await openColumn();
    expect(screen.getByRole("button", { name: /^Remove from this list/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete from the tree…" })).toBeNull();
  });
});
