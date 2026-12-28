// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", async (importOriginal) => ({ ...(await importOriginal<object>()), getToken: vi.fn(async () => "tok") }));
const link = (string: string, start: number, cls: string, handle: string) => ({ name: "link", value: `gramps://${cls}/handle/${handle}`, ranges: [[start, start + string.length]] });
const string = "Article Story Note Person";
const welcome = {
  handle: "W", title: "Welcome!",
  extended: { notes: [{ text: { string, tags: [link("Article", 0, "Source", "ART"), link("Story", 8, "Note", "STO"), link("Note", 14, "Note", "NOT"), link("Person", 19, "Person", "PER")] } }] },
};
let found: object | null = welcome;
vi.mock("../../store/welcomeArticle", () => ({ fetchWelcomeArticle: vi.fn(async () => found) }));
vi.mock("../../store/objectDetail", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchObjectExtended: vi.fn(async (_t, _v, handle) => ({ handle, title: "An article to read", extended: { tags: [{ name: "Article" }] } })),
}));
vi.mock("../../store/objectsApi", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchPlainObject: vi.fn(async (_t, _v, handle) => ({ handle, type: handle === "STO" ? "story" : "General" })),
}));

import { WelcomeView } from "../WelcomeView";

beforeEach(() => {
  found = welcome;
  window.history.replaceState(null, "", "/#/welcome");
});

it("opens stories as stories, articles to read, and records as themselves", async () => {
  renderWithProviders(<WelcomeView />);
  await screen.findByText("Welcome!");
  for (const [text, hash] of [["Story", "#/story/STO"], ["Note", "#/note/NOT"], ["Person", "#/person/PER"]]) {
    await userEvent.click(screen.getByRole("button", { name: text }));
    await waitFor(() => expect(window.location.hash).toBe(hash));
  }
  await userEvent.click(screen.getByRole("button", { name: "Article" }));
  await screen.findByText("An article to read");
  expect(window.location.hash).toBe("#/person/PER");
});

it("goes on to Home when there is none", async () => {
  found = null;
  renderWithProviders(<WelcomeView />);
  await waitFor(() => expect(window.location.hash).toBe("#/home"));
});
