// @vitest-environment jsdom
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { Candidate } from "../../../store/photoMatch/match";
import type { ImageSetting } from "../../../store/photoMatch/useLikelyPeople";

const context = vi.hoisted(() => ({ own: null as unknown, places: [] as unknown[], events: [] as unknown[] }));
const people = vi.hoisted(() => ({ marked: [] as unknown[], candidates: [] as unknown[], families: [] as unknown[], events: [] as unknown[] }));
vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "token" }));
vi.mock("../../../store/photoMatch/load", () => ({
  loadEvent: async () => ({ handle: "w", type: "Marriage", date: { modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, 1905, false], text: "", newyear: 0 }, place: null, people: ["mary"] }),
  loadPhotoContext: async () => ({ title: "Berg family picnic", own: context.own, date: { modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, 1921, false], text: "", newyear: 0 }, places: [], ownPlaces: context.places, attached: [], events: context.events }),
  loadPeople: async () => people,
  // The cemetery is in the town.
  placesWithin: async (_token: string, places: string[]) => new Map<string, string>([...places.map((p) => [p, p] as const), ...(places.includes("dayton") ? [["cemetery", "dayton"] as const] : [])]),
}));
// Building a title loads the tree's places, which needs a browser's database.
vi.mock("../../../store/placeIndex", async (original) => ({ ...(await original<object>()), displayPlaceTitle: () => null }));
vi.mock("../../../store/relationshipPathsApi", () => ({
  fetchRelationshipPaths: async () => [{ steps: [{ label: "" }, { label: "sister" }] }],
}));

import { IdentifyPanel } from "../IdentifyPanel";

// jsdom has none; the Gender dropdown scrolls to its chosen row.
Element.prototype.scrollIntoView ??= () => {};

const DATE_1921 = { modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, 1921, false], text: "", newyear: 0 };
const person = (handle: string, name: string, born: number, gender = 2): Candidate => ({
  handle, name, gender, given: name.split(" ")[0], birth: { min: born, max: born + 1 }, death: null, places: new Set(), kin: new Map([["anna", 1]]),
});
const onSaveDate = vi.fn(async () => {});
function Picker({ onPick, naming = true, ageTexts = NO_AGES, start = {} }: { onPick: () => void; naming?: boolean; ageTexts?: Map<string, string>; start?: ImageSetting }) {
  const [taken, setTaken] = useState<string | null>(null);
  const [setting, setSetting] = useState<ImageSetting>(start);
  return (
    <IdentifyPanel naming={naming} boxes={BOXES} chosen={null} onChoose={() => {}} editing={false} changed={false} onEdit={() => {}} onSaveBox={() => {}} onChangeBox={() => {}} setting={setting} onSetting={setSetting} exclude={new Set()} media="photo" marked={["anna"]} ages={ageTexts.size ? TYPED : NO_AGES} ageTexts={ageTexts} onAge={() => {}} unnamed={NONE} reopened={null} onReopen={() => {}} onLater={onLater} onForget={() => {}} isOn={() => undefined} onAddTo={onAddTo} taken={taken} onTaken={setTaken} onSaveDate={onSaveDate} onPick={onPick} onCancel={() => {}} />
  );
}
const NO_AGES = new Map();
const TYPED = new Map([["anna", { min: 28, max: 33 }]]);
const BOXES = ["anna", "karl", "baby", "ruth"].map((handle) => ({ type: "person", handle, label: handle, rect: [1, 1, 9, 9] }));
const NONE: [] = [];
const onLater = vi.fn();
const onAddTo = vi.fn(async () => {});
const open = (onPick = vi.fn()) => {
  renderWithProviders(<Picker onPick={onPick} />);
  return onPick;
};

beforeEach(() => {
  context.own = DATE_1921;
  context.places = [];
  context.events = [];
  onSaveDate.mockClear();
  people.events = [];
  people.marked = [person("anna", "Anna Berg", 1890)];
  people.candidates = [person("mary", "Mary Berg", 1887), person("tom", "Tom Berg", 1915)];
});

it("says which image it's about", async () => {
  open();
  await waitFor(() => expect(screen.getByText("Berg family picnic")).toBeTruthy());
});

