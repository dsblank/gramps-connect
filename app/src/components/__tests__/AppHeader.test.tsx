// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { AppHeader, fitsOneRow } from "../AppHeader";

const french = { rail: 68, name: 65, history: 58, menus: 590, right: 240 };

describe("fitsOneRow", () => {
  it("needs two rows for the French menus in a 1021 px window", () => {
    expect(fitsOneRow({ ...french, header: 1021 })).toBe(false);
    expect(fitsOneRow({ ...french, header: 1200 })).toBe(true);
  });

  it("cuts a long tree name short before using a second row", () => {
    expect(fitsOneRow({ ...french, name: 900, header: 1200 })).toBe(true);
  });
});

describe("AppHeader", () => {
  afterEach(() => vi.restoreAllMocks());

  const header = (treeName: string | null, twoRows: boolean, onFitsChange = vi.fn()) => (
    <MantineProvider>
      <AppHeader treeName={treeName} railWidth={68} twoRows={twoRows} onFitsChange={onFitsChange} menus={<input aria-label="menus" />} right={null} />
    </MantineProvider>
  );

  it("shows the tree's name, and the product's only without one", () => {
    const { rerender } = render(header("Royal Family", false));
    expect(screen.getByRole("heading")).toHaveTextContent(/^Royal Family$/);
    rerender(header(null, false));
    expect(screen.getByRole("heading")).toHaveTextContent("Gramps Connect");
  });

  it("keeps the menus mounted when the layout changes", () => {
    const { rerender } = render(header("Royal Family", false));
    const menus = screen.getByLabelText("menus");
    rerender(header("Royal Family", true));
    expect(screen.getByLabelText("menus")).toBe(menus);
  });

  it("reports when the contents don't fit", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(500);
    const onFitsChange = vi.fn();
    render(header("Royal Family", false, onFitsChange));
    expect(onFitsChange).toHaveBeenLastCalledWith(false);
  });
});
