// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../../store/govImport", () => ({ treeAncestors: vi.fn() }));
vi.mock("../../store/jobsApi", () => ({ deleteMedia: vi.fn() }));
vi.mock("../../store/kmlMedia", () => ({ fetchOverlaySource: vi.fn() }));
vi.mock("../../store/mapOverlays", async (original) => ({ ...await original<object>(), createOverlay: vi.fn() }));
vi.mock("../../store/objectsApi", () => ({ fetchPlainObject: vi.fn(), updateObject: vi.fn() }));
vi.mock("../../store/registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));

import { deleteMedia } from "../../store/jobsApi";
import { treeAncestors } from "../../store/govImport";
import { fetchOverlaySource } from "../../store/kmlMedia";
import { createOverlay } from "../../store/mapOverlays";
import { fetchPlainObject, updateObject } from "../../store/objectsApi";
import { UsOutlineDialog } from "../UsOutlineDialog";

const square = (n: number) => ({ type: "MultiPolygon", coordinates: [[[[0, 0], [n, 0], [n, n], [0, n], [0, 0]]]] });
const INDEX = { counties: [
  { id: "gas_bartow", name: "Bartow", state: "Georgia", begin: "1832-12-03", versions: 2, bbox: [0, 0, 2, 2], otherNames: ["Cass"] },
  { id: "mos_cass", name: "Cass", state: "Missouri", begin: "1835-03-03", versions: 2, bbox: [0, 0, 2, 2] },
] };
const STATES = { states: [
  { id: "ga", name: "Georgia", begin: "1783-09-03", versions: 1, bbox: [0, 0, 2, 2] },
  { id: "ia", name: "Iowa", begin: "1838-07-03", versions: 2, bbox: [0, 0, 2, 2], otherNames: ["Iowa Territory"] },
] };
const IOWA = { type: "FeatureCollection", features: [
  { type: "Feature", properties: { name: "Iowa", timespan: { begin: "1838-07-03", end: "1846-12-27" }, nameThen: "Iowa Territory", change: "Created Iowa Territory." }, geometry: square(2) },
  { type: "Feature", properties: { name: "Iowa", timespan: { begin: "1846-12-28" }, nameThen: "Iowa", change: "The state of Iowa was created." }, geometry: square(1) },
] };
const OUTLINE = { type: "FeatureCollection", features: [
  { type: "Feature", properties: { name: "Bartow, Georgia", timespan: { begin: "1832-12-03", end: "1861-12-05" }, nameThen: "Cass", stateThen: "Georgia", change: "CASS created from CHEROKEE." }, geometry: square(2) },
  { type: "Feature", properties: { name: "Bartow, Georgia", timespan: { begin: "1861-12-06" }, nameThen: "Bartow", stateThen: "Georgia", change: "CASS renamed BARTOW." }, geometry: square(1) },
] };

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
let place: Record<string, unknown>;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith("states.json") ? STATES : url.endsWith("index.json") ? INDEX : url.endsWith("/states/ia.geojson") ? IOWA : OUTLINE))));
  vi.mocked(treeAncestors).mockReset().mockResolvedValue([{ handle: "s", _class: "Place", name: { value: "Georgia" } }] as never);
  vi.mocked(fetchOverlaySource).mockReset().mockResolvedValue(undefined);
  vi.mocked(createOverlay).mockReset().mockResolvedValue("overlay1");
  place = { lat: "", long: "", media_list: [] };
  vi.mocked(fetchPlainObject).mockReset().mockImplementation(async () => ({ ...place }));
  vi.mocked(updateObject).mockReset().mockImplementation(async (_t, _v, _h, obj) => { place = obj; return []; });
  vi.mocked(deleteMedia).mockReset().mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); notifications.clean(); });

function open(overlays: string[] = []) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(
    <MantineProvider>
      <Notifications />
      <UsOutlineDialog place={{ handle: "p1", name: { value: "Cass County" } }} overlays={overlays} onClose={onClose} onChanged={onChanged} />
    </MantineProvider>,
  );
  return { onClose, onChanged };
}
const addButton = () => screen.getByRole("button", { name: "Add outline" }) as HTMLButtonElement;

it("suggests the county, steps through its versions, adds it, and takes it back", async () => {
  const { onClose, onChanged } = open();
  await screen.findByText("CASS renamed BARTOW.");
  expect(screen.getByRole("img", { name: "Outline of Bartow, Georgia" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });
  await screen.findByText("CASS created from CHEROKEE.");
  expect(screen.getByText(/· called Cass$/)).toBeTruthy();

  fireEvent.click(addButton());
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(vi.mocked(updateObject).mock.calls[0][2]).toBe("p1");
  expect(place).toMatchObject({ lat: "0.5", long: "0.5", media_list: [{ ref: "overlay1" }] });
  await screen.findByText(/Coordinates were filled in from the overlay\./);
  fireEvent.click(await screen.findByText("Undo"));
  await waitFor(() => expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
  expect(place).toMatchObject({ lat: "", long: "", media_list: [] });
});

it("leaves coordinates changed since adding when it's taken back", async () => {
  const { onChanged } = open();
  await screen.findByText("CASS renamed BARTOW.");
  fireEvent.click(addButton());
  const undo = await screen.findByText("Undo");
  place = { ...place, lat: "34.2" };
  fireEvent.click(undo);
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
  expect(place.lat).toBe("34.2");
  expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
});

it("finds a state, shows the territory it was, and adds it", async () => {
  open();
  await screen.findByText("CASS renamed BARTOW.");
  fireEvent.change(screen.getByLabelText("Find a county or state"), { target: { value: "iowa terr" } });
  fireEvent.click(await screen.findByText("Iowa"));
  await screen.findByText("The state of Iowa was created.");
  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });
  await screen.findByText("Created Iowa Territory.");
  expect(screen.getByText(/· called Iowa Territory$/)).toBeTruthy();
  fireEvent.click(addButton());
  await waitFor(() => expect(createOverlay).toHaveBeenCalled());
  expect(vi.mocked(createOverlay).mock.calls[0].slice(3)).toEqual(["Iowa", "https://dsblank.github.io/historical-county-outlines/states/ia.geojson"]);
});

it("won't add an outline the place already has", async () => {
  vi.mocked(fetchOverlaySource).mockResolvedValue("https://dsblank.github.io/historical-county-outlines/counties/gas_bartow.geojson");
  open(["m1"]);
  await screen.findByText("Already added");
  expect(addButton().disabled).toBe(true);
});

it("finds another county by typing, and stays open when adding fails", async () => {
  const { onClose } = open();
  await screen.findByText("CASS renamed BARTOW.");
  fireEvent.change(screen.getByLabelText("Find a county or state"), { target: { value: "cass mo" } });
  fireEvent.click(await screen.findByText("Cass, Missouri"));
  vi.mocked(updateObject).mockRejectedValue(new Error("No permission"));
  await screen.findByRole("img", { name: "Outline of Cass, Missouri" });
  fireEvent.click(addButton());
  await screen.findByText("No permission");
  expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
  expect(onClose).not.toHaveBeenCalled();
});
