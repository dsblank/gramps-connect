// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../store/govImport", () => ({ treeAncestors: vi.fn() }));
vi.mock("../../store/kmlMedia", () => ({ fetchOverlaySource: vi.fn() }));
vi.mock("../../store/mapOverlays", async (original) => ({ ...await original<object>(), removeAddedOverlay: vi.fn() }));
vi.mock("../../store/landSurvey", async (original) => ({
  ...(await original<typeof import("../../store/landSurvey")>()),
  findTownships: vi.fn(), findParcel: vi.fn(), addParcels: vi.fn(),
}));

import { treeAncestors } from "../../store/govImport";
import { fetchOverlaySource } from "../../store/kmlMedia";
import { partLabel } from "../../store/landDescription";
import { addParcels, findParcel, findTownships, parcelsSource, type Parcel, type Township } from "../../store/landSurvey";
import { removeAddedOverlay } from "../../store/mapOverlays";
import { LandParcelDialog } from "../LandParcelDialog";

const square = { type: "Polygon" as const, coordinates: [[[-89, 40], [-88.98, 40], [-88.98, 40.015], [-89, 40.015], [-89, 40]]] };
const township = (id: string, meridian: string): Township => ({ id, meridian, shape: square, miles: null });
const DEED = "the NW¼ of Section 14, Township 5 North, Range 5 East of the 4th Principal Meridian";

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.mocked(treeAncestors).mockReset().mockResolvedValue([{ handle: "s", _class: "Place", name: { value: "Illinois" } }] as never);
  vi.mocked(fetchOverlaySource).mockReset().mockResolvedValue(undefined);
  vi.mocked(findTownships).mockReset().mockResolvedValue([township("IL3", "3rd Meridian"), township("IL4", "4th Meridian")]);
  vi.mocked(findParcel).mockReset().mockImplementation(async (tw, name, section, part) => {
    const noLot = "lot" in part ? part.lot : undefined;
    const what = noLot === undefined ? partLabel(part) : "";
    const found: Parcel = {
      id: `${tw.id}/${section}/${what}`, label: [what, section && `Section ${section}`, name, tw.meridian].filter(Boolean).join(", "),
      kind: section === null ? "township" : what ? "part" : "section", shape: square, within: square, approximate: !!what, irregular: false, acres: 160,
    };
    return { found, noLot };
  });
  vi.mocked(addParcels).mockReset().mockResolvedValue({ overlay: "o1", coords: { lat: "40", long: "-89" } });
  vi.mocked(removeAddedOverlay).mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

async function open(extra: Record<string, unknown> = {}, overlays: string[] = []) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(
    <MantineProvider>
      <Notifications />
      <LandParcelDialog place={{ handle: "p1", name: { value: "Miller Farm" }, ...extra }} overlays={overlays} onClose={onClose} onChanged={onChanged} />
    </MantineProvider>,
  );
  await waitFor(() => expect((screen.getByLabelText("State") as HTMLSelectElement).value).toBe("IL"));
  return { onClose, onChanged };
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

it("reads a deed, picks its meridian, adds the parcel, and takes it back", async () => {
  const { onClose, onChanged } = await open();
  expect(button("Add outline").disabled).toBe(true);
  type("Land description", DEED);
  await screen.findByText("NW¼, Section 14, T5N R5E, 4th Meridian");
  expect((screen.getByLabelText("Section") as HTMLInputElement).value).toBe("14");
  expect((screen.getByLabelText("Part") as HTMLInputElement).value).toBe("NW¼");
  expect(screen.getByText(/^Approximate: worked out/)).toBeTruthy();

  fireEvent.click(button("Add outline"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const [place, name, parcels, setCoords] = vi.mocked(addParcels).mock.calls[0];
  expect([place, name, setCoords]).toEqual(["p1", "NW¼, Section 14, T5N R5E, 4th Meridian", true]);
  expect(parcels[0].words).toBe(DEED);
  fireEvent.click(await screen.findByText("Undo"));
  await waitFor(() => expect(removeAddedOverlay).toHaveBeenCalledWith("p1", { overlay: "o1", coords: { lat: "40", long: "-89" } }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
});

it("asks which meridian when nothing says", async () => {
  await open();
  type("Land description", "NW¼ Sec 14 T5N R5E");
  await screen.findByText("Which meridian? T5N R5E is in 2 different parts of Illinois.");
  expect(button("Add outline").disabled).toBe(true);
  type("Meridian", "IL3");
  await screen.findByText("NW¼, Section 14, T5N R5E, 3rd Meridian");
});

it("puts several parcels in one overlay", async () => {
  await open({ lat: "40.01", long: "-88.99" });
  type("Land description", DEED);
  await screen.findByText("NW¼, Section 14, T5N R5E, 4th Meridian");
  fireEvent.click(screen.getByText(/Add another parcel/));
  await screen.findByText("Describe the next parcel, or add what's here.");
  expect(button("Add outline").disabled).toBe(false);
  type("Section", "15");
  await screen.findByText("Section 15, T5N R5E, 4th Meridian");
  // Something half typed isn't quietly left out.
  type("Part", "banana");
  await screen.findByText(/^That part wasn't understood/);
  expect(button("Add outline").disabled).toBe(true);
  type("Part", "");
  await screen.findByText("Section 15, T5N R5E, 4th Meridian");
  expect(screen.queryByText(/set this place's coordinates/)).toBeNull();
  fireEvent.click(button("Add 2 parcels"));
  await waitFor(() => expect(addParcels).toHaveBeenCalled());
  expect(vi.mocked(addParcels).mock.calls[0][1]).toBe("Miller Farm: 2 parcels");
  expect(vi.mocked(addParcels).mock.calls[0][3]).toBe(false);
});

it("says when a lot isn't there, and what's added instead", async () => {
  await open();
  type("Land description", "Lot 77, Section 14, T5N R5E, 3rd Principal Meridian");
  await screen.findByText("Lot 77 wasn't found. You can add the whole section instead.");
  expect(button("Add whole section").disabled).toBe(false);
});

it("won't add a parcel the place already has", async () => {
  vi.mocked(fetchOverlaySource).mockResolvedValue(parcelsSource([{ id: "IL4/14/NW¼" } as Parcel]));
  await open({}, ["m1"]);
  type("Land description", DEED);
  await screen.findByText("Already added");
  expect(button("Add outline").disabled).toBe(true);
});

it("offers to try again, and stays open when saving fails", async () => {
  vi.mocked(findTownships).mockRejectedValueOnce(new Error("Can't be reached"));
  const { onClose } = await open();
  type("Land description", DEED);
  await screen.findByText("Can't be reached");
  fireEvent.click(screen.getByText("Try again"));
  await screen.findByText("NW¼, Section 14, T5N R5E, 4th Meridian");
  vi.mocked(addParcels).mockRejectedValue(new Error("No permission"));
  fireEvent.click(button("Add outline"));
  await screen.findByText("No permission");
  expect(onClose).not.toHaveBeenCalled();
});
