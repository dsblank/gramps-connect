// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen, within } from "../../testUtils/renderWithProviders";
import { DEFAULT_DISPLAY_SETTINGS, type DisplaySettings } from "../../store/displaySettings";

vi.mock("../CitationFormatPreview", () => ({ CitationFormatPreview: () => null }));

import { CitationTemplateSettings } from "../CitationTemplateSettings";

type Citation = DisplaySettings["citation"];
let latest: Citation = DEFAULT_DISPLAY_SETTINGS.citation;

function Harness({ initial = DEFAULT_DISPLAY_SETTINGS.citation }: { initial?: Citation }) {
  const [citation, setCitation] = useState(initial);
  latest = citation;
  return <CitationTemplateSettings citation={citation} canEdit onChange={setCitation} />;
}

describe("Preferences > Citations", () => {
  it("lists every format with its lines, Gramps' own and the built-in ones", () => {
    renderWithProviders(<Harness />);
    for (const heading of ["Gramps' own", "Websites", "General"]) expect(screen.getAllByText(heading).length).toBeGreaterThan(0);
    // Find a Grave's citation line, as written.
    expect(screen.getByText(/Find a Grave Memorial ID `page`/)).toBeInTheDocument();
    expect(screen.getByText("In use")).toBeInTheDocument();
  });

  it("renames a part and adds an attribute as a part", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: "Name of page" }), { target: { value: "Memorial ID" } });
    expect(latest.parts.find((p) => p.key === "citation:page")?.name).toBe("Memorial ID");
    await user.click(screen.getByRole("textbox", { name: "Add a part" }));
    await user.click(await screen.findByRole("option", { name: "An attribute of the citation", hidden: true }));
    await user.type(screen.getByRole("textbox", { name: "Attribute" }), "Cemetery");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(latest.parts[latest.parts.length - 1]).toEqual({ key: "citation:attr:Cemetery", name: "Cemetery" });
    const row = screen.getByRole("textbox", { name: "Name of attribute_list['Cemetery'].value" }).closest("tr")!;
    expect(within(row).getByText("Citation")).toBeInTheDocument();
  });

  it("sets how much a format must match", () => {
    renderWithProviders(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: /Fixed words needed/ }), { target: { value: "15%" } });
    expect(latest.minCoverage).toBe(15);
  });
});
