// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));

import { HelpTranslateSwitch } from "../HelpTranslate";
import { setLanguage, setSuggestion, suggestionPlaces, suggestions, t } from "../../i18n/i18n";

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("Reset all my suggestions", () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal("fetch", async (url: string) =>
      new Response(JSON.stringify(String(url).includes("/lang/app/") ? { Stories: "Récits", Home: "Accueil" }
        : String(url).includes("/lang/gramps/") ? { Home: "Souche" } : {})));
    await setLanguage("fr");
    setSuggestion("Stories", "Histoires", "story");
    setSuggestion("Brand new", "Tout neuf", "home");
    renderWithProviders(<HelpTranslateSwitch />);
  });

  it("goes back to the app's wording, and Undo puts the suggestions back", () => {
    press("Reset all my suggestions");
    expect(suggestions("fr")).toEqual({});
    expect(t("Stories")).toBe("Récits");
    expect(t("Brand new")).toBe("Brand new");
    expect(screen.getByRole("status")).toHaveTextContent("2 suggestions removed.");
    expect(screen.queryByRole("button", { name: "Reset all my suggestions" })).toBeNull();

    press("Undo");
    expect(suggestions("fr")).toEqual({ Stories: "Histoires", "Brand new": "Tout neuf" });
    expect(suggestionPlaces("fr")).toEqual({ Stories: "story", "Brand new": "home" });
    expect(t("Stories")).toBe("Histoires");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps a suggestion made after the reset when undone", () => {
    press("Reset all my suggestions");
    act(() => setSuggestion("Stories", "Contes", "story"));
    press("Undo");
    expect(t("Stories")).toBe("Contes");
    expect(t("Brand new")).toBe("Tout neuf");
  });

  it("goes back to the app's word where it replaces Gramps' own", () => {
    act(() => setSuggestion("Home", "Maison", "home"));
    act(() => setSuggestion("Home", ""));
    expect(t("Home")).toBe("Accueil");
  });
});
