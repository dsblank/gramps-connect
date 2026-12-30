// @vitest-environment jsdom
// "Show who was alive" starts from the years the chart's main person lived,
// and starts over when someone else becomes the root (issue #404).
import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { TreePersonRaw } from "../../../store/treeData";

const person = (handle: string, name: string, birth: string, death: string) =>
  ({ handle, gramps_id: handle, gender: 0, profile: { name_given: name, birth: { date: birth }, death: { date: death } } }) as TreePersonRaw;
const people = [person("ann", "Ann", "1800", "1860"), person("bob", "Bob", "1830", "1899")];

vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "token" }));
vi.mock("../../../store/treeData", async (original) => ({
  ...(await original<object>()),
  resolveTreeRoot: async ({ handle }: { handle: string }) => ({ handle, grampsId: handle, label: handle === "ann" ? "Ann" : "Bob" }),
  fetchTreeData: async () => people,
  ensureClusterLoaded: async () => people,
}));
vi.mock("../FamilyGraphView", () => ({
  FamilyGraphView: ({ onSelectPerson }: { onSelectPerson: (handle: string) => void }) => (
    <button onClick={() => onSelectPerson("bob")}>pick Bob</button>
  ),
}));
// The local database can't open here; nothing below reads it.
vi.mock("sql.js/dist/sql-wasm-browser.js", () => ({ default: () => new Promise(() => {}) }));
vi.mock("../TreeChart", () => ({ TreeChart: () => null }));

import { TreeView } from "../TreeView";
import { useAliveYears } from "../useAliveYears";

beforeAll(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});
afterEach(cleanup);

it("forgets the years picked when the root changes, and only then", () => {
  const { result, rerender } = renderHook(({ root, all }) => useAliveYears(all, root), { initialProps: { root: "ann", all: people } });
  act(() => result.current.setOn(true));
  expect(result.current.span).toEqual([1800, 1860]);
  act(() => result.current.pick([1840, 1850]));
  rerender({ root: "ann", all: [...people] });
  expect(result.current.span).toEqual([1840, 1850]);
  rerender({ root: "bob", all: people });
  expect(result.current.span).toEqual([1830, 1899]);
});

it("follows the person Generations is centered on, as does the heading", async () => {
  render(<MantineProvider><TreeView subject={{ type: "person", handle: "ann" }} /></MantineProvider>);
  fireEvent.click(await screen.findByText("Generations"));
  fireEvent.click(await screen.findByLabelText("Show who was alive"));
  await screen.findByText("1800–1860");
  fireEvent.click(screen.getByText("pick Bob"));
  fireEvent.click(await screen.findByText("Make this person the root"));
  await screen.findByText("1830–1899");
  await waitFor(() => expect(screen.queryByText("Ann")).toBeNull());
});
