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


const rights = vi.hoisted(() => ({ owner: false }));
vi.mock("../../../auth/auth", async (orig) => ({ ...(await orig<object>()), hasPermissions: () => rights.owner }));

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
    await waitFor(() => expect(screen.getByRole("button", { name: /^Plain/ })).toHaveTextContent("Parish register; County Archive"));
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

  it("lists the built-in formats, by group, and applies one by name", async () => {
    stored.records = records;
    const settings = normalizeDisplaySettings({ citation: { formatter: "legacy", templates: [] } });
    const onApply = vi.fn(async () => {});
    const user = (await import("@testing-library/user-event")).default.setup();
    renderWithProviders(
      <CitationFormatDialog settings={settings} isCitation source={{ handle: "S1", title: "Parish register" }}
        citationHandle="C1" citationFields={{ page: "p. 14" }} sourceAsks="" citationAsks="" onCancel={() => {}} onApply={onApply} />,
    );
    expect(screen.getByText("Websites")).toBeInTheDocument();
    expect(screen.getByText("General")).toBeInTheDocument();
    // Written out for this record, like any other format.
    const card = screen.getByRole("button", { name: /Find a Grave/ });
    await waitFor(() => expect(card).toHaveTextContent("Parish register"));
    await user.click(card);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith("source", "Find a Grave");
  });

  it("lists the tree's own copy of a built-in instead of it", async () => {
    stored.records = records;
    const has = normalizeDisplaySettings({
      citation: { formatter: "legacy", templates: [{ id: "t", name: "find a grave", source: "`title`", citation: "`page`" }] },
    });
    renderWithProviders(
      <CitationFormatDialog settings={has} isCitation source={{ handle: "S1", title: "Parish register" }}
        citationHandle="C1" citationFields={{ page: "p. 14" }} sourceAsks="" citationAsks="" onCancel={() => {}} onApply={async () => {}} />,
    );
    expect(screen.getAllByRole("button", { name: /find a grave/i })).toHaveLength(1);
    // Websites still lists FamilySearch, but not Find a Grave again.
    expect(screen.getAllByRole("button", { name: /FamilySearch/ })).toHaveLength(1);
  });
  it("names the template set for the source's kind as its default", async () => {
    stored.records = records;
    const settings = normalizeDisplaySettings({
      citation: { formatter: "legacy", templates: [], byMediaType: [{ mediaType: "Newspaper", formatter: "builtin:Newspaper" }] },
    });
    renderWithProviders(
      <CitationFormatDialog settings={settings} isCitation={false} source={{ handle: "S1", title: "Leeds Mercury", reporef_list: [{ ref: "R1", media_type: "Newspaper" }] }}
        citationFields={null} sourceAsks="" citationAsks="" onCancel={() => {}} onApply={async () => {}} />,
    );
    expect(screen.getByRole("button", { name: /The template for Newspaper sources \(Newspaper\)/ })).toBeInTheDocument();
  });

  describe("for every source from the repository", () => {
    const newspaper = { handle: "S1", title: "Leeds Mercury", reporef_list: [{ ref: "R1", media_type: "Newspaper" }] };
    const settings = normalizeDisplaySettings({
      citation: { formatter: "legacy", templates: [], byRepository: [{ repository: "R1", formatter: "builtin:Newspaper" }] },
    });
    const open = (over: object = {}) => {
      stored.records = records;
      const onApply = vi.fn(async () => {});
      renderWithProviders(
        <CitationFormatDialog settings={settings} isCitation source={newspaper} citationHandle="C1" citationFields={{ page: "p. 14" }}
          sourceAsks="" citationAsks="" onCancel={() => {}} onApply={onApply} {...over} />,
      );
      return onApply;
    };

    it("isn't offered to someone who can't change the tree's settings, who still sees where the template comes from", async () => {
      rights.owner = false;
      open();
      expect(await screen.findByRole("button", { name: /The template for sources from County Archive \(Newspaper\)/ })).toBeInTheDocument();
      expect(screen.queryByRole("radio", { name: /All citations from/ })).toBeNull();
    });

    it("shows the repository's template as chosen, and takes it away with the tree's", async () => {
      rights.owner = true;
      const user = (await import("@testing-library/user-event")).default.setup();
      const onApply = open();
      await user.click(await screen.findByRole("radio", { name: "All citations from County Archive" }));
      expect(screen.getByRole("button", { name: /^✓ Newspaper/ })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: /The tree's template \(Legacy\)/ }));
      await user.click(screen.getByRole("button", { name: "Apply" }));
      expect(onApply).toHaveBeenCalledWith("repository", "");
    });

    it("says when the source's own template will keep it as it is", async () => {
      rights.owner = true;
      const user = (await import("@testing-library/user-event")).default.setup();
      open({ sourceAsks: "Book" });
      await user.click(await screen.findByRole("radio", { name: "All citations from County Archive" }));
      expect(screen.getByText(/This source has its own, so it stays as it is/)).toBeInTheDocument();
    });
  });
});
