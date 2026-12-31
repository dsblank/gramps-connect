// @vitest-environment jsdom
// Where a person's or family's page has its few sentences, and "Read about"
// below them, in each mode.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";

const mode = vi.hoisted(() => ({ now: "full" as "full" | "simple" }));
vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "tok", hasPermissions: () => false }));
vi.mock("../../../store/objectDetail", async (original) => ({
  ...(await original<object>()),
  fetchObjectExtended: async () => ({ handle: "P", gramps_id: "I1", primary_name: { first_name: "Fred" }, extended: {}, profile: {} }),
}));
vi.mock("../../../store/viewMode", async (original) => ({
  ...(await original<object>()), useViewMode: () => mode.now, getViewMode: () => mode.now, isSimpleView: () => mode.now === "simple",
}));
vi.mock("../LifeInBrief", () => ({ LifeInBrief: () => <div>BRIEF</div>, FamilyInBrief: () => <div>COUPLE</div> }));
vi.mock("../ReadAbout", () => ({ ReadAbout: () => <div>READ</div> }));
vi.mock("../HowRelated", () => ({ HowRelated: () => <div>RELATED</div> }));
vi.mock("../sections", async (original) => {
  const { SECTION_COMPONENTS } = await original<{ SECTION_COMPONENTS: Record<string, unknown> }>();
  return { SECTION_COMPONENTS: Object.fromEntries(Object.keys(SECTION_COMPONENTS).map((k) => [k, () => <div>{`[${k}]`}</div>])) };
});

import { FAMILY_VIEW, PERSON_VIEW } from "../../../store/views";
import { RelatedPanel } from "../../RelatedPanel";

/** The page's text from the paragraph on. */
async function pageFrom(actions = true, view = PERSON_VIEW) {
  const { container } = renderWithProviders(<RelatedPanel view={view} handle="P" revision={0} onNavigate={vi.fn()} actions={actions} />);
  await screen.findByText("[events]");
  return container.textContent ?? "";
}

describe("a person's life in a few sentences", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))));
  afterEach(() => vi.unstubAllGlobals());

  it("is just above Read about and Events in Researcher mode, once", async () => {
    mode.now = "full";
    const text = await pageFrom();
    expect(text).toContain("BRIEFREAD[events]");
    expect(text.split("BRIEF")).toHaveLength(2);
    expect(text.split("READ")).toHaveLength(2);
  });

  it("comes first in Viewer mode, once", async () => {
    mode.now = "simple";
    const text = await pageFrom();
    expect(text).toContain("BRIEFRELATEDREAD");
    expect(text.split("BRIEF")).toHaveLength(2);
    expect(text.split("READ")).toHaveLength(2);
  });

  it("is left out where two people are side by side", async () => {
    mode.now = "full";
    expect(await pageFrom(false)).not.toContain("BRIEF");
  });

  it("is just above Parents on a family's page in Researcher mode", async () => {
    mode.now = "full";
    expect(await pageFrom(true, FAMILY_VIEW)).toContain("COUPLEREAD[parents]");
  });

  it("comes first on a family's page in Viewer mode", async () => {
    mode.now = "simple";
    const text = await pageFrom(true, FAMILY_VIEW);
    expect(text).toContain("COUPLEREAD");
    expect(text.split("COUPLE")).toHaveLength(2);
    expect(text.indexOf("COUPLE")).toBeLessThan(text.indexOf("[parents]"));
  });
});