it("says about how old everyone marked was, unless an age was typed or nothing's recorded", async () => {
  const guess = { ...person("karl", "Karl Berg", 1885), birth: { min: 1880, max: 1890, estimated: true } };
  people.marked = [person("anna", "Anna Berg", 1890), guess, person("baby", "Baby Berg", 1921), { ...person("ruth", "Ruth", 1900), birth: null }];
  const { unmount } = renderWithProviders(<Picker onPick={() => {}} naming={false} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "anna about 31" })).toBeTruthy());
  expect(screen.getByRole("button", { name: "baby born 1921" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "karl probably 31–41" })).toBeTruthy();
  expect(screen.getByText("Age in 1921")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ruth" })).toBeTruthy();
  unmount();
  renderWithProviders(<Picker onPick={() => {}} naming={false} ageTexts={new Map([["anna", "about 30"]])} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "baby born 1921" })).toBeTruthy());
  expect(screen.getByRole("button", { name: "anna Age: about 30" })).toBeTruthy();
});

it("offers likely people with the reason, and names one with a click", async () => {
  const onPick = open();
  await waitFor(() => expect(screen.getByText("Anna's sister, about 34 in 1921")).toBeTruthy());
  fireEvent.click(screen.getByText("Mary Berg"));
  expect(onPick).toHaveBeenCalledWith({ handle: "mary", label: "Mary Berg" }, "");
});

it("goes by the age typed, and passes it on", async () => {
  const onPick = open();
  await waitFor(() => expect(screen.getByText("Mary Berg")).toBeTruthy());
  fireEvent.change(screen.getByLabelText("How old are they in the image?"), { target: { value: "before 12" } });
  expect(screen.queryByText("Mary Berg")).toBeNull();
  fireEvent.click(screen.getByText("Tom Berg"));
  expect(onPick).toHaveBeenCalledWith({ handle: "tom", label: "Tom Berg" }, "before 12");
});

it("puts who took part in the occasion first, and dates the image by it", async () => {
  people.events = [{ handle: "w", type: "Marriage", date: { ...DATE_1921, dateval: [0, 0, 1905, false] }, place: null, people: ["mary"] }];
  people.candidates = [person("alma", "Alma Berg", 1880), person("mary", "Mary Berg", 1887)];
  open();
  await waitFor(() => expect(screen.getByText("Mary Berg")).toBeTruthy());
  fireEvent.click(screen.getByRole("textbox", { name: "What's the occasion?" }));
  fireEvent.click(await screen.findByRole("option", { name: "Marriage, 1905: Mary", hidden: true }));
  await waitFor(() => expect((screen.getByLabelText("When was the image made?") as HTMLInputElement).value).toBe("1905"));
  expect(screen.getAllByText(/ Berg$/).map((e) => e.textContent)).toEqual(["Mary Berg", "Alma Berg"]);
  expect(screen.getByText("Anna's sister, Marriage, about 18 in 1905")).toBeTruthy();
  fireEvent.click(screen.getByText("Add the image to this event"));
  expect(onAddTo).toHaveBeenCalledWith("Event", "w");
});

it("goes by a place instead of an occasion, puts who was there first, and adds the image to it", async () => {
  context.places = [{ handle: "dayton", title: "Dayton, Ohio" }];
  people.candidates = [person("alma", "Alma Berg", 1890), { ...person("mary", "Mary Berg", 1890), places: new Set(["cemetery"]) }];
  open();
  // It's on a place and no event, so it starts there.
  await waitFor(() => expect((screen.getByRole("textbox", { name: "Where was it?" }) as HTMLInputElement).value).toBe("Dayton, Ohio"));
  await waitFor(() => expect(screen.getByText(/was in Dayton, Ohio/)).toBeTruthy());
  expect(screen.getAllByText(/ Berg$/).map((e) => e.textContent)).toEqual(["Mary Berg", "Alma Berg"]);
  // Already on it.
  expect(screen.queryByText("Add the image to this place")).toBeNull();
  // On the other side the place isn't offered, and is still there on return.
  fireEvent.click(screen.getByText("Occasion"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "What's the occasion?" })).toBeTruthy());
  fireEvent.click(screen.getByText("Location"));
  await waitFor(() => expect((screen.getByRole("textbox", { name: "Where was it?" }) as HTMLInputElement).value).toBe("Dayton, Ohio"));
});

it("offers to add the image to a place it isn't on, never to an event as well", async () => {
  renderWithProviders(<Picker onPick={() => {}} start={{ side: "location", location: { handle: "dayton", label: "Dayton, Ohio" }, occasion: { kind: "event", handle: "w", label: "Wedding" } }} />);
  fireEvent.click(await screen.findByText("Add the image to this place"));
  expect(onAddTo).toHaveBeenCalledWith("Place", "dayton");
  expect(screen.queryByText("Add the image to this event")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: "Add the image to this place" }).hasAttribute("data-loading")).toBe(false));
  // The event picked earlier is kept on its own side, and says it has no place.
  fireEvent.click(screen.getByText("Occasion"));
  await waitFor(() => expect(screen.getByText("Add the image to this event")).toBeTruthy());
  expect(screen.queryByText("Add the image to this place")).toBeNull();
  expect(screen.getByText(/This event has no place recorded/)).toBeTruthy();
});

