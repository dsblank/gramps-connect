// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../../store/govImport", () => ({ treeAncestors: vi.fn() }));
vi.mock("../../store/jobsApi", () => ({ deleteMedia: vi.fn() }));
vi.mock("../../store/kmlMedia", () => ({ fetchOverlaySource: vi.fn() }));
vi.mock("../../store/mapOverlays", () => ({ createOverlay: vi.fn() }));
vi.mock("../../store/refListApi", () => ({ attachRefListEntry: vi.fn() }));
vi.mock("../../store/registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));

import { deleteMedia } from "../../store/jobsApi";
import { treeAncestors } from "../../store/govImport";
import { fetchOverlaySource } from "../../store/kmlMedia";
import { createOverlay } from "../../store/mapOverlays";
import { attachRefListEntry } from "../../store/refListApi";
import { CountyOutlineDialog } from "../CountyOutlineDialog";

const square = (n: number) => ({ type: "MultiPolygon", coordinates: [[[[0, 0], [n, 0], [n, n], [0, n], [0, 0]]]] });
const INDEX = { counties: [
  { id: "gas_bartow", name: "Bartow", state: "Georgia", begin: "1832-12-03", versions: 2, bbox: [0, 0, 2, 2], otherNames: ["Cass"] },
  { id: "mos_cass", name: "Cass", state: "Missouri", begin: "1835-03-03", versions: 2, bbox: [0, 0, 2, 2] },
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
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("index.json") ? INDEX : OUTLINE))));
  vi.mocked(treeAncestors).mockReset().mockResolvedValue([{ handle: "s", _class: "Place", name: { value: "Georgia" } }] as never);
  vi.mocked(fetchOverlaySource).mockReset().mockResolvedValue(undefined);
  vi.mocked(createOverlay).mockReset().mockResolvedValue("overlay1");
  vi.mocked(attachRefListEntry).mockReset().mockResolvedValue(undefined);
  vi.mocked(deleteMedia).mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

function open(overlays: string[] = []) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(
    <MantineProvider>
      <Notifications />
      <CountyOutlineDialog place={{ handle: "p1", name: { value: "Cass County" } }} overlays={overlays} onClose={onClose} onChanged={onChanged} />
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
  expect(vi.mocked(attachRefListEntry).mock.calls[0][2]).toBe("p1");
  fireEvent.click(await screen.findByText("Undo"));
  await waitFor(() => expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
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
  fireEvent.change(screen.getByLabelText("Find a county"), { target: { value: "cass mo" } });
  fireEvent.click(await screen.findByText("Cass, Missouri"));
  vi.mocked(attachRefListEntry).mockRejectedValue(new Error("No permission"));
  await screen.findByRole("img", { name: "Outline of Cass, Missouri" });
  fireEvent.click(addButton());
  await screen.findByText("No permission");
  expect(deleteMedia).toHaveBeenCalledWith("tok", "overlay1");
  expect(onClose).not.toHaveBeenCalled();
});
