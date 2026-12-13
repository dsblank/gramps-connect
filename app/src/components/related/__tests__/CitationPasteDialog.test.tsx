// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import { DraftStackContext } from "../../../store/draftStackContext";
import type { UseDraftStack } from "../../../store/draftStack";

const findSourcesByTitle = vi.hoisted(() => vi.fn());
const findRepositoryByName = vi.hoisted(() => vi.fn());
vi.mock("../../../store/citationPasteSave", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../store/citationPasteSave")>()),
  findSourcesByTitle,
  findRepositoryByName,
}));
const findEarlierLayout = vi.hoisted(() => vi.fn());
vi.mock("../../../store/citationLayout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../store/citationLayout")>()),
  findEarlierLayout,
}));

const display = vi.hoisted(() => ({ parts: null as { key: string; name: string }[] | null }));
vi.mock("../../../store/displaySettings", async (orig) => {
  const real = await orig<typeof import("../../../store/displaySettings")>();
  // The same object while the parts don't change, as the real store gives.
  let cached: { parts: unknown; settings: typeof real.DEFAULT_DISPLAY_SETTINGS } | null = null;
  const settings = () => {
    if (!display.parts) return real.DEFAULT_DISPLAY_SETTINGS;
    if (cached?.parts !== display.parts) {
      cached = { parts: display.parts, settings: { ...real.DEFAULT_DISPLAY_SETTINGS, citation: { ...real.DEFAULT_DISPLAY_SETTINGS.citation, elements: display.parts } } };
    }
    return cached.settings;
  };
  return { ...real, useDisplaySettings: settings, getDisplaySettings: settings };
});

import { CitationPasteDialog } from "../CitationPasteDialog";

// jsdom has none; Mantine's Select dropdown calls it.
Element.prototype.scrollIntoView ??= () => {};

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

function fakeDraftStack() {
  let n = 0;
  return {
    openDraft: vi.fn(() => `D${++n}`),
    hideDraft: vi.fn(),
    setExtraObjects: vi.fn(),
  } as unknown as UseDraftStack & Record<"openDraft" | "hideDraft" | "setExtraObjects", ReturnType<typeof vi.fn>>;
}

function renderDialog(stack = fakeDraftStack(), text = FIND_A_GRAVE) {
  const onClose = vi.fn();
  renderWithProviders(
    <DraftStackContext.Provider value={stack}>
      <CitationPasteDialog opened onClose={onClose} />
    </DraftStackContext.Provider>,
  );
  const box = screen.getByRole("textbox", { name: "Pasted citation" });
  fireEvent.change(box, { target: { value: text, selectionEnd: text.length } });
  return { stack, onClose };
}

/** Waits for the reading of the text, then marks it with "Split into elements". */
async function format() {
  const button = screen.getByRole("button", { name: "Split into elements" });
  await vi.waitFor(() => expect(button).toBeEnabled());
  await userEvent.setup().click(button);
}

beforeEach(() => {
  findSourcesByTitle.mockReset();
  findRepositoryByName.mockReset().mockResolvedValue(null);
  findEarlierLayout.mockReset().mockResolvedValue(null);
});

// Issue #125: a second citation copied from the same archive's website.
const DRENTS =
  "Drents Archief, Assen, access number 1100.18, inventory number 1864, Birth Register Odoorn 1864, act 77, birth certificate of Jan Veenker";
const span = (value: string, part: string) => ({ start: DRENTS.indexOf(value), end: DRENTS.indexOf(value) + value.length, part });
const DRENTS_MARKS = [
  span("Drents Archief, Assen", "repo:name"),
  span("access number 1100.18, inventory number 1864", "repo:call"),
  span("Birth Register Odoorn 1864", "source:title"),
  span("act 77", "citation:page"),
  span("birth certificate of Jan Veenker", "citation:attr:Item"),
];

