// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogEntry, Gramplet } from "../types";

const entry = (id: string, extra: object) =>
  ({ id, name: id, description: "d", version: "1.0.0", author: "a", category: "chart", ...extra }) as CatalogEntry;
const catalog = [
  entry("Ages", { kind: "window" }),
  entry("Children", { views: ["person"] }),
  entry("Everywhere", {}),
  entry("Notes", { views: ["person", "family"] }),
  entry("Old", { views: ["person"], version: "2.0.0" }),
];
const have = (id: string) => ({ id: `t-${id}`, handle: `h-${id}`, label: id, code: "", sourceId: id, sourceVersion: "1.0.0" }) as unknown as Gramplet;
let installed: Gramplet[] = [];

vi.mock("../grampletStore", async (original) => ({
  ...(await original<object>()),
  fetchCatalog: async () => catalog,
  installFromCatalog: async (e: CatalogEntry) => have(e.id),
}));
vi.mock("../grampletMedia", async (original) => ({
  ...(await original<object>()),
  fetchGramplets: async () => installed,
  canAuthorGramplets: () => true,
}));

import { getConfirmDialogRequest, resolveConfirmDialog } from "../../store/confirmDialog";
import { GrampletStorePanel } from "../GrampletStorePanel";
import { matchesScope, scopeTypes } from "../storeFilters";

beforeEach(() => {
  installed = [have("Children"), have("Old")];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const shown = () => [...document.querySelectorAll(".mantine-Card-root")].map((card) => card.querySelector("p")!.textContent);
async function open() {
  render(<MantineProvider env="test"><GrampletStorePanel onClose={() => {}} /></MantineProvider>);
  await screen.findByRole("radio", { name: /^New or needs update/ });
}
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

describe("the Store's filters", () => {
  it("start with what's new or needs an update, updates first", async () => {
    await open();
    expect(shown()).toEqual(["Old", "Ages", "Everywhere", "Notes"]);
  });

  it("combine status, what it's for, and the search", async () => {
    await open();
    choose("Families (2)");
    expect(shown()).toEqual(["Everywhere", "Notes"]);
    choose("General (1)");
    expect(shown()).toEqual(["Ages"]);
    choose("People (3)");
    choose("Installed (2)");
    expect(shown()).toEqual(["Children", "Old"]);
    fireEvent.change(screen.getByPlaceholderText(/^Search by name/), { target: { value: "old" } });
    expect(shown()).toEqual(["Old"]);
  });

  it("keep a just installed entry in place until a filter is chosen", async () => {
    await open();
    choose("Families (2)");
    fireEvent.click(screen.getAllByRole("button", { name: "Install" })[1]);
    await waitFor(() => expect(screen.getByRole("radio", { name: "New or needs update (1)" })).toBeTruthy());
    expect(shown()).toEqual(["Everywhere", "Notes"]);
    choose("People (2)");
    expect(shown()).toEqual(["Old", "Everywhere"]);
  });

  it("ask before installing what's shown", async () => {
    await open();
    choose("Families (2)");
    fireEvent.click(screen.getByRole("button", { name: "Install these (2)" }));
    expect(getConfirmDialogRequest()?.message).toMatch(/^Install these 2 Gramplets\?/);
    resolveConfirmDialog(false);
    await Promise.resolve();
    expect(screen.getByRole("button", { name: "Install these (2)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Install these (2)" }));
    resolveConfirmDialog(true);
    await screen.findByRole("radio", { name: "New or needs update (0)" });
  });

  it("ask before updating or removing what's shown, by name when it's one", async () => {
    await open();
    choose("People (3)");
    fireEvent.click(screen.getByRole("button", { name: "Update these (1)" }));
    expect(getConfirmDialogRequest()?.message).toBe('Update "Old"? You can undo it from History.');
    resolveConfirmDialog(false);
    choose("Installed (2)");
    fireEvent.click(screen.getByRole("button", { name: "Remove these (2)" }));
    expect(getConfirmDialogRequest()?.message).toMatch(/^Remove these 2 Gramplets\?/);
    resolveConfirmDialog(false);
  });

  it("offer everything when nothing is new", async () => {
    installed = [have("Ages")];
    await open();
    choose("General (0)");
    expect(shown()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Show all (1)" }));
    expect(shown()).toEqual(["Ages"]);
  });
});

describe("scopes", () => {
  it("offers only the lists some entry is made for", () => {
    expect(scopeTypes(catalog)).toEqual(["person", "family"]);
  });
  it("doesn't count a Gramplet with its own window under any list", () => {
    expect(matchesScope(catalog[0], "person")).toBe(false);
    expect(matchesScope(catalog[2], "note")).toBe(true);
  });
});
