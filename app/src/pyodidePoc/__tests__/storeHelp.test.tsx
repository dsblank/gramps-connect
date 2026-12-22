// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n/i18n";
import { setNewsCheckEnabled } from "../../store/newsCheck";
import { GrampletInfoDialog } from "../GrampletInfoDialog";

vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}) }));

const listing = [{ id: "islands", name: "Islands", description: "d", version: "1.0.0", author: "a", category: "c", readmeUrl: "readme/islands.json",
  translations: { en: { name: "Islands", description: "d" }, fr: { name: "Îlots", description: "x" } } }];
const help = { readme: "How to use it", readmeTranslations: { fr: "Mode d'emploi" } };
const installed = { id: "g", label: "Islands", code: "", sourceId: "islands", sourceVersion: "1.0.0", readme: "How to use it\n" };
let asked: string[];

function show(gramplet: typeof installed) {
  render(<MantineProvider><GrampletInfoDialog gramplet={gramplet} opened onClose={() => {}} /></MantineProvider>);
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  asked = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).includes("listings/")) asked.push(String(url).split("listings/")[1]);
    if (String(url).endsWith("gramplets-en.json")) return new Response(JSON.stringify(listing));
    if (String(url).endsWith("readme/islands.json")) return new Response(JSON.stringify(help));
    return new Response("{}");
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("an installed Store Gramplet's help", () => {
  it("contacts nothing when the news check is off", async () => {
    await setLanguage("fr");
    setNewsCheckEnabled(false);
    show(installed);
    expect(await screen.findByText("How to use it")).toBeTruthy();
    expect(asked).toEqual([]);
  });

  it("shows a translation the Store has added since it was installed", async () => {
    await setLanguage("fr");
    show(installed);
    expect(await screen.findByText("Mode d'emploi")).toBeTruthy();
    expect(await screen.findByText("Îlots")).toBeTruthy();
  });

  it("keeps help someone edited", async () => {
    await setLanguage("fr");
    show({ ...installed, readme: "Our own notes" });
    await waitFor(() => expect(asked).toContain("readme/islands.json"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText("Our own notes")).toBeTruthy();
    expect(screen.queryByText("Mode d'emploi")).toBeNull();
  });
});
