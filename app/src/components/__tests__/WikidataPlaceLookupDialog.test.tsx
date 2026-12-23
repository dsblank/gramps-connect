// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../../store/api", async (original) => ({ ...await original<object>(), fetchPage: vi.fn(async () => ({ page: { items: [] } })) }));
vi.mock("../../store/objectsApi", async (original) => ({
  ...await original<object>(), createObjects: vi.fn().mockResolvedValue([]), fetchPlainObject: vi.fn(), updateObject: vi.fn(),
}));
vi.mock("../../store/mapOverlays", async (original) => ({
  ...await original<object>(), findOverlayTagHandle: vi.fn().mockResolvedValue("tag"), createOverlay: vi.fn(),
}));
vi.mock("../../store/kmlMedia", async (original) => ({ ...await original<object>(), fetchOverlaySource: vi.fn() }));
vi.mock("../../store/registry", () => ({ getViewStore: () => ({ requeryDebounced: vi.fn() }) }));
vi.mock("../GrampsTypeInput", () => ({ GrampsTypeInput: () => null }));
vi.mock("../../store/wikidataApi", async (original) => ({
  ...await original<object>(),
  searchWikidata: vi.fn(async () => ({ results: [{ qid: "Q1", label: "Marion County", description: "county in Indiana", matchedAlias: null }], nextOffset: null })),
  fetchDisambiguationCandidates: vi.fn(async () => null),
  fetchWikidataChain: vi.fn(),
}));

import { fetchPage } from "../../store/api";
import { fetchOverlaySource } from "../../store/kmlMedia";
import { createOverlay } from "../../store/mapOverlays";
import { createObjects, fetchPlainObject } from "../../store/objectsApi";
import { fetchWikidataChain } from "../../store/wikidataApi";
import { WikidataPlaceLookupButton } from "../WikidataPlaceLookupDialog";

const node = (qid: string, label: string, geoshapeTitle: string | null) => ({
  qid, label, labelLang: "en", altLabels: [], aliases: [], lat: 39.78, long: -86.14, instanceOf: [], placeType: null, geoshapeTitle,
});
beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchWikidataChain).mockResolvedValue([node("Q1", "Marion County", "Data:M.map"), node("Q2", "Indiana", "Data:I.map")]);
  vi.mocked(fetchPlainObject).mockResolvedValue({ mime: "application/geo+json", tag_list: ["tag"], desc: "Old survey" });
  vi.mocked(fetchOverlaySource).mockResolvedValue(undefined);
});
afterEach(cleanup);

async function lookUp(data: Record<string, unknown>) {
  const onChange = vi.fn();
  render(<MantineProvider><WikidataPlaceLookupButton stackId="s" data={{ name: { value: "Marion County" }, ...data }} onChange={onChange} /></MantineProvider>);
  fireEvent.click(screen.getByText("Look up on Wikidata…"));
  fireEvent.click(await screen.findByText("county in Indiana"));
  await screen.findByText("Apply");
  return async () => {
    fireEvent.click(screen.getByText("Apply"));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    return onChange.mock.calls[0][0];
  };
}
const box = (label: string | RegExp) => screen.queryByLabelText(label) as HTMLInputElement | null;

it("leaves the outlines to be uploaded with the places they're for", async () => {
  const apply = await lookUp({});
  expect(box("Add its outline to the map")!.checked).toBe(true);
  expect(box(/^Replace the coordinates/)).toBeNull();
  const patch = await apply();
  expect(patch._pendingOutline).toMatchObject({ qid: "Q1", shape: "Data:M.map" });
  expect(patch).toMatchObject({ lat: "39.78", long: "-86.14" });
  expect(vi.mocked(createObjects).mock.calls[0][1]).toMatchObject([{ name: { value: "Indiana" }, _pendingOutline: { qid: "Q2" } }]);
  expect(createOverlay).not.toHaveBeenCalled();
});

it("says which overlay the place has, and adds or replaces nothing unasked", async () => {
  const apply = await lookUp({ media_list: [{ ref: "m1" }], lat: "39.7", long: "-86.2" });
  expect(screen.getByText("Already on this place: Old survey")).toBeTruthy();
  expect(box("Add its outline to the map")!.checked).toBe(false);
  expect(box("Replace the coordinates 39.7, -86.2 with 39.78, -86.14")!.checked).toBe(false);
  const patch = await apply();
  expect(patch._pendingOutline).toBeUndefined();
  expect(patch).toMatchObject({ lat: "39.7", long: "-86.2" });
});

it("does both when asked", async () => {
  const apply = await lookUp({ media_list: [{ ref: "m1" }], lat: "39.7", long: "-86.2" });
  fireEvent.click(box("Add its outline to the map")!);
  fireEvent.click(box(/^Replace the coordinates/)!);
  const patch = await apply();
  expect(patch._pendingOutline).toMatchObject({ qid: "Q1" });
  expect(patch).toMatchObject({ lat: "39.78", long: "-86.14" });
});

it("doesn't offer the outline the place already has", async () => {
  vi.mocked(fetchOverlaySource).mockResolvedValue("https://www.wikidata.org/wiki/Q1");
  await lookUp({ media_list: [{ ref: "m1" }] });
  expect(screen.getByText("Already on this place: Old survey")).toBeTruthy();
  expect(box("Add its outline to the map")).toBeNull();
});

it("never takes the place itself for one it's in", async () => {
  vi.mocked(fetchPage).mockResolvedValue({ page: { items: [{ handle: "p1", title: "Marion County" }] } } as never);
  await lookUp({ handle: "p1" });
  expect(screen.getByText("New")).toBeTruthy();
  expect(screen.queryByText("Existing")).toBeNull();
});
