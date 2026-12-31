// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";

vi.mock("../../../store/articlesOfNotes", () => ({
  fetchArticlesOfNotes: async (handles: string[]) => new Map(handles.map((h) => [h, { handle: `article-${h}`, title: `Article of ${h}` }])),
}));
vi.mock("../../StoryView", () => ({ StoryView: () => null }));
vi.mock("../../BlogPostView", () => ({ BlogPostView: () => null }));

import { ReadAbout } from "../ReadAbout";

const story = (handle: string, title: string) => ({ handle, type: "story", text: { string: JSON.stringify({ title, points: [] }), tags: [] } });
const person = (notes: unknown[], backlinks: unknown[] = []) =>
  ({
    handle: "P", primary_name: { first_name: "Anna Maria", surname_list: [] },
    extended: { notes, backlinks: { note: backlinks } }, backlinks: { note: backlinks.map((n) => (n as { handle: string }).handle) },
  }) as unknown as ObjectDetail;

describe("ReadAbout", () => {
  it("lists the stories and articles a person is in, each once", async () => {
    const own = story("S", "Anna's story");
    renderWithProviders(<ReadAbout detail={person([own], [own, { handle: "N", type: "General", tag_list: ["T"] }])} onNavigate={() => {}} />);
    expect(screen.getByText("Read about Anna")).toBeInTheDocument();
    expect(await screen.findByText("Article of N")).toBeInTheDocument();
    expect(screen.getAllByText("Anna's story")).toHaveLength(1);
  });

  it("lists a family's under Read more", async () => {
    const { primary_name: _none, ...family } = person([story("S", "Their story")]) as Record<string, unknown>;
    renderWithProviders(<ReadAbout detail={family as unknown as ObjectDetail} onNavigate={() => {}} />);
    expect(screen.getByText("Read more")).toBeInTheDocument();
    expect(screen.getByText("Their story")).toBeInTheDocument();
  });

  it("shows nothing when there's nothing to read", () => {
    renderWithProviders(<ReadAbout detail={person([{ handle: "N", type: "General" }])} onNavigate={() => {}} />);
    expect(screen.queryByText(/Read/)).toBeNull();
  });
});
