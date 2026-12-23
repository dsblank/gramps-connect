import { expect, it, vi } from "vitest";

vi.mock("../kmlMedia", () => ({ fetchShapesInYear: vi.fn(), fetchAllKmlImageOverlays: vi.fn() }));

import { fetchAllKmlImageOverlays, fetchShapesInYear } from "../kmlMedia";
import { overlaysMiddle } from "../placeOverlays";

it("finds the middle of a place's shapes and images, for one without coordinates", async () => {
  vi.mocked(fetchShapesInYear).mockResolvedValue([{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [-86, 39] } }]);
  vi.mocked(fetchAllKmlImageOverlays).mockResolvedValue([{ corners: [[-88, 41], [-87, 41], [-87, 40], [-88, 40]] }] as never);
  expect(await overlaysMiddle(["o1"])).toEqual([40, -87]);
});

it("finds none without overlays, or with empty ones", async () => {
  vi.mocked(fetchShapesInYear).mockResolvedValue([]);
  vi.mocked(fetchAllKmlImageOverlays).mockResolvedValue([]);
  expect(await overlaysMiddle(["o1"])).toBeNull();
  expect(await overlaysMiddle([])).toBeNull();
});
