// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { PERSON_VIEW } from "../../../store/views";
import { sectionOpenKey } from "../../../store/storageKeys";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../../../store/apiFetch", () => ({ apiFetch }));
const hasPermissions = vi.hoisted(() => vi.fn(() => false));
vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions }));

import { CitationsSection } from "../sections/CitationsSection";

const CITATIONS: Record<string, unknown> = {
  C1: { handle: "C1", page: "p. 12", confidence: 2, extended: { source: { handle: "S1", title: "Parish Register" } } },
  C2: { handle: "C2", page: "Folio 3", confidence: 4, extended: { source: { handle: "S1", title: "Parish Register" } } },
  C3: { handle: "C3", page: "Line 7", confidence: 2, extended: { source: { handle: "S2", title: "1850 Census" } } },
};

// Each source's first repository's name and all its repository handles,
// from the follow-up query request; other repositories' names come from
// one more (repositories) query.
let REPOSITORIES: Record<string, [string, string[]] | null> = {};
const REPOSITORY_NAMES: Record<string, string> = { R1: "County Archive", R2: "My Bookshelf", R3: "State Library" };

function personWith(handles: { own: string[]; event: string[] }): ObjectDetail {
  return {
    handle: "P1",
    citation_list: handles.own,
    event_ref_list: [{ ref: "E1", role: "Primary", citation_list: [] }],
    extended: { events: [{ handle: "E1", type: "Birth", citation_list: handles.event }] },
  } as unknown as ObjectDetail;
}

beforeEach(() => {
  localStorage.clear();
  REPOSITORIES = { S1: ["County Archive", ["R1"]], S2: null };
  hasPermissions.mockReturnValue(false);
  apiFetch.mockReset().mockImplementation(async (url: string, init?: { body?: string }) => {
    if (init?.body) {
      const body = JSON.parse(init.body) as { where_expr: string };
      const handles = [...body.where_expr.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      const items = url.includes("/repositories/")
        ? handles.filter((h) => REPOSITORY_NAMES[h]).map((h) => ({ handle: h, v0: REPOSITORY_NAMES[h] }))
        : handles.map((h) => ({
            handle: h,
            v0: REPOSITORIES[h]?.[0] ?? null,
            v1: (REPOSITORIES[h]?.[1] ?? []).map((ref) => ({ _class: "RepoRef", ref })),
          }));
      return new Response(JSON.stringify({ items }), { status: 200 });
    }
    const handles = decodeURIComponent(new URL(url, "http://x").searchParams.get("handles") ?? "").split(",");
    return new Response(JSON.stringify(handles.map((h) => CITATIONS[h]).filter(Boolean)), { status: 200 });
  });
});

describe("CitationsSection", () => {
  it("starts closed with a count and fetches nothing", () => {
    renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={personWith({ own: ["C1"], event: ["C3"] })} onNavigate={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: /Citations/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("· 2")).toBeInTheDocument();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("opens with two requests, groups and sorts by repository, source and page, labels event citations, and remembers being open", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={personWith({ own: ["C1", "C2"], event: ["C3"] })} onNavigate={onNavigate} />,
    );
    await user.click(screen.getByRole("button", { name: /Citations/ }));

    expect(await screen.findByText("Parish Register")).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(apiFetch.mock.calls[0][0]).toContain("extend=source_handle");
    expect(apiFetch.mock.calls[1][0]).toContain("/sources/");
    expect(screen.getByText("1850 Census")).toBeInTheDocument();
    expect(screen.getByText("p. 12")).toBeInTheDocument();
    // Confidence shown only when it isn't Normal.
    expect(screen.getByText("Folio 3 · Very High")).toBeInTheDocument();
    // A source with a repository before one without, whatever their
    // titles; within a source, by page.
    const census = screen.getByText("1850 Census");
    const parish = screen.getByText("Parish Register");
    expect(parish.compareDocumentPosition(census) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const folio = screen.getByText("Folio 3 · Very High");
    expect(folio.compareDocumentPosition(screen.getByText("p. 12")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^Birth/ }));
    expect(onNavigate).toHaveBeenCalledWith("event", "E1");

    expect(localStorage.getItem(sectionOpenKey("person", "citations"))).toBe("1");
  });

  it("puts each repository above its sources, and sources without one under (no repository)", async () => {
    localStorage.setItem(sectionOpenKey("person", "citations"), "1");
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={personWith({ own: ["C1", "C3"], event: [] })} onNavigate={onNavigate} />,
    );
    const archive = await screen.findByText("County Archive");
    const none = screen.getByText("(no repository)");
    const order = [archive, screen.getByText("Parish Register"), none, screen.getByText("1850 Census")];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    await user.click(screen.getByRole("button", { name: /County Archive/ }));
    expect(onNavigate.mock.calls[0].slice(0, 2)).toEqual(["repository", "R1"]);
  });

  it("names a source's other repositories under it, skipping ones it can't see, with one more request", async () => {
    localStorage.setItem(sectionOpenKey("person", "citations"), "1");
    // R1 twice (two call numbers); R9 private or deleted.
    REPOSITORIES = { S1: ["County Archive", ["R1", "R2", "R1", "R9", "R3"]], S2: null };
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    // (C1 + C2: a citation set no earlier test cached.)
    renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={personWith({ own: ["C1", "C2"], event: [] })} onNavigate={onNavigate} />,
    );
    const line = await screen.findByText(/Also at:/);
    expect(line).toHaveTextContent("Also at: My Bookshelf; State Library");
    expect(apiFetch).toHaveBeenCalledTimes(3);
    expect(apiFetch.mock.calls[2][0]).toContain("/repositories/");
    // Still grouped under the first repository.
    expect(screen.getByText("County Archive").compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "State Library" }));
    expect(onNavigate).toHaveBeenCalledWith("repository", "R3");
  });

  it("shows no repository headings when no source has a repository", async () => {
    localStorage.setItem(sectionOpenKey("person", "citations"), "1");
    REPOSITORIES = { S1: null, S2: null };
    // (C2 + C3: a citation set no earlier test cached.)
    renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={personWith({ own: ["C2", "C3"], event: [] })} onNavigate={vi.fn()} />,
    );
    expect(await screen.findByText("Parish Register")).toBeInTheDocument();
    expect(screen.queryByText("(no repository)")).toBeNull();
  });

  it("reuses the cached result when the same citations are shown again", async () => {
    localStorage.setItem(sectionOpenKey("person", "citations"), "1");
    const detail = personWith({ own: ["C2"], event: [] });
    const { unmount } = renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={detail} onNavigate={vi.fn()} />,
    );
    expect(await screen.findByText("Folio 3 · Very High")).toBeInTheDocument();
    unmount();
    renderWithProviders(<CitationsSection type="person" view={PERSON_VIEW} detail={detail} onNavigate={vi.fn()} />);
    expect(screen.getByText("Folio 3 · Very High")).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it("has no toggle when there are no citations, just the label and +", () => {
    hasPermissions.mockReturnValue(true);
    renderWithProviders(
      <CitationsSection type="person" view={PERSON_VIEW} detail={personWith({ own: [], event: [] })} onNavigate={vi.fn()} />,
    );
    expect(screen.getByText("Citations")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Citations/ })).toBeNull();
  });
});
