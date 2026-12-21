// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import { SOURCE_VIEW } from "../../../store/views";

vi.mock("../../../auth/auth", async (orig) => ({ ...(await orig<object>()), getToken: vi.fn(async () => "token"), hasPermissions: () => true }));
vi.mock("../../../store/objectsApi", async (orig) => ({
  ...(await orig<object>()),
  fetchPlainObject: vi.fn(async () => ({ handle: "S1", reporef_list: [{ ref: "R1", call_number: "", media_type: "Book" }] })),
}));
const updateRefListEntry = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock("../../../store/refListApi", () => ({ updateRefListEntry }));

import { RefEditDialog } from "../RefEditDialog";

describe("RefEditDialog: a repository reference's media type", () => {
  it("takes a media type of the tree's own, not only Gramps' list", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithProviders(
      <RefEditDialog opened onClose={() => {}} refType="repo" view={SOURCE_VIEW} objectHandle="S1" listField="reporef_list"
        targetHandle="R1" refMeta={{ ref: "R1", media_type: "Book" } as never} onSaved={onSaved} />,
    );
    const input = await screen.findByRole("textbox", { name: "Media type" });
    await waitFor(() => expect(input).toHaveValue("Book"));
    await user.clear(input);
    await user.type(input, "Probate file");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const update = updateRefListEntry.mock.calls[0][5] as (entry: Record<string, unknown>) => Record<string, unknown>;
    expect(update({ ref: "R1", call_number: "", media_type: "Book" })).toEqual({ ref: "R1", call_number: "", media_type: "Probate file" });
  });
});
