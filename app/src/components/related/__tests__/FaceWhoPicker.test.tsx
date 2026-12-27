// @vitest-environment jsdom
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { Candidate } from "../../../store/photoMatch/match";

const people = vi.hoisted(() => ({ marked: [] as unknown[], candidates: [] as unknown[] }));
vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "token" }));
vi.mock("../../../store/photoMatch/load", () => ({
  loadPhotoContext: async () => ({ date: { modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, 1921, false], text: "", newyear: 0 }, places: [], attached: [] }),
  loadPeople: async () => people,
}));
vi.mock("../../../store/relationshipPathsApi", () => ({
  fetchRelationshipPaths: async () => [{ steps: [{ label: "" }, { label: "sister" }] }],
}));

import { FaceWhoPicker } from "../FaceWhoPicker";

const person = (handle: string, name: string, born: number): Candidate => ({
  handle, name, given: name.split(" ")[0], birth: { min: born, max: born + 1 }, death: null, places: new Set(), kin: new Map([["anna", 1]]),
});
function Picker({ onPick }: { onPick: () => void }) {
  const [taken, setTaken] = useState<string | null>(null);
  return (
    <FaceWhoPicker exclude={new Set()} media="photo" marked={["anna"]} ages={NO_AGES} taken={taken} onTaken={setTaken} onPick={onPick} onCancel={() => {}} />
  );
}
const NO_AGES = new Map();
const open = (onPick = vi.fn()) => {
  renderWithProviders(<Picker onPick={onPick} />);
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
  fireEvent.change(screen.getByLabelText("How old are they in the image?"), { target: { value: "before 12" } });
  expect(screen.queryByText("Mary Berg")).toBeNull();
  fireEvent.click(screen.getByText("Tom Berg"));
  expect(onPick).toHaveBeenCalledWith({ handle: "tom", label: "Tom Berg" }, { min: 0, max: 12 });
});

it("starts from the photo's date, and goes by one typed instead", async () => {
  open();
  await waitFor(() => expect(screen.getByText("Anna's sister, about 34 in 1921")).toBeTruthy());
  const when = screen.getByLabelText("When was the image made?") as HTMLInputElement;
  expect(when.value).toBe("1921");
  fireEvent.change(when, { target: { value: "1905" } });
  expect(screen.getByText("Anna's sister, about 18 in 1905")).toBeTruthy();
  expect(screen.queryByText("Tom Berg")).toBeNull();
  fireEvent.change(when, { target: { value: "about 1930" } });
  expect(screen.getByText("Tom Berg")).toBeTruthy();
});

it("has the date editors' help on what can be typed, without what only they do", async () => {
  open();
  fireEvent.click(await screen.findByLabelText("What can I type in a date?"));
  expect(await screen.findByText("Typing a date")).toBeTruthy();
  expect(screen.getByText("Use the words of your language.")).toBeTruthy();
});

it("is just the search when nobody is likely", async () => {
  people.candidates = [];
  open();
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByText("Likely people")).toBeNull();
  expect(screen.queryByLabelText("How old are they in the image?")).toBeNull();
  expect(screen.getByPlaceholderText("Type a name")).toBeTruthy();
});