it("doesn't offer to add the image to a place when it's on an event already", async () => {
  context.events = [{ handle: "w", type: "Marriage", date: null, place: null, people: [] }];
  renderWithProviders(<Picker onPick={() => {}} start={{ side: "location", location: { handle: "dayton", label: "Dayton, Ohio" } }} />);
  await waitFor(() => expect(screen.getByText("This image is on an event, which says where it was.")).toBeTruthy());
  expect(screen.queryByText("Add the image to this place")).toBeNull();
});

it("asks only about the image until a box is drawn", async () => {
  renderWithProviders(<Picker onPick={vi.fn()} naming={false} />);
  await screen.findByLabelText("When was the image made?");
  expect(screen.queryByText("Who is this?")).toBeNull();
  expect(screen.getByText(/Drag a box/)).toBeTruthy();
});

it("keeps a face for later with what was said of it", async () => {
  open();
  fireEvent.change(await screen.findByLabelText("How old are they in the image?"), { target: { value: "about 6" } });
  fireEvent.click(screen.getByText("Name later"));
  expect(onLater).toHaveBeenCalledWith({ age: { min: 5, max: 7 }, ageText: "about 6", gender: "U" });
});

it("starts a new person with the button too", async () => {
  const onPick = open();
  fireEvent.click(await screen.findByRole("button", { name: "New Person" }));
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Otto" } });
  fireEvent.click(screen.getByText("Add"));
  expect(onPick).toHaveBeenCalledWith({ first: "Otto", surname: "", gender: "U" }, "");
});

it("goes by the gender chosen, and gives it to a new person", async () => {
  people.candidates = [person("mary", "Mary Berg", 1887, 0), person("tom", "Tom Berg", 1887, 1), person("kim", "Kim Berg", 1887, 2)];
  const onPick = open();
  await waitFor(() => expect(screen.getByText("Mary Berg")).toBeTruthy());
  fireEvent.click(screen.getByRole("textbox", { name: "Gender" }));
  fireEvent.click(await screen.findByRole("option", { name: "Male", hidden: true }));
  expect(screen.queryByText("Mary Berg")).toBeNull();
  expect(screen.getAllByText(/Berg$/).map((e) => e.textContent)).toEqual(["Tom Berg", "Kim Berg"]);
  fireEvent.change(screen.getByPlaceholderText("Type a name"), { target: { value: "Otto Hall" } });
  fireEvent.click(await screen.findByText("New Person: Otto Hall"));
  expect((screen.getByRole("textbox", { name: "Gender" }) as HTMLInputElement).value).toBe("Male");
  fireEvent.click(screen.getByText("Add"));
  expect(onPick).toHaveBeenCalledWith({ first: "Otto", surname: "Hall", gender: "M" }, "");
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

it("saves another date to the image, once there is one to save", async () => {
  open();
  const when = await screen.findByLabelText("When was the image made?");
  expect(screen.queryByText("Save")).toBeNull();
  fireEvent.change(when, { target: { value: "nonsense" } });
  expect(screen.queryByText("Save")).toBeNull();
  fireEvent.change(when, { target: { value: "about 1905" } });
  fireEvent.click(screen.getByText("Save"));
  expect(onSaveDate).toHaveBeenCalledWith(expect.objectContaining({ modifier: 3, dateval: [0, 0, 1905, false] }));
});

it("offers to save the date of the image's event when the image has none", async () => {
  context.own = null;
  open();
  expect(((await screen.findByLabelText("When was the image made?")) as HTMLInputElement).value).toBe("1921");
  expect(screen.getByText("Save")).toBeTruthy();
});

it("has the date editors' help on what can be typed, without what only they do", async () => {
  open();
  fireEvent.click(await screen.findByLabelText("What can I type in a date?"));
  expect(await screen.findByText("Typing a date")).toBeTruthy();
  expect(screen.getByText("Use the words of your language.")).toBeTruthy();
});

it("asks only for the date when nobody is likely", async () => {
  people.candidates = [];
  open();
  await screen.findByLabelText("When was the image made?");
  expect(screen.queryByText("Likely people")).toBeNull();
  expect(screen.queryByLabelText("How old are they in the image?")).toBeNull();
  expect(screen.queryByLabelText("Gender")).toBeNull();
  expect(screen.getByPlaceholderText("Type a name")).toBeTruthy();
});
