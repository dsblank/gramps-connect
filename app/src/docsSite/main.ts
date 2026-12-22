// The script on every page of the documentation website (docs/*.html,
// written by app/scripts/build-docs.ts, which bundles this into
// docs/docs.js). It adds search, using the same matching, ranking and
// highlighting as the app's own Documentation dialog, and the menu button
// on small screens. The pages themselves need no script to be read.
import {
  highlightWikiMatches,
  makeWikiSection,
  searchWikiSections,
  type WikiSearchResult,
  type WikiSection,
  type WikiSectionSource,
} from "../store/wikiSearch";

/** A language's search.json: `page` is the page's address, relative to the
 * folder search.json is in (an untranslated page is in English's). */
export type DocsSearchFile = WikiSectionSource[];

/** Carries the search to the page a result opens, to highlight it there. */
const HIGHLIGHT_PARAM = "highlight";

/** A result's address, relative to the page showing it. Pages and their
 * search.json share a folder, so `page` needs no adjusting. */
export function resultUrl(section: WikiSectionSource, query: string): string {
  const params = new URLSearchParams({ [HIGHLIGHT_PARAM]: query.trim() });
  return `${section.page}?${params}${section.anchor ? `#${encodeURIComponent(section.anchor)}` : ""}`;
}

export function startDocsSite(doc: Document): void {
  const article = doc.querySelector<HTMLElement>("article");
  const results = doc.querySelector<HTMLElement>("#results");
  const box = doc.querySelector<HTMLInputElement>("#search");
  const sidebar = doc.querySelector<HTMLElement>("#sidebar");
  const menu = doc.querySelector<HTMLButtonElement>("#menu");
  if (!article || !results || !box || !sidebar || !menu) return;
  const lang = box.dataset.lang ?? "en";

  menu.addEventListener("click", () => {
    const open = sidebar.classList.toggle("open");
    menu.setAttribute("aria-expanded", String(open));
  });

  const highlight = new URLSearchParams(doc.defaultView?.location.search).get(HIGHLIGHT_PARAM);
  if (highlight) {
    // An English page shown for an untranslated one has its own language.
    highlightWikiMatches(article, highlight, article.dataset.lang ?? lang);
    box.value = highlight;
  }

  // Fetched on first use, so reading a page doesn't download it.
  let index: Promise<WikiSection[]> | null = null;
  function loadIndex(): Promise<WikiSection[]> {
    index ??= fetch("search.json")
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        return res.json() as Promise<DocsSearchFile>;
      })
      .then((sources) => sources.map(makeWikiSection));
    // A failed load isn't kept, so the next keystroke tries again.
    index.catch(() => (index = null));
    return index;
  }

  function showPage() {
    results!.hidden = true;
    article!.hidden = false;
  }

  function message(text: string): HTMLElement {
    const p = doc.createElement("p");
    p.className = "none";
    p.textContent = text;
    return p;
  }

  function resultLink(result: WikiSearchResult, query: string): HTMLElement {
    const { section } = result;
    const link = doc.createElement("a");
    link.className = "result";
    link.href = resultUrl(section, query);
    const page = doc.createElement("span");
    page.className = "page";
    page.textContent = section.pageTitle;
    const heading = doc.createElement("strong");
    heading.textContent = section.heading ?? section.pageTitle;
    const snippet = doc.createElement("span");
    for (const part of result.snippet) {
      const piece = doc.createElement(part.match ? "mark" : "span");
      piece.textContent = part.text;
      snippet.append(piece);
    }
    link.append(page, heading, snippet);
    // A result on the page already open only changes the address's
    // "#heading" when the search is the same, which loads nothing.
    link.addEventListener("click", () => showPage());
    return link;
  }

  async function search() {
    const query = box!.value;
    if (!query.trim()) return showPage();
    let content: HTMLElement[];
    try {
      const found = searchWikiSections(await loadIndex(), query, lang);
      content = found.length ? found.map((r) => resultLink(r, query)) : [message(box!.dataset.none ?? "")];
    } catch (err) {
      content = [message(err instanceof Error ? err.message : String(err))];
    }
    // The box has moved on while the index was loading.
    if (box!.value !== query) return;
    const title = doc.createElement("h1");
    title.textContent = results!.dataset.title ?? "";
    results!.replaceChildren(title, ...content);
    results!.hidden = false;
    article!.hidden = true;
    doc.defaultView?.scrollTo({ top: 0 });
  }

  box.addEventListener("input", () => void search());
  box.addEventListener("focus", () => void loadIndex().catch(() => {}));
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      box.value = "";
      highlightWikiMatches(article, "", lang);
      showPage();
    } else if (e.key === "Enter") {
      e.preventDefault();
      void search().then(() => results.querySelector<HTMLAnchorElement>("a.result")?.click());
    }
  });
}

if (typeof document !== "undefined") startDocsSite(document);
