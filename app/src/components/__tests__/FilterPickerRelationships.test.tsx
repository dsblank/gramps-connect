// @vitest-environment jsdom
// Relationships rules in the Filters dialog: people chosen through the
// People search, checkboxes for the options, applied as one GOQL rule.
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

const store = vi.hoisted(() => {
  const snapshot = { pickerExpr: null as string | null };
  return {
    snapshot,
    setPickerFilter: vi.fn(async (expr: string) => { snapshot.pickerExpr = expr; }),
    clearPickerFilter: vi.fn(async () => { snapshot.pickerExpr = null; }),
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
  };
});

vi.mock("../../store/registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getViewStore: () => store,
}));
vi.mock("../../store/customRuleMedia", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshCustomRules: vi.fn(async () => []),
}));
vi.mock("../../store/savedFilterMedia", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchSavedFilters: vi.fn(async () => []),
}));
vi.mock("../../auth/auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getToken: vi.fn(async () => "token"),
}));
vi.mock("../../store/bookmarks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadBookmarks: vi.fn(async () => {}),
}));
vi.mock("../../store/activityLog", () => ({ logActivity: vi.fn() }));
vi.mock("../../store/listSearch", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  searchList: vi.fn(async () => ({
    items: [{ handle: "hTHOMAS", gramps_id: "I0001", primary_name: { first_name: "Thomas", surname_list: [{ surname: "Hale" }] } }],
    totalCount: 1,
  })),
}));

import { FilterPickerDialog } from "../FilterPickerDialog";

Element.prototype.scrollIntoView ??= () => {};

describe("Relationships rules", () => {
  beforeEach(() => {
    store.snapshot.pickerExpr = null;
    store.setPickerFilter.mockClear();
  });

  it("picks people through the People search and applies the rule with its options", async () => {
    renderWithProviders(
      <FilterPickerDialog opened onClose={() => {}} viewKey="person" viewLabel="People" namespace="Person" />,
    );
    const user = userEvent.setup();
    const select = screen.getByRole("textbox", { name: "Choose a filter…" });
    await user.click(select);
    await user.type(select, "Descendants");
    await user.click(await screen.findByRole("option", { name: "Descendants of", hidden: true }));

    // The collapsed Filter Builder keeps a hidden copy of the inputs; the
    // ones under the dropdown come first.
    const [add] = screen.getAllByRole("button", { name: "Add a person…", hidden: true });
    expect(screen.getAllByRole("textbox", { name: "Generations", hidden: true })[0]).toHaveAttribute("placeholder", "All");
    await user.click(add);
    await user.click(await screen.findByText(/Thomas/));
    expect((await screen.findAllByText(/I0001/)).length).toBeGreaterThan(0);

    const [spouses] = screen.getAllByRole("checkbox", { name: "With their spouses", hidden: true });
    await user.click(spouses);
    await user.click(screen.getByRole("button", { name: /^Apply/ }));
    await waitFor(() => expect(store.setPickerFilter).toHaveBeenCalledTimes(1));
    const expr = store.setPickerFilter.mock.calls[0][0];
    expect(expr).toBe("(handle in descendants(handle=['hTHOMAS'], with_spouses=True))");
  });

  it("lists the Relationships rules first under Add a rule's search", async () => {
    const { builtinRules } = await import("../../data/builtinRules");
    expect(builtinRules.slice(0, 6).map((r) => r.category)).toEqual(Array(6).fill("Relationships"));
  });
});
