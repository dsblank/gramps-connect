// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const entry = (id: string, extra: object) => ({ id, name: id, description: "d", version: "1.0.0", author: "a", category: "c", kind: "window", ...extra });
const catalog = [
  entry("islands", { screenshot: { small: "../screenshots/islands-1-small.webp", full: "../screenshots/islands-1.webp" } }),
  entry("plain", { iconUrl: "../icons/plain.svg" }),
];
vi.mock("../grampletStore", async (original) => ({ ...(await original<object>()), fetchCatalog: async () => catalog }));
vi.mock("../grampletMedia", async (original) => ({ ...(await original<object>()), fetchGramplets: async () => [], canAuthorGramplets: () => true }));

import { GrampletStorePanel } from "../GrampletStorePanel";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Store pictures", () => {
  it("shows the small picture on the card and loads the full one only on a click", async () => {
    const onClose = vi.fn();
    render(<MantineProvider env="test"><GrampletStorePanel onClose={onClose} /></MantineProvider>);
    const open = await screen.findByRole("button", { name: "islands: View full size" });
    const srcs = () => [...document.querySelectorAll("img")].map((i) => i.src.split("/gramplet-store/")[1]);
    expect(srcs()).toEqual(["screenshots/islands-1-small.webp", "icons/plain.svg"]);

    fireEvent.click(open);
    expect(srcs()).toContain("screenshots/islands-1.webp");

    // Escape closes the picture, not the Store under it.
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(srcs()).not.toContain("screenshots/islands-1.webp"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("drops a picture that can't be loaded", async () => {
    render(<MantineProvider env="test"><GrampletStorePanel onClose={() => {}} /></MantineProvider>);
    const open = await screen.findByRole("button", { name: "islands: View full size" });
    fireEvent.error(open.querySelector("img")!);
    expect(screen.queryByRole("button", { name: "islands: View full size" })).toBeNull();
    expect(screen.getByText("islands")).toBeTruthy();
  });
});
