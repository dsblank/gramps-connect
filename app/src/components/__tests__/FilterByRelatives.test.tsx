// @vitest-environment jsdom
// "Filter by relatives ▾" in the selection pane: the menu sends a rule
// for the selected people, and the People list's Filters dialog opens with
// it added to the filter already applied.
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act } from "react";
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
vi.mock("../../store/personLabels", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePersonLabels: () => (h: string) => (h === "hTHOMAS" ? "[I0001] Thomas Hale" : undefined),
}));
vi.mock("../../store/listSearch", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  searchList: vi.fn(async () => ({
    items: [{ handle: "hTHOMAS", gramps_id: "I0001", primary_name: { first_name: "Thomas", surname_list: [{ surname: "Hale" }] } }],
    totalCount: 1,
  })),
}));

import { FilterByRelativesButton } from "../related/FilterByRelativesButton";
import { CurrentPageContext } from "../related/CurrentPageContext";
import { ListHeader } from "../ListHeader";
import { PERSON_VIEW, viewForNamespace } from "../../store/views";
import { setFilterPickerState } from "../../store/filterPickerState";
import { addRuleRow, createEmptyTree, type FilterRuleRow } from "../../store/goqlFilterTree";
import * as requests from "../../store/filterPickerRequests";
import { ruleStartToken } from "../../data/rulePeople";

Element.prototype.scrollIntoView ??= () => {};

function onPage(type: string, ui: React.ReactNode) {
  return <CurrentPageContext.Provider value={{ type, handles: [] }}>{ui}</CurrentPageContext.Provider>;
}

