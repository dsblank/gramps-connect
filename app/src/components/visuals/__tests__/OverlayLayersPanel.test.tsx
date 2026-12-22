// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

vi.mock("../../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../../../store/apiFetch", () => ({ apiFetch: vi.fn() }));
vi.mock("../../../store/objectsByHandle", () => ({ fetchObjectsByHandle: vi.fn().mockResolvedValue(new Map()) }));

import { apiFetch } from "../../../store/apiFetch";
import type { MapPlace } from "../../../store/visualData";
import { OverlayLayersPanel } from "../OverlayLayersPanel";

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const region = (name: string, timespan?: object) => ({
  type: "Feature", properties: { name, ...(timespan ? { timespan } : {}) },
  geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
});

it("gives each shape's own dates, and says which are hidden in the map's year", async () => {
  vi.mocked(apiFetch).mockImplementation(async () => new Response(JSON.stringify({
    type: "FeatureCollection",
    features: [
      region("Ross", { begin: "1803", end: "1810" }), region("Ross", { begin: "1810" }), region("Farm"),
    ],
  })));
  const panel = (year: number | null) => (
    <MantineProvider>
      <OverlayLayersPanel
        places={[{ handle: "p1", title: "Ohio", kmlMedia: ["m1"] } as unknown as MapPlace]}
        ohmYear={year} onFlyTo={() => {}} hiddenKeys={new Set()} onToggleHidden={() => {}}
        opacityOverrides={new Map()} onOverrideOpacity={() => {}}
      />
    </MantineProvider>
  );
  const lines = () => screen.getAllByText(/^Ohio/).map((el) => el.textContent);
  const { rerender } = render(panel(1805));
  await screen.findByText("Farm");
  expect(lines()).toEqual(["Ohio · from 1803 to 1810", "Ohio · from 1810 (hidden now)", "Ohio"]);
  rerender(panel(null));
  expect(lines()).toEqual(["Ohio · from 1803 to 1810 (hidden now)", "Ohio · from 1810", "Ohio"]);
});
