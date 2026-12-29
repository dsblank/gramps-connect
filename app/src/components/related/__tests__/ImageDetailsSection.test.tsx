// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { MEDIA_VIEW } from "../../../store/views";

const rights = vi.hoisted(() => ({ edit: false }));
vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => rights.edit }));
const saveImageDate = vi.hoisted(() => vi.fn());
const undoImageDate = vi.hoisted(() => vi.fn());
vi.mock("../../../store/imageDate", () => ({ saveImageDate, undoImageDate }));
const fetchImageDetails = vi.hoisted(() => vi.fn());
vi.mock("../../../store/imageDetails", async (original) => ({ ...(await original<object>()), fetchImageDetails }));

import { makeDate } from "@gramps-connect/gramps-date";
import { readMoment, summarizeTags, type ImageDetails } from "../../../store/imageDetails";
import { ImageDetailsSection } from "../sections/ImageDetailsSection";

const EMPTY = summarizeTags({}, 2048);
const FULL: ImageDetails = { ...EMPTY, width: 40, height: 30, camera: "NIKON D90", people: ["Smith, Anna", "Karl"], all: [{ name: "EXIF Model", value: "NIKON D90" }] };

const onRefetch = vi.fn();
const show = (mime = "image/jpeg", more: object = {}) =>
  renderWithProviders(<ImageDetailsSection type="media" view={MEDIA_VIEW} detail={{ handle: "M1", mime, ...more } as unknown as ObjectDetail} onNavigate={vi.fn()} onRefetch={onRefetch} />);
const toggle = () => userEvent.click(screen.getByRole("button", { name: /Image details/ }));

beforeEach(() => {
  localStorage.clear();
  rights.edit = false;
  onRefetch.mockReset();
  saveImageDate.mockReset().mockResolvedValue({ saved: { id: 1 }, before: null });
  undoImageDate.mockReset().mockResolvedValue(undefined);
  fetchImageDetails.mockReset().mockResolvedValue(FULL);
});

it("downloads nothing until opened, then shows what the file says", async () => {
  show();
  expect(fetchImageDetails).not.toHaveBeenCalled();
  await toggle();
  expect(await screen.findByText("NIKON D90")).toBeInTheDocument();
  expect(screen.getByText("Smith, Anna; Karl")).toBeInTheDocument();
  expect(screen.getByText("40 × 30 pixels, 2 KB")).toBeInTheDocument();
  expect(screen.queryByText("EXIF Model:")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show everything in the file" }));
  expect(screen.getByText("EXIF Model:")).toBeInTheDocument();
});

it("says so when the file has nothing saved in it", async () => {
  fetchImageDetails.mockResolvedValue(EMPTY);
  show();
  await toggle();
  expect(await screen.findByText(/doesn't say when, where or how/)).toBeInTheDocument();
});

it("shows why the file couldn't be read", async () => {
  fetchImageDetails.mockRejectedValue(new Error("Not found"));
  show();
  await toggle();
  expect(await screen.findByText("Not found")).toBeInTheDocument();
});

it("isn't there for files that aren't photos", () => {
  for (const mime of ["application/pdf", "image/svg+xml"]) {
    const { unmount } = show(mime);
    expect(screen.queryByText("Image details")).toBeNull();
    unmount();
  }
});

const TAKEN = { ...FULL, taken: readMoment("2010:11:13 16:49:16") };
const useButton = () => screen.queryByRole("button", { name: "Use this date" });

it("saves the file's date to an image that has none, and can undo it", async () => {
  rights.edit = true;
  fetchImageDetails.mockResolvedValue(TAKEN);
  // As the API gives an image without a date.
  show("image/jpeg", { date: makeDate({ start: [0, 0, 0] }) });
  await toggle();
  await screen.findByText("Date taken:");
  expect(screen.getByText(/usually the day it was scanned/)).toBeInTheDocument();
  await userEvent.click(useButton()!);
  expect(saveImageDate).toHaveBeenCalledWith("M1", TAKEN.taken!.date);
  expect(onRefetch).toHaveBeenCalledTimes(1);
  await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(undoImageDate).toHaveBeenCalledWith({ id: 1 });
  expect(onRefetch).toHaveBeenCalledTimes(2);
});

it("says why the date wasn't saved", async () => {
  rights.edit = true;
  fetchImageDetails.mockResolvedValue(TAKEN);
  saveImageDate.mockRejectedValue(new Error("Someone else changed it"));
  show();
  await toggle();
  await screen.findByText("Date taken:");
  await userEvent.click(useButton()!);
  expect(await screen.findByText("Someone else changed it")).toBeInTheDocument();
  expect(onRefetch).not.toHaveBeenCalled();
});

it("offers no date when the image has one, the file has none, or nothing can be changed", async () => {
  const cases: [boolean, ImageDetails, object][] = [
    [true, TAKEN, { date: makeDate({ start: [0, 0, 1921] }) }],
    [true, FULL, {}],
    [false, TAKEN, {}],
  ];
  for (const [edit, found, more] of cases) {
    localStorage.clear();
    rights.edit = edit;
    fetchImageDetails.mockResolvedValue(found);
    const { unmount } = show("image/jpeg", more);
    await toggle();
    await screen.findByText("NIKON D90");
    expect(useButton()).toBeNull();
    unmount();
  }
});
