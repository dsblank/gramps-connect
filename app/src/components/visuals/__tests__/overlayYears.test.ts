import { expect, it, vi } from "vitest";

vi.mock("../../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../../../store/apiFetch", () => ({ apiFetch: vi.fn() }));
vi.mock("../../../store/kmlMedia", () => ({ fetchAllKmlFeatures: vi.fn(), fetchAllKmlImageOverlays: vi.fn() }));

import { fetchAllKmlFeatures, fetchAllKmlImageOverlays } from "../../../store/kmlMedia";
import type { MapPlace } from "../../../store/visualData";
import { overlayYearBounds, widenYears } from "../overlayYears";

const shape = (timespan?: object) => ({ type: "Feature", properties: { timespan }, geometry: null });
const place = (kmlMedia: string[], nameDate?: object) => ({ handle: "p", kmlMedia, nameDate }) as unknown as MapPlace;
const range = { _class: "Date", modifier: 4, dateval: [0, 0, 1780, false, 0, 0, 1790, false], calendar: 0, quality: 0 };

function files(shapes: unknown[], images: unknown[] = []) {
  vi.mocked(fetchAllKmlFeatures).mockResolvedValue(shapes as never);
  vi.mocked(fetchAllKmlImageOverlays).mockResolvedValue(images as never);
}

it("covers every version's dates, open ends and undated shapes aside", async () => {
  files([shape({ begin: "1832-12-03", end: "1861-12-06" }), shape({ begin: "1952-12-31" }), shape()]);
  expect(await overlayYearBounds([place(["m"])])).toEqual([1832, 1952]);
});

it("has no years when nothing is dated, or nothing is attached", async () => {
  files([shape()]);
  expect(await overlayYearBounds([place(["m"])])).toBeNull();
  expect(await overlayYearBounds([place([], range)])).toBeNull();
});

it("uses the place's date for an image, and only for an image", async () => {
  files([], [{}]);
  expect(await overlayYearBounds([place(["m"], range)])).toEqual([1780, 1790]);
  files([shape()]);
  expect(await overlayYearBounds([place(["m"], range)])).toBeNull();
});

it("widens a range without narrowing it", () => {
  expect(widenYears([1860, 1950], [1832, 1900])).toEqual([1832, 1950]);
  expect(widenYears([1860, 1950], null)).toEqual([1860, 1950]);
  expect(widenYears(null, null)).toBeNull();
});
