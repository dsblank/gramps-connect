// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));

// "Help translate" is switched on in Settings and remembered by the browser;
// the component reads that when it loads, so this runs before the imports.
vi.hoisted(() => localStorage.setItem("gc.helpTranslate", "1"));

import { HelpTranslateHost } from "../HelpTranslate";
import { setLanguage } from "../../i18n/i18n";

describe("the Translate switch while a dialog is open", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.querySelectorAll(".mantine-Modal-root").forEach((el) => el.remove());
  });

  it("floats above the dialog, since the status bar's copy is under its overlay", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("de");
    renderWithProviders(<HelpTranslateHost />);
    expect(screen.queryByRole("switch", { name: "Translate" })).toBeNull();

    // Mantine puts a dialog straight under <body>.
    const dialog = document.createElement("div");
    dialog.className = "mantine-Modal-root";
    await act(async () => {
      document.body.appendChild(dialog);
    });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Translate" })).toBeInTheDocument());

    await act(async () => {
      dialog.remove();
    });
    await waitFor(() => expect(screen.queryByRole("switch", { name: "Translate" })).toBeNull());
  });
});
