// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import { blank, type GrampsRecord, type Records } from "../../../store/board/records";
import { normalizeDisplaySettings } from "../../../store/displaySettings";

const stored = vi.hoisted(() => ({ records: {} as Record<string, Record<string, unknown>> }));
vi.mock("../../../store/board/records", async (orig) => ({
  ...(await orig<object>()),
  loadRecords: vi.fn(async (_cls: string, handles: string[]) => Object.fromEntries(handles.filter((h) => stored.records[h]).map((h) => [h, stored.records[h]]))),
}));
const server = vi.hoisted(() => vi.fn(async (_endpoint: string, _source: string, handles: string[]) => new Map(handles.map((h) => [h, [{ text: "from the server" }]]))));
vi.mock("../../../store/citationTemplate", async (orig) => ({ ...(await orig<object>()), renderTemplateFor: server }));
vi.mock("../../../store/citationFormat", async (orig) => ({ ...(await orig<object>()), fetchRepositoryName: vi.fn(async () => "County Archive") }));

import { CitationFormatDialog } from "../CitationFormatDialog";

const records: Records = {
  R1: blank<GrampsRecord>("Repository", { handle: "R1", name: "County Archive" }),
  S1: blank<GrampsRecord>("Source", { handle: "S1", title: "Parish register", reporef_list: [blank("RepoRef", { ref: "R1" })] }),
  C1: blank<GrampsRecord>("Citation", { handle: "C1", source_handle: "S1", page: "p. 14" }),
};

describe("CitationFormatDialog", () => {
  it("writes the tree's templates out here, and asks the server only for one that needs it", async () => {
    stored.records = records;
    const settings = normalizeDisplaySettings({
      citation: {
        formatter: "legacy",
        templates: [
          { id: "t1", name: "Plain", source: "`title`[; `repositories[0].name`]", citation: "`page`" },
          { id: "t2", name: "Counting", source: "`title`", citation: "`len(attribute_list)`" },
        ],
      },
    });
    renderWithProviders(
      <CitationFormatDialog settings={settings} isCitation source={{ handle: "S1", title: "Parish register", reporef_list: [{ ref: "R1" }] }}
        citationHandle="C1" citationFields={{ page: "p. 14" }} sourceAsks="" citationAsks="" onCancel={() => {}} onApply={async () => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Parish register; County Archive")).toBeTruthy());
    await waitFor(() => expect(screen.getAllByText("from the server").length).toBeGreaterThan(0));
    // Only "Counting" went to the server: its two lines.
    expect(server.mock.calls.map((c) => c[1])).toEqual(["`title`", "`len(attribute_list)`"]);
  });

  it("offers \"As pasted\" only for this one citation, with its pasted text", async () => {
    stored.records = records;
    const settings = normalizeDisplaySettings({ citation: { formatter: "legacy", templates: [] } });
    const onApply = vi.fn(async () => {});
    const user = (await import("@testing-library/user-event")).default.setup();
    renderWithProviders(
      <CitationFormatDialog settings={settings} isCitation source={{ handle: "S1", title: "Parish register" }}
        citationHandle="C1" citationFields={{ page: "p. 14" }} sourceAsks="" citationAsks="As pasted"
        pastedText="Parish register of St Mary, page 14, as the website wrote it." onCancel={() => {}} onApply={onApply} />,
    );
    // It asks for "As pasted", so the dialog opens on "Only this citation".
    const card = screen.getByRole("button", { name: /As pasted/ });
    expect(card).toHaveAttribute("aria-pressed", "true");
    expect(card).toHaveTextContent("as the website wrote it");
    await user.click(screen.getByRole("radio", { name: "All citations of this source" }));
    expect(screen.queryByRole("button", { name: /As pasted/ })).toBeNull();
  });
});
