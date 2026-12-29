// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { CITATION_VIEW, PERSON_VIEW, type ViewConfig } from "../../../store/views";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => false }));
const simpleView = vi.hoisted(() => ({ on: false }));
vi.mock("../../../store/viewMode", async (original) => ({
  ...(await original<typeof import("../../../store/viewMode")>()),
  isSimpleView: () => simpleView.on,
}));

import { NotesSection } from "../sections/NotesSection";

const LINES = Array.from({ length: 25 }, (_, i) => `Line ${i + 1}.`);

function show(view: ViewConfig, string: string, extra: Record<string, unknown> = {}) {
  const onNavigate = vi.fn();
  const detail = {
    handle: "X1",
    note_list: ["N1"],
    extended: { notes: [{ handle: "N1", gramps_id: "N0188", type: "Transcript", format: 0, text: { string, tags: [] }, ...extra }] },
  } as unknown as ObjectDetail;
  const { container } = renderWithProviders(<NotesSection type={view.key} view={view} detail={detail} onNavigate={onNavigate} />);
  return { container, onNavigate };
}

beforeEach(() => {
  simpleView.on = false;
});

describe("NotesSection", () => {
  it("shows a citation's note under a link that is just its ID", async () => {
    const { container, onNavigate } = show(CITATION_VIEW, "82 Byron St\nElizabeth Holmes, Head", {
      text: { string: "82 Byron St\nElizabeth Holmes, Head", tags: [{ name: "bold", value: null, ranges: [[0, 11]] }] },
    });
    expect(container.textContent).toContain("82 Byron St\nElizabeth Holmes, Head");
    expect([...container.querySelectorAll("span")].find((s) => s.style.fontWeight === "700")?.textContent).toBe("82 Byron St");
    await userEvent.setup().click(screen.getByRole("button", { name: "[N0188]" }));
    expect(onNavigate.mock.calls[0].slice(0, 2)).toEqual(["note", "N1"]);
  });

  it.each([0, 1])("stops after 20 lines, with an ellipsis (format %i)", (format) => {
    const { container } = show(CITATION_VIEW, LINES.join("\n"), { format });
    expect(container.textContent).toContain("Line 20.…");
    expect(container.textContent).not.toContain("Line 21.");
  });

  it("has no ellipsis when only blank lines are left out", () => {
    const { container } = show(CITATION_VIEW, `${LINES.slice(0, 20).join("\n")}\n\n`);
    expect(container.textContent).toContain("Line 20.");
    expect(container.textContent).not.toContain("…");
  });

  it("names the link in Viewer mode, which shows no IDs", () => {
    simpleView.on = true;
    show(CITATION_VIEW, "Some text");
    expect(screen.getByRole("button", { name: "Note" })).toBeInTheDocument();
  });

  it("keeps an empty note, and other records' notes, to one line", () => {
    show(CITATION_VIEW, "");
    expect(screen.getByRole("button", { name: "[N0188] (note)" })).toBeInTheDocument();
    show(PERSON_VIEW, "A memory");
    expect(screen.getByRole("button", { name: "[N0188] A memory" })).toBeInTheDocument();
  });
});
