// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen, within } from "../../testUtils/renderWithProviders";
import { DEFAULT_DISPLAY_SETTINGS, type DisplaySettings } from "../../store/displaySettings";

vi.mock("../CitationFormatPreview", () => ({ CitationFormatPreview: () => null }));

vi.mock("../../store/citationTemplate", async (orig) => ({
  ...(await orig<object>()),
  selectForHandles: vi.fn(async () => new Map([["R1", new Map([["name", "Chronicling America"]])]])),
}));

import { CitationTemplateSettings } from "../CitationTemplateSettings";

Element.prototype.scrollIntoView ??= () => {};

type Citation = DisplaySettings["citation"];
let latest: Citation = DEFAULT_DISPLAY_SETTINGS.citation;

function Harness({ initial = DEFAULT_DISPLAY_SETTINGS.citation }: { initial?: Citation }) {
  const [citation, setCitation] = useState(initial);
  latest = citation;
  return <CitationTemplateSettings citation={citation} canEdit onChange={setCitation} />;
}

/** The Add button in the same row as the field `name` (there are two). */
function addBeside(name: string): HTMLElement {
  const row = screen.getByRole("textbox", { name }).closest(".mantine-Group-root") as HTMLElement;
  return within(row).getByRole("button", { name: "Add" });
}

describe("Preferences > Citations", () => {
  it("lists every format with its lines, Gramps' own and the built-in ones", () => {
    renderWithProviders(<Harness />);
    for (const heading of ["Gramps' own", "Websites", "General"]) expect(screen.getAllByText(heading).length).toBeGreaterThan(0);
    // Find a Grave's citation line, with the tree's part names.
    expect(screen.getByText(/Find a Grave Memorial ID `Page or number`/)).toBeInTheDocument();
    expect(screen.getByText("Default")).toBeInTheDocument();
  });

  it("renames an element and adds an attribute as one", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: "Name of page" }), { target: { value: "Memorial ID" } });
    expect(latest.elements.find((p) => p.key === "citation:page")?.name).toBe("Memorial ID");
    await user.click(screen.getByRole("textbox", { name: "Add an element" }));
    await user.click(await screen.findByRole("option", { name: "An attribute of the citation", hidden: true }));
    await user.type(screen.getByRole("textbox", { name: "Attribute" }), "Cemetery");
    await user.click(addBeside("Attribute"));
    expect(latest.elements[latest.elements.length - 1]).toEqual({ key: "citation:attr:Cemetery", name: "Cemetery" });
    const row = screen.getByRole("textbox", { name: "Name of attribute_list['Cemetery'].value" }).closest("tr")!;
    expect(within(row).getByText("Citation")).toBeInTheDocument();
  });

  it("sets how much a format must match", () => {
    renderWithProviders(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: /Fixed words needed/ }), { target: { value: "15%" } });
    expect(latest.minCoverage).toBe(15);
  });

  it("writes templates with part names, completes them with Tab, and stores paths", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("textbox", { name: /Start from/ }));
    // The Start from list's (the Default template menu has one too).
    const options = await screen.findAllByRole("option", { name: /^Gravestone/, hidden: true });
    await user.click(options[options.length - 1]);
    const citationLine = (await screen.findByRole("textbox", { name: /Citation line/ })) as HTMLTextAreaElement;
    expect(citationLine.value).toContain("`Page or number`");
    // Add a part by name, completed with Tab.
    await user.click(citationLine);
    await user.keyboard("{End} `Web a");
    await user.keyboard("{Tab}");
    expect(citationLine.value.endsWith("`Web address")).toBe(true);
    await user.keyboard("`");
    await user.click(screen.getByRole("button", { name: "OK" }));
    const saved = latest.templates[0];
    expect(saved.citation).toContain("`page`");
    expect(saved.citation.endsWith("`attribute_list['URL'].value`")).toBe(true);
    expect(saved.citation).not.toContain("Page or number");
  });
  it("sets a template for a kind of source, starting from the one it suits", async () => {
    const user = userEvent.setup();
    const mine = { id: "tpl-a", name: "My Papers", source: "`title`", citation: "`page`" };
    renderWithProviders(<Harness initial={{ ...DEFAULT_DISPLAY_SETTINGS.citation, templates: [mine] }} />);
    // An option of the Select `name`'s own list (others offer the same names).
    const pick = async (name: string, option: string) => {
      const input = screen.getByRole("textbox", { name });
      await user.click(input);
      const list = document.getElementById(input.getAttribute("aria-controls")!)!;
      await user.click(within(list).getByRole("option", { name: option, hidden: true }));
    };
    // Typed in any case, a Gramps media type takes its own spelling.
    await user.type(screen.getByRole("textbox", { name: "Add a media type" }), "newspaper");
    await user.click(addBeside("Add a media type"));
    expect(latest.byMediaType).toEqual([{ mediaType: "Newspaper", formatter: "builtin:Newspaper" }]);
    // Changed to the tree's own template.
    await pick("Template for Newspaper sources", "My Papers");
    expect(latest.byMediaType).toEqual([{ mediaType: "Newspaper", formatter: "tpl-a" }]);
    // Deleting that template takes the kind back to the default.
    const row = screen.getByText("My Papers", { selector: "p" }).closest("div[style]")!;
    await user.click(within(row as HTMLElement).getByRole("button", { name: "Delete" }));
    expect(latest.byMediaType).toEqual([]);
  });

  it("takes a media type of the tree's own, but not Unknown or one already listed", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const input = screen.getByRole("textbox", { name: "Add a media type" });
    const add = addBeside("Add a media type");
    await user.type(input, "Probate file");
    await user.click(add);
    // No starter suits it, so it starts with the tree's default.
    expect(latest.byMediaType).toEqual([{ mediaType: "Probate file", formatter: "legacy" }]);
    expect(screen.getByText("Probate file")).toBeInTheDocument();
    await user.type(input, "probate FILE");
    expect(screen.getByText("Already in the list")).toBeInTheDocument();
    expect(add).toBeDisabled();
    await user.clear(input);
    await user.type(input, "Unknown");
    expect(add).toBeDisabled();
  });

  it("lists the repositories that have a template, by name, to take out", async () => {
    const user = userEvent.setup();
    const byRepository = [{ repository: "R1", formatter: "legacy" }, { repository: "R2", formatter: "enhanced" }];
    renderWithProviders(<Harness initial={{ ...DEFAULT_DISPLAY_SETTINGS.citation, byRepository }} />);
    const row = (await screen.findByText("Chronicling America")).closest("tr")!;
    expect(screen.getByText("A deleted or private repository")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Remove" }));
    expect(latest.byRepository).toEqual([{ repository: "R2", formatter: "enhanced" }]);
  });

  it("says nothing about repositories when none has a template", () => {
    renderWithProviders(<Harness />);
    expect(screen.queryByText("Templates for repositories")).toBeNull();
  });
});
