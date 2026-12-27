// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { Candidate } from "../../../store/photoMatch/match";

const people = vi.hoisted(() => ({ marked: [] as unknown[], candidates: [] as unknown[] }));
vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "token" }));
vi.mock("../../../store/photoMatch/load", () => ({
  loadPhotoContext: async () => ({ date: { min: 1921, max: 1922 }, places: [], attached: [] }),
  loadPeople: async () => people,
}));
vi.mock("../../../store/relationshipPathsApi", () => ({
  fetchRelationshipPaths: async () => [{ steps: [{ label: "" }, { label: "sister" }] }],
}));

import { FaceWhoPicker } from "../FaceWhoPicker";

const person = (handle: string, name: string, born: number): Candidate => ({
  handle, name, given: name.split(" ")[0], birth: { min: born, max: born + 1 }, death: null, places: new Set(), kin: new Map([["anna", 1]]),
});
const open = (onPick = vi.fn()) => {
  renderWithProviders(<FaceWhoPicker exclude={new Set()} media="photo" marked={["anna"]} ages={new Map()} onPick={onPick} onCancel={() => {}} />);
  return onPick;
};

beforeEach(() => {
  people.marked = [person("anna", "Anna Berg", 1890)];
  people.candidates = [person("mary", "Mary Berg", 1887), person("tom", "Tom Berg", 1915)];
});

it("offers likely people with the reason, and names one with a click", async () => {
  const onPick = open();
  await waitFor(() => expect(screen.getByText("Anna's sister, about 34 in 1921")).toBeTruthy());
  fireEvent.click(screen.getByText("Mary Berg"));
  expect(onPick).toHaveBeenCalledWith({ handle: "mary", label: "Mary Berg" }, null);
});

it("goes by the age typed, and passes it on", async () => {
  const onPick = open();
  await waitFor(() => expect(screen.getByText("Mary Berg")).toBeTruthy());
  fireEvent.change(screen.getByLabelText("About how old?"), { target: { value: "child" } });
  expect(screen.queryByText("Mary Berg")).toBeNull();
  fireEvent.click(screen.getByText("Tom Berg"));
  expect(onPick).toHaveBeenCalledWith({ handle: "tom", label: "Tom Berg" }, { min: 2, max: 12 });
});

it("is just the search when nobody is likely", async () => {
  people.candidates = [];
  open();
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByText("Likely people")).toBeNull();
  expect(screen.queryByLabelText("About how old?")).toBeNull();
  expect(screen.getByPlaceholderText("Type a name")).toBeTruthy();
});
