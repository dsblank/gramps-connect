// @vitest-environment jsdom
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok"), getTreeId: () => null }));
vi.mock("../../store/objectsApi", () => ({ fetchPlainObject: vi.fn(), updateObject: vi.fn() }));
vi.mock("../../store/registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../../store/transactionsApi", () => ({ postTransaction: vi.fn(), TransactionConflictError: class extends Error {} }));
// WebGL isn't available here: a button stands in for clicking the map.
vi.mock("../LocationPickerMap", () => ({
  default: ({ onPick }: { onPick: (lat: number, lng: number) => void }) => <button onClick={() => onPick(39.8309, -77.2311)}>the map</button>,
}));
vi.mock("../RecordPicker", () => ({
  RecordPicker: ({ onPick }: { onPick: (item: object) => void }) => (
    <button onClick={() => onPick({ handle: "h1", gramps_id: "P1", title: "Old Mill" })}>the place</button>
  ),
}));

import { fetchPlainObject, updateObject } from "../../store/objectsApi";
import { postTransaction } from "../../store/transactionsApi";
import { CoordinateFields } from "../CoordinateFields";
import { SetPlaceLocationDialog } from "../SetPlaceLocationDialog";

const NEW = { lat: "39.830900", long: "-77.231100" };

function Editor() {
  const [value, setValue] = useState({ lat: "1", long: "2" });
  return <CoordinateFields {...value} picker={{ stackId: "s" }} onChange={(patch) => setValue((v) => ({ ...v, ...patch }))} />;
}
const lat = () => (screen.getByLabelText("Latitude") as HTMLInputElement).value;

beforeEach(() => {
  vi.mocked(fetchPlainObject).mockReset().mockResolvedValue({ handle: "h1", lat: "5", long: "6", code: "kept" });
  vi.mocked(updateObject).mockReset().mockResolvedValue([{ handle: "h1" }] as never);
  vi.mocked(postTransaction).mockReset();
});

it("fills in the editor's boxes only on Use this location", async () => {
  const user = userEvent.setup();
  renderWithProviders(<Editor />);
  await user.click(screen.getByText("Pick on map…"));
  await user.click(await screen.findByText("the map"));
  await user.click(screen.getByText("Cancel"));
  expect(lat()).toBe("1");
  await waitFor(() => expect(screen.queryByText("the map")).toBeNull());

  await user.click(screen.getByText("Pick on map…"));
  expect((await screen.findByText("Use this location")).closest("button")!.disabled).toBe(true);
  await user.click(await screen.findByText("the map"));
  await user.click(screen.getByText("Use this location"));
  expect(lat()).toBe(NEW.lat);
});

it("shows the old location, changes only that, and can undo it", async () => {
  const user = userEvent.setup();
  const onSaved = vi.fn();
  renderWithProviders(<SetPlaceLocationDialog location={NEW} onClose={() => {}} onSaved={onSaved} />);
  await user.click(screen.getByText("the place"));
  await screen.findByText("Location now: 5, 6");
  expect(updateObject).not.toHaveBeenCalled();
  await user.click(screen.getByText("Set location"));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith("h1"));
  expect(vi.mocked(updateObject).mock.calls[0][3]).toEqual({ handle: "h1", code: "kept", ...NEW });
  await user.click(await screen.findByText("Undo"));
  await waitFor(() => expect(postTransaction).toHaveBeenCalledWith([{ handle: "h1" }], expect.objectContaining({ undo: true })));
});

it("says why a save failed and stays open", async () => {
  vi.mocked(updateObject).mockRejectedValue(new Error("no permission"));
  const user = userEvent.setup();
  renderWithProviders(<SetPlaceLocationDialog location={NEW} onClose={() => {}} onSaved={() => {}} />);
  await user.click(screen.getByText("the place"));
  await screen.findByText("Location now: 5, 6");
  await user.click(screen.getByText("Set location"));
  await screen.findByText("no permission");
  expect(screen.getByText("Set location")).toBeTruthy();
});