describe("CitationPasteDialog, from earlier citations", () => {
  it("marks it like an earlier citation from the same archive, and uses that archive", async () => {
    findSourcesByTitle.mockResolvedValue([]);
    findEarlierLayout.mockResolvedValue({ name: "Drents Archief, Assen", marks: DRENTS_MARKS });
    findRepositoryByName.mockResolvedValue({ handle: "R7", grampsId: "R0007", name: "Drents Archief, Assen" });
    const { stack } = renderDialog(fakeDraftStack(), DRENTS);
    await vi.waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Citation template it looks like" })).toHaveValue("Like Drents Archief, Assen"),
    );
    await format();
    expect(document.querySelector('mark[data-tag="Title"]')).toHaveTextContent(/^Birth Register Odoorn 1864$/);
    expect(document.querySelector('mark[data-tag="Call number"]')).toHaveTextContent(/^access number 1100.18, inventory number 1864$/);
    expect(await screen.findByText(/already in your tree, R0007/)).toBeInTheDocument();

    const go = screen.getByRole("button", { name: "Continue" });
    await vi.waitFor(() => expect(go).toBeEnabled());
    await userEvent.setup().click(go);
    const source = stack.openDraft.mock.calls[1][2].data;
    expect(source.reporef_list).toEqual([expect.objectContaining({ ref: "R7", call_number: "access number 1100.18, inventory number 1864" })]);
    // No second "Drents Archief, Assen" is made.
    expect(stack.setExtraObjects).not.toHaveBeenCalled();
  });

  it("can still be read with a citation format instead", async () => {
    findSourcesByTitle.mockResolvedValue([]);
    findEarlierLayout.mockResolvedValue({ name: "Drents Archief, Assen", marks: DRENTS_MARKS });
    renderDialog(fakeDraftStack(), DRENTS);
    const select = screen.getByRole("textbox", { name: "Citation template it looks like" });
    await vi.waitFor(() => expect(select).toHaveValue("Like Drents Archief, Assen"));
    const user = userEvent.setup();
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Plain text", hidden: true }));
    expect(select).toHaveValue("Plain text");
    await format();
    expect(document.querySelector("mark")).toBeNull();
  });
});

