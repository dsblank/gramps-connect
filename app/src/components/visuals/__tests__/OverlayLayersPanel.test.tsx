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

it("lists a boundary once, with the dates of the version for the map's year", async () => {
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
  expect(lines()).toEqual(["Ohio · from 1803 to 1810", "Ohio"]);
  rerender(panel(null));
  expect(lines()).toEqual(["Ohio · from 1810", "Ohio"]);
  rerender(panel(1700));
  expect(lines()).toEqual(["Ohio · from 1810 (hidden now)", "Ohio"]);
});

it("hides every version of a boundary together, and says what it was called", async () => {
  vi.mocked(apiFetch).mockImplementation(async () => new Response(JSON.stringify({
    type: "FeatureCollection",
    features: [region("Bartow, Georgia", { begin: "1832", end: "1861" }), region("Bartow, Georgia", { begin: "1861" })]
      .map((f, i) => ({ ...f, properties: { ...f.properties, nameThen: i ? "Bartow" : "Cass" } })),
  })));
  const toggled = vi.fn();
  render(
    <MantineProvider>
      <OverlayLayersPanel
        places={[{ handle: "p2", title: "Bartow", kmlMedia: ["m2"] } as unknown as MapPlace]}
        ohmYear={1850} onFlyTo={() => {}} hiddenKeys={new Set()} onToggleHidden={toggled}
        opacityOverrides={new Map()} onOverrideOpacity={() => {}}
      />
    </MantineProvider>,
  );
  expect((await screen.findByText(/called Cass/)).textContent).toBe("Bartow · called Cass · from 1832 to 1861");
  screen.getByRole("checkbox").click();
  expect(toggled.mock.calls.map((c) => c[0])).toEqual(["region:m2:0", "region:m2:1"]);
});

it("keeps shapes with one name that show at the same time as rows of their own", async () => {
  vi.mocked(apiFetch).mockImplementation(async () => new Response(JSON.stringify({
    type: "FeatureCollection", features: [region("Field", { begin: "1800", end: "1850" }), region("Field", { begin: "1820", end: "1860" })],
  })));
  render(
    <MantineProvider>
      <OverlayLayersPanel
        places={[{ handle: "p3", title: "Farm", kmlMedia: ["m3"] } as unknown as MapPlace]}
        ohmYear={1830} onFlyTo={() => {}} hiddenKeys={new Set()} onToggleHidden={() => {}}
        opacityOverrides={new Map()} onOverrideOpacity={() => {}}
      />
    </MantineProvider>,
  );
  expect(await screen.findAllByText("Field")).toHaveLength(2);
});

it("says what a state was called only when that was another name", async () => {
  vi.mocked(apiFetch).mockImplementation(async () => new Response(JSON.stringify({
    type: "FeatureCollection",
    features: [region("Iowa", { begin: "1838", end: "1846" }), region("Iowa", { begin: "1846" })]
      .map((f, i) => ({ ...f, properties: { ...f.properties, nameThen: i ? "Iowa" : "Iowa Territory" } })),
  })));
  const panel = (year: number) => (
    <MantineProvider>
      <OverlayLayersPanel
        places={[{ handle: "p4", title: "Midwest", kmlMedia: ["m4"] } as unknown as MapPlace]}
        ohmYear={year} onFlyTo={() => {}} hiddenKeys={new Set()} onToggleHidden={() => {}}
        opacityOverrides={new Map()} onOverrideOpacity={() => {}}
      />
    </MantineProvider>
  );
  const { rerender } = render(panel(1840));
  expect((await screen.findByText(/^Midwest ·/)).textContent).toBe("Midwest · called Iowa Territory · from 1838 to 1846");
  rerender(panel(1900));
  expect(screen.getByText(/^Midwest ·/).textContent).toBe("Midwest · from 1846");
});

it("offers a person's journey with no place open, off until asked for", () => {
  const onToggle = vi.fn();
  const panel = (journey?: { shown: boolean }) => (
    <MantineProvider>
      <OverlayLayersPanel
        places={[]} ohmYear={null} onFlyTo={() => {}} hiddenKeys={new Set()} onToggleHidden={() => {}}
        opacityOverrides={new Map()} onOverrideOpacity={() => {}}
        journey={journey && { ...journey, onToggle, opacity: 1, onOpacity: () => {}, onFlyTo: () => {} }}
      />
    </MantineProvider>
  );
  const { rerender } = render(panel());
  expect(screen.queryByText("Overlays")).toBeNull();
  rerender(panel({ shown: false }));
  const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Show on map: Journey" });
  expect(box.checked).toBe(false);
  box.click();
  expect(onToggle).toHaveBeenCalledOnce();
});
