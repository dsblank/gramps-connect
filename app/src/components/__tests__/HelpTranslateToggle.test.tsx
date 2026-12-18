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
    document.body.innerHTML = "";
  });

  /** What Mantine leaves under <body>: a portal holding the dialog's root,
   * which stays after the dialog closes, and the dialog's content, which
   * doesn't. */
  function mountDialog(): { close: () => void } {
    const portal = document.createElement("div");
    portal.innerHTML = '<div class="mantine-Modal-root"><section role="dialog" aria-modal="true">Preferences</section></div>';
    document.body.appendChild(portal);
    return { close: () => portal.querySelector("section")?.remove() };
  }

  const toggle = () => screen.queryByRole("switch", { name: "Translate" });

  it("floats above the dialog while it is open, and goes when the dialog closes", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("de");
    renderWithProviders(<HelpTranslateHost />);
    expect(toggle()).toBeNull();

    let dialog!: { close: () => void };
    await act(async () => {
      dialog = mountDialog();
    });
    await waitFor(() => expect(toggle()).toBeInTheDocument());

    // Escape: the content is removed, the empty root and its portal stay.
    await act(async () => {
      dialog.close();
    });
    expect(document.querySelector(".mantine-Modal-root")).not.toBeNull();
    await waitFor(() => expect(toggle()).toBeNull());
  });

  it("isn't shown for a popover, which is a dialog but not a modal one", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("de");
    renderWithProviders(<HelpTranslateHost />);
    await act(async () => {
      const popover = document.createElement("div");
      popover.setAttribute("role", "dialog");
      document.body.appendChild(popover);
    });
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    });
    expect(toggle()).toBeNull();
  });
});
