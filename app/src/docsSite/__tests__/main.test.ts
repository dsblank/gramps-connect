// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resultUrl, startDocsSite, type DocsSearchFile } from "../main";

const SECTIONS: DocsSearchFile = [
  { page: "maps.html", pageTitle: "Maps", heading: "Overlays", anchor: "overlays", lang: "en", text: "Lay an old map over a new one." },
  { page: "../citations.html", pageTitle: "Citations", heading: null, anchor: null, lang: "en", text: "Where a fact came from." },
];

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  window.scrollTo = vi.fn();
  document.body.innerHTML = `<div id="sidebar"><input id="search" data-lang="en" data-none="No matches">
    <button id="menu" aria-expanded="false"></button></div>
    <section id="results" data-title="Search results" hidden></section>
    <article data-lang="en"><p>An old map.</p></article>`;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(SECTIONS))));
});
afterEach(() => vi.unstubAllGlobals());

const box = () => document.querySelector<HTMLInputElement>("#search")!;
const results = () => document.querySelector<HTMLElement>("#results")!;
const article = () => document.querySelector<HTMLElement>("article")!;

describe("documentation website search", () => {
  it("shows matches in place of the page, and the page again on Escape", async () => {
    startDocsSite(document);
    await userEvent.type(box(), "overlay");
    await vi.waitFor(() => expect(results().querySelectorAll("a.result")).toHaveLength(1));
    expect(results().querySelector("a")!.getAttribute("href")).toBe("maps.html?highlight=overlay#overlays");
    expect(article().hidden).toBe(true);

    await userEvent.type(box(), "{Escape}");
    expect(results().hidden).toBe(true);
    expect(article().hidden).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("says when nothing matches", async () => {
    startDocsSite(document);
    await userEvent.type(box(), "zebra");
    await vi.waitFor(() => expect(results().textContent).toContain("No matches"));
  });

  it("tries the search file again after it failed to load", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response("", { status: 503 }));
    startDocsSite(document);
    await userEvent.type(box(), "ove");
    await vi.waitFor(() => expect(results().textContent).toContain("503"));
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(SECTIONS)));
    await userEvent.type(box(), "r");
    await vi.waitFor(() => expect(results().querySelectorAll("a.result")).toHaveLength(1));
  });

  it("highlights the search on the page a result opened", () => {
    window.history.replaceState(null, "", "/maps.html?highlight=old+map");
    startDocsSite(document);
    expect([...document.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["old", "map"]);
    expect(box().value).toBe("old map");
  });

  it("links to the top of a page for its opening text", () => {
    expect(resultUrl(SECTIONS[1], " a&b ")).toBe("../citations.html?highlight=a%26b");
  });
});
