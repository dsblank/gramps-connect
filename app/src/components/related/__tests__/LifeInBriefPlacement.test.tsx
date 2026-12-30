// @vitest-environment jsdom
// Where a person's page has their life in a few sentences, in each mode.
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
vi.mock("../LifeInBrief", () => ({ LifeInBrief: () => <div>BRIEF</div> }));
vi.mock("../HowRelated", () => ({ HowRelated: () => <div>RELATED</div> }));
vi.mock("../sections", async (original) => {
  const { SECTION_COMPONENTS } = await original<{ SECTION_COMPONENTS: Record<string, unknown> }>();
  return { SECTION_COMPONENTS: Object.fromEntries(Object.keys(SECTION_COMPONENTS).map((k) => [k, () => <div>{`[${k}]`}</div>])) };
});

import { PERSON_VIEW } from "../../../store/views";
import { RelatedPanel } from "../../RelatedPanel";

/** The page's text from the paragraph on. */
async function pageFrom(actions = true) {
  const { container } = renderWithProviders(<RelatedPanel view={PERSON_VIEW} handle="P" revision={0} onNavigate={vi.fn()} actions={actions} />);
  await screen.findByText("[events]");
  return container.textContent ?? "";
}

describe("a person's life in a few sentences", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))));
  afterEach(() => vi.unstubAllGlobals());

  it("is just above Events in Researcher mode, once", async () => {
    mode.now = "full";
    const text = await pageFrom();
    expect(text).toContain("BRIEF[events]");
    expect(text.split("BRIEF")).toHaveLength(2);
  });

  it("comes first in Viewer mode, once", async () => {
    mode.now = "simple";
    const text = await pageFrom();
    expect(text).toContain("BRIEFRELATED");
    expect(text.split("BRIEF")).toHaveLength(2);
  });

  it("is left out where two people are side by side", async () => {
    mode.now = "full";
    expect(await pageFrom(false)).not.toContain("BRIEF");
  });
});
