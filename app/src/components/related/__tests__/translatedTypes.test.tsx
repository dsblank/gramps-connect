// @vitest-environment jsdom
// Gramps' own type names ("Birth", "Family") are English in the data; what
// people read is in the app's language.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";

vi.mock("../../../store/translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));

import { setLanguage } from "../../../i18n/i18n";
import { RefMetaRow } from "../RefBadges";
import { summaryLine } from "../summary";

const DANISH = { Birth: "Fødsel", Family: "Familie", Adopted: "Adopteret", Father: "Fader", Mother: "Moder", Event: "Begivenhed" };

describe("type names in the app's language", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      new Response(JSON.stringify(String(url).startsWith("/lang/gramps/") ? DANISH : {})));
    await setLanguage("da");
  });
  afterAll(async () => {
    await setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("an event's title", () => {
    expect(summaryLine("event", { gramps_id: "E0644", type: "Birth" })).toBe("[E0644] Fødsel");
    expect(summaryLine("event", { gramps_id: "E1" })).toBe("[E1] Begivenhed");
    expect(summaryLine("event", { gramps_id: "E2", type: "Ship launch" })).toBe("[E2] Ship launch");
  });

  it("a role, and a child's relationship to its parents", () => {
    renderWithProviders(
      <>
        <RefMetaRow refMeta={{ role: "Family" }} />
        <RefMetaRow refMeta={{ frel: "Birth", mrel: "Birth" }} />
        <RefMetaRow refMeta={{ frel: "Birth", mrel: "Adopted" }} />
        <RefMetaRow refMeta={{ rel: "Family" }} />
      </>,
    );
    expect(screen.getByText("Familie")).toBeInTheDocument();
    expect(screen.getByText("Fødsel")).toBeInTheDocument();
    expect(screen.getByText("Fader: Fødsel, Moder: Adopteret")).toBeInTheDocument();
    // An association's description is the person's own words.
    expect(screen.getByText("Family")).toBeInTheDocument();
  });
});
