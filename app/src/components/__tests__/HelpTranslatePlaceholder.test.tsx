// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));
vi.hoisted(() => localStorage.setItem("gc.helpTranslate", "1"));

import { HelpTranslateHost, HelpTranslateToggle } from "../HelpTranslate";
import { setLanguage, suggestions } from "../../i18n/i18n";

const KEY = "Written with the tree's template ({name}).";

afterEach(() => vi.unstubAllGlobals());

it("offers an untranslated text by its own words, not the ones filled in, and keeps its {name}", async () => {
  const fetched = vi.fn(async (url: string) =>
    new Response(JSON.stringify(String(url).endsWith("/lang/app/en.json") ? { [KEY]: KEY } : {})));
  vi.stubGlobal("fetch", fetched);
  await setLanguage("da");
  renderWithProviders(
    <>
      <p>Written with the tree's template (Forbedret).</p>
      <HelpTranslateToggle />
      <HelpTranslateHost />
    </>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("switch", { name: "Translate" }));
  });
  await waitFor(() => expect(fetched).toHaveBeenCalledWith("/lang/app/en.json"));
  fireEvent.click(screen.getByText("Written with the tree's template (Forbedret)."));
  expect(await screen.findByText(KEY)).toBeInTheDocument();

  const box = screen.getByRole("textbox", { name: "Your suggestion" });
  const save = screen.getByRole("button", { name: "Save" });
  fireEvent.change(box, { target: { value: "Skrevet med skabelonen (Forbedret)." } });
  expect(save).toBeDisabled();
  fireEvent.change(box, { target: { value: "Skrevet med skabelonen ({name})." } });
  fireEvent.click(save);
  expect(suggestions("da")).toEqual({ [KEY]: "Skrevet med skabelonen ({name})." });
});
