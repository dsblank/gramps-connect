// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

vi.mock("../../store/confirmDialog", () => ({ confirmDialog: vi.fn() }));

import { confirmDialog } from "../../store/confirmDialog";
import { GrampsLockNotice } from "../GrampsTreeStatus";

const LOCK = { by: "dsblank@precision", since: "2025-08-26T06:24:00" };

describe("GrampsLockNotice", () => {
  it("says who locked the tree, and why it may be a leftover", () => {
    renderWithProviders(<GrampsLockNotice lock={LOCK} />);
    expect(screen.getByText(/Locked by dsblank@precision since/)).toBeTruthy();
    expect(screen.getByText(/stopped without unlocking it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlock…" })).toBeNull();
  });

  it("unlocks only once confirmed", async () => {
    const onUnlock = vi.fn(async () => {});
    renderWithProviders(<GrampsLockNotice lock={LOCK} onUnlock={onUnlock} />);

    vi.mocked(confirmDialog).mockResolvedValueOnce(false);
    await userEvent.click(screen.getByRole("button", { name: "Unlock…" }));
    expect(onUnlock).not.toHaveBeenCalled();

    vi.mocked(confirmDialog).mockResolvedValueOnce(true);
    await userEvent.click(screen.getByRole("button", { name: "Unlock…" }));
    expect(vi.mocked(confirmDialog).mock.calls[1][0]).toMatch(/Only unlock it if Gramps isn't using this tree/);
    expect(onUnlock).toHaveBeenCalledOnce();
  });
});