describe("CitationPasteDialog", () => {
  it("marks a pasted Find a Grave citation and opens a new citation with a new source", async () => {
    findSourcesByTitle.mockResolvedValue([]);
    const { stack, onClose } = renderDialog();
    // Nothing is marked until "Split into elements".
    await vi.waitFor(() => expect(screen.getByRole("textbox", { name: "Citation template it looks like" })).toHaveValue("Find a Grave 23%"));
    expect(document.querySelector("mark")).toBeNull();
    await format();
    expect(document.querySelector('mark[data-tag="Page or number"]')).toHaveTextContent(/^229749789$/);

    const user = userEvent.setup();
    const go = screen.getByRole("button", { name: "Continue" });
    await vi.waitFor(() => expect(go).toBeEnabled());
    expect(findSourcesByTitle).toHaveBeenCalledWith("Find a Grave", expect.anything());
    await user.click(go);

    const [type, openedFrom, options] = stack.openDraft.mock.calls[0];
    expect(type).toBe("citation");
    expect(openedFrom).toBeUndefined();
    expect(options.data.page).toBe("229749789");
    expect(stack.openDraft.mock.calls[1]).toEqual([
      "source", { handle: "D1", field: "source_handle" }, { data: expect.objectContaining({ title: "Find a Grave" }) },
    ]);
    expect(stack.hideDraft).toHaveBeenCalledWith("D2");
    expect(onClose).toHaveBeenCalled();
  });

  it("adds the citation to a source already in the tree", async () => {
    findSourcesByTitle.mockResolvedValue([{ handle: "S1", grampsId: "S0012", title: "Find a Grave" }]);
    const { stack } = renderDialog();
    await format();
    expect(await screen.findByText(/Already in your tree:/)).toHaveTextContent("S0012");
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue" }));
    expect(stack.openDraft).toHaveBeenCalledTimes(1);
    expect(stack.openDraft.mock.calls[0][2].data.source_handle).toBe("S1");
  });

  it("relabels a mark from the toolbar", async () => {
    findSourcesByTitle.mockResolvedValue([]);
    renderDialog();
    await format();
    const user = userEvent.setup();
    // The cursor put inside a mark picks it.
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Pasted citation" });
    const at = FIND_A_GRAVE.indexOf("Mosslady") + 2;
    box.setSelectionRange(at, at);
    fireEvent.select(box);
    await user.click(screen.getByRole("button", { name: "What the record is" }));
    expect(document.querySelector('mark[data-tag="Contributor"]')).toBeNull();
    // A part has one value: the old "What the record is" mark gave way.
    expect(document.querySelectorAll('mark[data-tag="What the record is"]')).toHaveLength(1);
    expect(document.querySelector('mark[data-tag="What the record is"]')).toHaveTextContent("Mosslady (contributor 48895586)");
  });

  it("marks selected text, and the marks move with edits", async () => {
    findSourcesByTitle.mockResolvedValue([]);
    renderDialog();
    const user = userEvent.setup();
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Pasted citation" });
    const start = FIND_A_GRAVE.indexOf("Samuel Etter");
    box.setSelectionRange(start, start + "Samuel Etter".length);
    fireEvent.select(box);
    await user.click(screen.getByRole("button", { name: "What the record is" }));
    expect(document.querySelector('mark[data-tag="What the record is"]')).toHaveTextContent(/^Samuel Etter$/);

    // Typing inside the mark grows it; typing before it moves it.
    const type = (value: string, caret: number) => fireEvent.change(box, { target: { value, selectionEnd: caret } });
    const grown = FIND_A_GRAVE.replace("Samuel Etter", "Samuel B. Etter");
    type(grown, grown.indexOf("B. ") + 3);
    expect(document.querySelector('mark[data-tag="What the record is"]')).toHaveTextContent(/^Samuel B\. Etter$/);
    const moved = grown.replace("memorial page for", "the memorial page for");
    type(moved, moved.indexOf("the ") + 4);
    expect(box.value).toBe(moved);
    expect(document.querySelector('mark[data-tag="What the record is"]')).toHaveTextContent(/^Samuel B\. Etter$/);
  });

  it("\"Plain text\" when no format fits, and to undo a format", async () => {
    findSourcesByTitle.mockResolvedValue([]);
    renderDialog();
    await format();
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "Citation template it looks like" }));
    await user.click(await screen.findByRole("option", { name: "Plain text", hidden: true }));
    await user.click(screen.getByRole("button", { name: "Split into elements" }));
    expect(document.querySelector("mark")).toBeNull();

    const box = screen.getByRole("textbox", { name: "Pasted citation" });
    fireEvent.change(box, { target: { value: "Letter from Aunt May, 1952, in the family box." } });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Split into elements" })).toBeEnabled());
    expect(screen.getByRole("textbox", { name: "Citation template it looks like" })).toHaveValue("Plain text");
  });

  it("always shows the \"Looks like\" line", async () => {
    renderWithProviders(
      <DraftStackContext.Provider value={fakeDraftStack()}>
        <CitationPasteDialog opened onClose={vi.fn()} />
      </DraftStackContext.Provider>,
    );
    expect(screen.getByRole("textbox", { name: "Citation template it looks like" })).toHaveValue("Plain text");
    expect(screen.getByRole("button", { name: "Split into elements" })).toBeDisabled();
  });

  it("opens a saved citation marked again, keeps its source, and saves", async () => {
    findSourcesByTitle.mockResolvedValue([
      { handle: "S2", grampsId: "S0002", title: "Find a Grave" },
      { handle: "S1", grampsId: "S0001", title: "Find a Grave" },
    ]);
    const { guessMarks } = await import("../../../store/citationMarks");
    const { SITE_TEMPLATES } = await import("../../../store/citationPaste");
    const marks = guessMarks(FIND_A_GRAVE, SITE_TEMPLATES)!.marks;
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    renderWithProviders(
      <DraftStackContext.Provider value={fakeDraftStack()}>
        <CitationPasteDialog opened onClose={onClose} initial={{ text: FIND_A_GRAVE, marks, sourceHandle: "S1" }} onSave={onSave} />
      </DraftStackContext.Provider>,
    );
    expect(document.querySelector('mark[data-tag="Page or number"]')).toHaveTextContent(/^229749789$/);
    expect(await screen.findByText(/Its source:/)).toHaveTextContent("S0001");
    await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
    const [text, parts, existing] = (onSave.mock.calls[0] as unknown) as [string, Map<string, string>, { handle: string }];
    expect(text).toBe(FIND_A_GRAVE);
    expect(parts.get("citation:page")).toBe("229749789");
    expect(existing.handle).toBe("S1");
    expect(onClose).toHaveBeenCalled();
  });

  it("names parts, and orders the toolbar, as the tree's Preferences say", async () => {
    display.parts = [
      { key: "citation:page", name: "Memorial ID" },
      { key: "source:title", name: "Title" },
    ];
    try {
      renderDialog();
      await format();
      expect(document.querySelector('mark[data-tag="Memorial ID"]')).toHaveTextContent(/^229749789$/);
      const toolbar = screen.getByRole("toolbar");
      expect([...toolbar.querySelectorAll("button")].map((b) => b.textContent).slice(0, 2)).toEqual(["Title", "Memorial ID"]);
    } finally {
      display.parts = null;
    }
  });

  it("offers a format that fits but isn't recognised on its own, without choosing it", async () => {
    renderWithProviders(
      <DraftStackContext.Provider value={fakeDraftStack()}>
        <CitationPasteDialog opened onClose={() => {}} />
      </DraftStackContext.Provider>,
    );
    const legacy = 'Hart, Thomas, "The Hart Family of Sangamon County", Springfield, 1931 p. 47';
    fireEvent.change(screen.getByRole("textbox", { name: "Pasted citation" }), { target: { value: legacy, selectionEnd: legacy.length } });
    const looks = screen.getByRole("textbox", { name: "Citation template it looks like" });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Split into elements" })).toBeEnabled());
    expect(looks).toHaveValue("Plain text");
    await userEvent.setup().click(looks);
    expect(await screen.findByText("Also fits")).toBeInTheDocument();
    // The tree's own format (Legacy) first there, though Enhanced scores a little higher.
    const options = screen.getAllByRole("option", { hidden: true }).map((o) => o.textContent);
    expect(options.findIndex((o) => o?.startsWith("Legacy "))).toBeLessThan(options.findIndex((o) => o?.startsWith("Enhanced ")));
    expect(options.find((o) => o?.startsWith("Legacy "))).toMatch(/^Legacy \d+%$/);
  });
});