describe("Filter by relatives", () => {
  beforeEach(() => {
    store.snapshot.pickerExpr = null;
    store.setPickerFilter.mockClear();
    setFilterPickerState("person", createEmptyTree("Person"));
  });

  it("shows only for people on the People list", () => {
    const family = viewForNamespace("Family");
    const { unmount } = renderWithProviders(onPage("family", <FilterByRelativesButton view={PERSON_VIEW} handles={["h1"]} />));
    expect(screen.queryByRole("button", { name: /Filter by relatives/ })).toBeNull();
    unmount();
    const second = renderWithProviders(onPage("family", <FilterByRelativesButton view={family} handles={["h1"]} />));
    expect(screen.queryByRole("button", { name: /Filter by relatives/ })).toBeNull();
    second.unmount();
    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={["h1"]} />));
    expect(screen.getByRole("button", { name: /Filter by relatives/ })).toBeEnabled();
  });

  it("is off past the most people one rule can hold", () => {
    const many = Array.from({ length: 1001 }, (_, i) => `h${i}`);
    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={many} />));
    expect(screen.getByRole("button", { name: /Filter by relatives/ })).toBeDisabled();
  });

  it("sends the chosen rule with the selected people", async () => {
    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={["h1", "h2"]} />));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Filter by relatives/ }));
    expect(await screen.findByText("Relatives of these 2 people:")).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Brothers and sisters", hidden: true }));
    expect(requests.takeFilterRuleRequest("person")).toMatchObject({
      viewKey: "person", presetId: "siblings-of", values: { people: "h1 h2" },
    });
  });

  it("names the people in its heading, without their Gramps ID", async () => {
    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={["hTHOMAS", "h2", "h3"]} />));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Filter by relatives/ }));
    expect(await screen.findByText("Relatives of Thomas Hale and 2 others:")).toBeInTheDocument();
    // No group section unless the list is filtered by one.
    expect(screen.queryByText("Relatives of bookmarked people:")).toBeNull();
  });

  it("offers the bookmarked people when the list is filtered by them, replacing that rule", async () => {
    let applied = createEmptyTree("Person");
    applied = addRuleRow(applied, applied.root.id, "bookmarked");
    setFilterPickerState("person", applied);
    store.snapshot.pickerExpr = "(handle in Env.BOOKMARKED_PEOPLE)";

    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={["hTHOMAS"]} />));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Filter by relatives/ }));
    expect(await screen.findByText("Relatives of bookmarked people:")).toBeInTheDocument();
    const spouses = screen.getAllByRole("menuitem", { name: "Spouses and partners", hidden: true });
    expect(spouses).toHaveLength(2);
    await user.click(spouses[1]);
    expect(requests.takeFilterRuleRequest("person")).toMatchObject({
      presetId: "spouses-of", values: { people: "Env.BOOKMARKED_PEOPLE" }, replacing: applied.root.children[0].id,
    });
  });

  it("starts from a relationship rule the list is filtered by, kept whole", async () => {
    let applied = createEmptyTree("Person");
    applied = addRuleRow(applied, applied.root.id, "ancestors-of");
    const row = applied.root.children[0] as FilterRuleRow;
    applied = { ...applied, root: { ...applied.root, children: [{ ...row, values: { people: "Env.BOOKMARKED_PEOPLE", generations: "2", fromGeneration: "2" } }] } };
    setFilterPickerState("person", applied);
    store.snapshot.pickerExpr = "(handle in ancestors(handle=Env.BOOKMARKED_PEOPLE, generations=2, min_generations=2))";

    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={["hTHOMAS"]} />));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Filter by relatives/ }));
    expect(await screen.findByText("Relatives of ancestors of bookmarked people, 2 generations, from generation 2:")).toBeInTheDocument();
    await user.click(screen.getAllByRole("menuitem", { name: "Children", hidden: true })[1]);
    const request = requests.takeFilterRuleRequest("person");
    expect(request).toMatchObject({ presetId: "children-of", replacing: row.id });
    expect(request?.values.people).toBe(ruleStartToken("ancestors-of", { people: "Env.BOOKMARKED_PEOPLE", generations: "2", fromGeneration: "2" }));
  });

  it("offers no second section for a filter that can't say who the list shows", async () => {
    let applied = createEmptyTree("Person");
    applied = addRuleRow(applied, applied.root.id, "females");
    setFilterPickerState("person", applied);
    store.snapshot.pickerExpr = "(gender == Person.FEMALE)";
    renderWithProviders(onPage("person", <FilterByRelativesButton view={PERSON_VIEW} handles={["hTHOMAS"]} />));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Filter by relatives/ }));
    await screen.findByText("Relatives of Thomas Hale:");
    expect(screen.getAllByRole("menuitem", { name: "Children", hidden: true })).toHaveLength(1);
  });

  it("puts a rule for the bookmarked people in place of the Bookmarked rule", async () => {
    let applied = createEmptyTree("Person");
    applied = addRuleRow(applied, applied.root.id, "bookmarked");
    setFilterPickerState("person", applied);
    store.snapshot.pickerExpr = "(handle in Env.BOOKMARKED_PEOPLE)";

    renderWithProviders(<ListHeader view={PERSON_VIEW} />);
    const user = userEvent.setup();
    act(() => requests.requestFilterRule("person", "spouses-of", { people: "Env.BOOKMARKED_PEOPLE" }, applied.root.children[0].id));

    expect((await screen.findAllByText("Bookmarked people")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /^Apply/ }));
    await waitFor(() => expect(store.setPickerFilter).toHaveBeenCalledTimes(1));
    expect(store.setPickerFilter.mock.calls[0][0]).toBe("(handle in spouses_of(handle=Env.BOOKMARKED_PEOPLE))");
  });

  it("opens the Filters dialog with the rule added to the filter already applied", async () => {
    let applied = createEmptyTree("Person");
    applied = addRuleRow(applied, applied.root.id, "females");
    setFilterPickerState("person", applied);
    store.snapshot.pickerExpr = "(gender == Person.FEMALE)";

    renderWithProviders(<ListHeader view={PERSON_VIEW} />);
    const user = userEvent.setup();
    act(() => requests.requestFilterRule("person", "descendants-of", { people: "hTHOMAS" }));

    expect((await screen.findAllByText("[I0001] Thomas Hale")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /^Apply/ }));
    await waitFor(() => expect(store.setPickerFilter).toHaveBeenCalledTimes(1));
    const expr = store.setPickerFilter.mock.calls[0][0];
    expect(expr).toContain("gender == Person.FEMALE");
    expect(expr).toContain("handle in descendants(handle=['hTHOMAS'])");
    // Taken once: a later ListHeader doesn't see it again.
    expect(requests.takeFilterRuleRequest("person")).toBeNull();
  });

  it("leaves a rule that's never applied out of the header and the next rule", async () => {
    let applied = createEmptyTree("Person");
    applied = addRuleRow(applied, applied.root.id, "females");
    setFilterPickerState("person", applied);
    store.snapshot.pickerExpr = "(gender == Person.FEMALE)";

    renderWithProviders(<ListHeader view={PERSON_VIEW} />);
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "Filters (1)" })).toBeInTheDocument();

    // Added, then the dialog closed without Apply.
    act(() => requests.requestFilterRule("person", "descendants-of", { people: "hTHOMAS" }));
    expect((await screen.findAllByText("[I0001] Thomas Hale")).length).toBeGreaterThan(0);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull());
    expect(screen.getByRole("button", { name: "Filters (1)" })).toBeInTheDocument();

    // The next rule joins what's applied, not the rule left unapplied.
    act(() => requests.requestFilterRule("person", "spouses-of", { people: "hTHOMAS" }));
    await user.click(await screen.findByRole("button", { name: /^Apply/ }));
    await waitFor(() => expect(store.setPickerFilter).toHaveBeenCalledTimes(1));
    const expr = store.setPickerFilter.mock.calls[0][0];
    expect(expr).toContain("gender == Person.FEMALE");
    expect(expr).toContain("spouses_of(handle=['hTHOMAS'])");
    expect(expr).not.toContain("descendants(");
    await waitFor(() => expect(screen.getByRole("button", { name: "Filters (2)" })).toBeInTheDocument());
  });
});
