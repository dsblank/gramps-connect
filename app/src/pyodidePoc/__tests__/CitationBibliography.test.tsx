// @vitest-environment jsdom
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";
import { GrampletResultView } from "../GrampletResultView";
import { DEFAULT_DISPLAY_SETTINGS, type DisplaySettings } from "../../store/displaySettings";

// Records the fake server selects from: a select entry is a field name
// here (or "repositories[0].name"), read straight off the record.
const RECORDS: Record<string, Record<string, Record<string, unknown>>> = {
  citations: {
    C1: { page: "p. 1", confidence: 2, attribute_list: [], source_handle: "S1" },
    C2: { page: "p. 2", confidence: 4, attribute_list: [], source_handle: "S1" },
    C3: {
      page: "",
      confidence: 2,
      attribute_list: [{ type: { string: "Citation text", value: 0 }, value: "Manual cite, as written" }],
      source_handle: "S2",
    },
    C4: { page: "p. 9", confidence: 2, attribute_list: [], source_handle: "S3" },
    // For the sort: by repository, then source, then page.
    C5: { page: "p. 10", confidence: 2, attribute_list: [], source_handle: "S4" },
    C6: { page: "p. 1", confidence: 2, attribute_list: [], source_handle: "S5" },
    C7: { page: "p. 3", confidence: 2, attribute_list: [], source_handle: "S6" },
    C8: { page: "p. 2", confidence: 2, attribute_list: [], source_handle: "S4" },
  },
  sources: {
    S1: { title: "Parish Register", author: "", pubinfo: "", abbrev: "", attribute_list: [], reporef_list: [] },
    S2: { title: "Elsewhere", author: "", pubinfo: "", abbrev: "", attribute_list: [], reporef_list: [] },
    S3: {
      title: "Census",
      author: "",
      pubinfo: "",
      abbrev: "",
      attribute_list: [{ type: { string: "Citation template", value: 0 }, value: "mine" }],
      reporef_list: [],
    },
    S4: { title: "Zeta", author: "", pubinfo: "", abbrev: "", attribute_list: [], reporef_list: [], "repositories[0].name": "Archive B" },
    S5: { title: "Alpha", author: "", pubinfo: "", abbrev: "", attribute_list: [], reporef_list: [] },
    // A call number that would sort first plays no part.
    S6: {
      title: "Beta",
      author: "",
      pubinfo: "",
      abbrev: "",
      attribute_list: [],
      reporef_list: [{ call_number: "000" }],
      "repositories[0].name": "Archive A",
    },
  },
};

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../../store/apiFetch", () => ({ apiFetch }));
vi.mock("../../auth/auth", () => ({ getToken: async () => "token", hasPermissions: () => false }));
apiFetch.mockImplementation(async (url: string, init: { body: string }) => {
  const table = url.includes("/sources/") ? "sources" : "citations";
  const body = JSON.parse(init.body) as { select: string[]; where_expr: string };
  const handles = [...body.where_expr.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const items = handles
    .filter((h) => RECORDS[table][h])
    .map((h) =>
      Object.fromEntries(
        body.select.map((entry) => {
          if (entry === "handle") return ["handle", h];
          const [expr, alias] = entry.split(" as ");
          return [alias, RECORDS[table][h][expr] ?? null];
        }),
      ),
    );
  return new Response(JSON.stringify({ items }), { status: 200 });
});

const SETTINGS: DisplaySettings = {
  ...DEFAULT_DISPLAY_SETTINGS,
  citation: {
    ...DEFAULT_DISPLAY_SETTINGS.citation,
    formatter: "legacy",
    templates: [{ id: "tpl-mine", name: "Mine", source: "*`title`*", citation: "`page`" }],
  },
};
vi.mock("../../store/displaySettings", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store/displaySettings")>();
  return { ...real, useDisplaySettings: () => SETTINGS };
});

describe("bibliography block", () => {
  it("numbers sources, letters their citations, and writes each in its own format", async () => {
    renderWithProviders(
      <GrampletResultView
        status="done"
        response={{
          type: "blocks",
          runId: "b",
          blocks: [{ type: "bibliography", handles: ["C1", "C3", "C2", "C4", "gone"], title: "Sources" }],
        }}
      />,
    );
    // Legacy, the tree's format: the source once, its two citations under it.
    expect(await screen.findByText('"Parish Register"')).toBeTruthy();
    expect(screen.getByText("p. 1")).toBeTruthy();
    expect(screen.getByText("p. 2 [Very High]")).toBeTruthy();
    // Manual text is an entry of its own, as written.
    expect(screen.getByText("Manual cite, as written")).toBeTruthy();
    // S3 names the tree's "Mine" template (any capitals): italic title.
    const census = screen.getByText("Census");
    expect(census.style.fontStyle).toBe("italic");
    expect(screen.getByText("p. 9")).toBeTruthy();
    // Numbered in first-seen order; the unknown handle is skipped.
    expect(screen.getByText("1.")).toBeTruthy();
    expect(screen.getByText("2.")).toBeTruthy();
    expect(screen.getByText("3.")).toBeTruthy();
    expect(screen.queryByText("4.")).toBeNull();
    expect(screen.getByText("Sources")).toBeTruthy();
  });

  it("says so when nothing is left to list", async () => {
    renderWithProviders(
      <GrampletResultView status="done" response={{ type: "blocks", runId: "e", blocks: [{ type: "bibliography", handles: ["gone"], title: null }] }} />,
    );
    expect(await screen.findByText("No citations to list.")).toBeTruthy();
  });
});

describe("bibliography order", () => {
  it("sorts by repository, then source, then page, whatever order it's given", async () => {
    renderWithProviders(
      <GrampletResultView
        status="done"
        response={{ type: "blocks", runId: "s", blocks: [{ type: "bibliography", handles: ["C5", "C6", "C7", "C8"], title: null }] }}
      />,
    );
    await screen.findByRole("button", { name: /^1\./ });
    const marks = screen.getAllByRole("button", { name: /^(\d+|[a-z])\. / }).map((b) => b.getAttribute("aria-label"));
    expect(marks.map((m) => m!.split(" ").slice(0, 2).join(" "))).toEqual([
      '1. "Beta"',
      "a. p.",
      '2. "Zeta"',
      "a. p.",
      "b. p.",
      '3. "Alpha"',
      "a. p.",
    ]);
    // Zeta's citations: page 2 before page 10.
    expect(marks[3]).toBe("a. p. 2");
    expect(marks[4]).toBe("b. p. 10");
  });
});

describe("bibliography links", () => {
  it("opens the source from its number and the citation from its letter", async () => {
    renderWithProviders(
      <GrampletResultView
        status="done"
        response={{ type: "blocks", runId: "l", blocks: [{ type: "bibliography", handles: ["C1", "C2"], title: null }] }}
      />,
    );
    const number = await screen.findByRole("button", { name: /^1\. "Parish Register"/ });
    act(() => number.click());
    const openSource = await screen.findByText("Open in Sources");
    expect(openSource.closest("a")?.getAttribute("href")).toContain("S1");
    const letterB = screen.getByRole("button", { name: /^b\. p\. 2/ });
    act(() => letterB.click());
    const openCitation = await screen.findByText("Open in Citations");
    expect(openCitation.closest("a")?.getAttribute("href")).toContain("C2");
  });

  it("is plain text in the editor's preview", async () => {
    renderWithProviders(
      <GrampletResultView
        status="done"
        interactive={false}
        response={{ type: "blocks", runId: "p", blocks: [{ type: "bibliography", handles: ["C1"], title: null }] }}
      />,
    );
    expect(await screen.findByText("1.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^1\./ })).toBeNull();
  });
});
