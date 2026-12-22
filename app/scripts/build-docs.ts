// Builds the documentation website, docs/ on GitHub Pages
// (https://dsblank.github.io/gramps-connect/docs/), from the wiki. GitHub
// asks search engines not to list a small project's wiki, so the wiki alone
// can't be found by searching; these pages can.
//
//   npm --prefix app run build:docs [-- path/to/gramps-connect.wiki]
//
// The wiki is still where documentation is written: every page here is
// generated, so edit the wiki, never docs/*.html. .github/workflows/docs.yml
// runs this after the wiki changes and commits the result.
//
// Pages are rendered by the app's own wikiMarkdown.ts, so they come out as
// they do in Help > Documentation, and searched by its wikiSearch.ts (see
// src/docsSite/main.ts). Writes, for English in docs/ itself and for each
// translation in docs/<language>/:
//   <page>.html   one per wiki page (Home is index.html); a page with no
//                 translation yet is linked to in English
//   search.json   the text to search
// plus docs/docs.js, docs/docs.css and docs/sitemap.xml. Other files in
// docs/ are left alone.
import esbuild from "esbuild";
import { JSDOM } from "jsdom";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WikiSectionSource } from "../src/store/wikiSearch";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repoDir = path.dirname(appDir);
const docsDir = path.join(repoDir, "docs");
const wikiDir = path.resolve(process.argv[2] ?? path.join(repoDir, "..", "gramps-connect.wiki"));
const DOCS_URL = "https://dsblank.github.io/gramps-connect/docs/";

// DOMPurify looks for a browser as it loads, so this comes before the
// app's modules.
const { window } = new JSDOM("");
Object.assign(globalThis, { window, document: window.document });
const { renderWikiMarkdown } = await import("../src/store/wikiMarkdown");
const { plainText, splitWikiSections, wikiPagesFromNav } = await import("../src/store/wikiSearch");
const { wikiAssetUrl, wikiPageGithubUrl } = await import("../src/store/wikiDocsApi");

const read = (file: string) => readFileSync(path.join(wikiDir, file), "utf8");
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---- What the wiki holds

if (!existsSync(path.join(wikiDir, "Home.md"))) throw new Error(`No wiki at ${wikiDir}`);
// Tracked files only: a draft lying in a local checkout isn't published.
const wikiFiles = execFileSync("git", ["ls-files", "*.md"], { cwd: wikiDir, encoding: "utf8" }).split("\n");
/** Page name -> the languages it's written in, English first. */
const pages = new Map<string, string[]>();
for (const file of wikiFiles) {
  const match = /^([^_.][^.]*)\.md$/.exec(file);
  if (match) pages.set(match[1], ["en"]);
}
for (const file of wikiFiles) {
  const match = /^([^_.][^.]*)\.([A-Za-z_]+)\.md$/.exec(file);
  if (match) pages.get(match[1])?.push(match[2]);
}
const langs = [...new Set([...pages.values()].flat())];

// ---- Names and addresses

/** The web's name for a language: "zh_CN" -> "zh-Hans". */
const htmlLang = (lang: string) =>
  ({ zh_CN: "zh-Hans", zh_TW: "zh-Hant" })[lang] ?? lang.replace("_", "-");
const folder = (lang: string) => (lang === "en" ? "" : `${lang.toLowerCase().replace("_", "-")}/`);
const fileName = (page: string) => (page === "Home" ? "index.html" : `${page.toLowerCase()}.html`);
/** A page's address below docs/; Home's is its folder's. */
const address = (page: string, lang: string) => folder(lang) + (page === "Home" ? "" : fileName(page));
/** `page` in `lang`, or in English when it isn't translated. */
const langFor = (page: string, lang: string) => (pages.get(page)?.includes(lang) ? lang : "en");
/** The address of `page` as a link on a page in `from`'s folder. */
function linkFrom(from: string, page: string, lang: string): string {
  const target = langFor(page, lang);
  if (target === from) return page === "Home" ? "./" : fileName(page);
  return (from === "en" ? "" : "../") + address(page, target) || "./";
}

// ---- Words around the page, from the app's own translations

const MISSING: Record<string, Record<string, string>> = {
  nl: { "No matches": "Geen resultaten" },
  zh_CN: { Documentation: "文档", "Search...": "搜索…", "Search results": "搜索结果", "No matches": "没有匹配项" },
};
function translator(lang: string): (key: string) => string {
  const words: Record<string, string> = {};
  for (const dir of ["gramps/", "", "app/"]) {
    const file = path.join(appDir, "public/lang", dir, `${lang}.json`);
    if (lang !== "en" && existsSync(file)) Object.assign(words, JSON.parse(readFileSync(file, "utf8")));
  }
  return (key) => words[key] || MISSING[lang]?.[key] || key;
}

// ---- Rendering

const warnings: string[] = [];
/** Links to a heading, checked once every page's headings are known. */
const anchorLinks: { from: string; to: string; anchor: string }[] = [];
const anchorsOf = new Map<string, Set<string>>();

/** Width and height of a GIF or PNG, so the page keeps its place for a
 * picture that hasn't loaded and a jump to a heading lands right. */
function imageSize(file: string): [number, number] | null {
  if (!existsSync(file)) return null;
  const bytes = readFileSync(file);
  if (file.endsWith(".gif")) return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
  if (file.endsWith(".png")) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  return null;
}

/** The app's rendering of `markdown`, with its in-app links (data-wiki-*)
 * turned into addresses and links to `current` marked. */
function render(markdown: string, lang: string, from: string, current?: string): HTMLElement {
  const root = window.document.createElement("div");
  root.innerHTML = renderWikiMarkdown(markdown);
  for (const link of root.querySelectorAll("a[data-wiki-page]")) {
    const page = link.getAttribute("data-wiki-page")!;
    const anchor = link.getAttribute("data-wiki-anchor");
    const linkLang = link.getAttribute("data-wiki-lang") ?? lang;
    if (page && !pages.has(page)) {
      warnings.push(`${from}: link to a page that doesn't exist: ${page}`);
      link.replaceWith(...link.childNodes);
      continue;
    }
    link.setAttribute("href", (page ? linkFrom(lang, page, linkLang) : "") + (anchor ? `#${encodeURIComponent(anchor)}` : ""));
    if (anchor) anchorLinks.push({ from, to: page ? address(page, langFor(page, linkLang)) : from, anchor });
    if (page === current && !anchor && !root.querySelector("[aria-current]")) link.setAttribute("aria-current", "page");
    for (const name of ["data-wiki-page", "data-wiki-anchor", "data-wiki-lang"]) link.removeAttribute(name);
  }
  for (const [i, img] of [...root.querySelectorAll("img")].entries()) {
    // The first is usually on screen as the page opens.
    if (i > 0) img.setAttribute("loading", "lazy");
    img.removeAttribute("style");
    const src = img.getAttribute("src")!;
    const size = src.startsWith(wikiAssetUrl("")) && imageSize(path.join(wikiDir, src.slice(wikiAssetUrl("").length)));
    if (size) {
      img.setAttribute("width", String(size[0]));
      img.setAttribute("height", String(size[1]));
    }
  }
  return root;
}

/** The page's opening words, for search engines' result listings. */
function describe(root: HTMLElement): string {
  for (const p of root.querySelectorAll("p")) {
    const text = (p.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 30 || text.startsWith("🌐")) continue;
    if (text.length <= 160) return text;
    const cut = text.slice(0, 159);
    return `${cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut}…`;
  }
  return "";
}

function alternates(page: string): string {
  const versions = pages.get(page)!;
  if (versions.length === 1) return "";
  return [...versions.map((l) => [htmlLang(l), l]), ["x-default", "en"]]
    .map(([name, l]) => `<link rel="alternate" hreflang="${name}" href="${DOCS_URL}${address(page, l)}">\n`)
    .join("");
}

function buildPage(page: string, lang: string, nav: string, t: (key: string) => string): string {
  const from = address(page, lang);
  const article = render(read(lang === "en" ? `${page}.md` : `${page}.${lang}.md`), lang, from);
  anchorsOf.set(from, new Set([...article.querySelectorAll("[id]")].map((el) => el.id)));
  const heading = article.querySelector("h1")?.textContent?.trim() || page.replace(/-/g, " ");
  const title = page === "Home" ? `Gramps Connect · ${t("Documentation")}` : `${heading} · Gramps Connect`;
  const description = describe(article);
  const root = lang === "en" ? "../" : "../../";
  const docs = lang === "en" ? "" : "../";
  const url = DOCS_URL + from;
  return `<!doctype html>
<html lang="${htmlLang(lang)}">
<head>
<!-- Generated from the wiki by app/scripts/build-docs.ts; edit the wiki, not this file. -->
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:site_name" content="Gramps Connect">
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary">
<link rel="canonical" href="${url}">
${alternates(page)}<link rel="icon" href="${root}app/public/favicon-32.png">
<link rel="stylesheet" href="${root}app/src/design/tokens.css">
<link rel="stylesheet" href="${docs}docs.css">
<script>document.documentElement.classList.add("js")</script>
<script src="${docs}docs.js" defer></script>
</head>
<body>
<header class="top">
<a class="home" href="${root}"><img src="${root}app/src/assets/icons/gramps-connect-logo.svg" alt="">Gramps Connect</a>
<a href="${root}blog/">Blog</a>
<a href="${root}tour/">Tours</a>
<a href="./">${escapeHtml(t("Documentation"))}</a>
</header>
<div class="layout">
<div id="sidebar">
<div class="find">
<input id="search" type="search" autocomplete="off" placeholder="${escapeHtml(t("Search..."))}" aria-label="${escapeHtml(t("Search"))}" data-lang="${lang}" data-none="${escapeHtml(t("No matches"))}">
<button id="menu" type="button" aria-expanded="false" aria-controls="pages">${escapeHtml(t("Menu"))}</button>
</div>
<nav class="pages" id="pages" aria-label="${escapeHtml(t("Documentation"))}">
${nav}
</nav>
</div>
<main>
<section id="results" data-title="${escapeHtml(t("Search results"))}" hidden></section>
<article data-lang="${lang}">
${article.innerHTML.trim()}
</article>
<footer><a href="${wikiPageGithubUrl(page, lang)}">GitHub Wiki</a></footer>
</main>
</div>
</body>
</html>
`;
}

// ---- Writing

const LANG_FOLDER_RE = /^[a-z]{2,3}(-[a-z]{2,4})?$/;
// "src" and the like hold the project's own files; only a folder with our
// search.json in it is a language's.
for (const entry of readdirSync(docsDir, { withFileTypes: true })) {
  const full = path.join(docsDir, entry.name);
  if (entry.isFile() && entry.name.endsWith(".html")) rmSync(full);
  if (entry.isDirectory() && LANG_FOLDER_RE.test(entry.name) && existsSync(path.join(full, "search.json")))
    rmSync(full, { recursive: true });
}

const englishNav = wikiPagesFromNav(read("_Sidebar.md")).filter((page) => pages.has(page));
let written = 0;
for (const lang of langs) {
  const t = translator(lang);
  const navFile = lang === "en" ? "_Sidebar.md" : `_Nav.${lang}.md`;
  const navMarkdown = read(existsSync(path.join(wikiDir, navFile)) ? navFile : "_Sidebar.md");
  const out = path.join(docsDir, folder(lang));
  mkdirSync(out, { recursive: true });
  for (const [page, versions] of pages) {
    if (!versions.includes(lang)) continue;
    const nav = render(navMarkdown, lang, navFile, page).innerHTML.trim();
    writeFileSync(path.join(out, fileName(page)), buildPage(page, lang, nav, t));
    written++;
  }

  // Every page the sidebar lists, in English where there's no translation,
  // including pages a translated sidebar hasn't caught up with.
  const searched = new Set([...wikiPagesFromNav(navMarkdown).filter((page) => pages.has(page)), ...englishNav]);
  const sections: WikiSectionSource[] = [...searched].flatMap((page) => {
    const pageLang = langFor(page, lang);
    const markdown = read(pageLang === "en" ? `${page}.md` : `${page}.${pageLang}.md`);
    return splitWikiSections(markdown, page, pageLang).map(({ pageTitle, heading, anchor, text }) => ({
      page: linkFrom(lang, page, lang),
      pageTitle: plainText(pageTitle),
      heading,
      anchor,
      lang: pageLang,
      text,
    }));
  });
  // One section a line, so a change to the wiki is a small change here.
  writeFileSync(path.join(out, "search.json"), `[\n${sections.map((s) => JSON.stringify(s)).join(",\n")}\n]\n`);
}

const urls = [...pages].flatMap(([page, versions]) => versions.map((lang) => DOCS_URL + address(page, lang)));
writeFileSync(
  path.join(docsDir, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((url) => `<url><loc>${url}</loc></url>`)
    .join("\n")}\n</urlset>\n`,
);
writeFileSync(path.join(docsDir, "docs.css"), readFileSync(path.join(appDir, "src/docsSite/docs.css")));
await esbuild.build({
  entryPoints: [path.join(appDir, "src/docsSite/main.ts")],
  outfile: path.join(docsDir, "docs.js"),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  banner: { js: "// Generated from app/src/docsSite/main.ts by app/scripts/build-docs.ts." },
  // Search shares files with the renderer, which the pages don't need:
  // without this its libraries would be bundled too.
  plugins: [
    {
      name: "drop-unused",
      setup(build) {
        build.onResolve({ filter: /^(marked|dompurify)$/ }, (args) => ({ path: args.path, namespace: "unused", sideEffects: false }));
        build.onLoad({ filter: /.*/, namespace: "unused" }, () => ({ contents: "export const Lexer = null, Marked = null; export default null;" }));
      },
    },
  ],
});

for (const { from, to, anchor } of anchorLinks) {
  if (anchorsOf.has(to) && !anchorsOf.get(to)!.has(anchor)) warnings.push(`${from}: no heading #${anchor} on ${to || "Home"}`);
}
for (const warning of new Set(warnings)) console.warn(`warning: ${warning}`);
console.log(`Wrote ${written} pages in ${langs.length} languages to ${path.relative(process.cwd(), docsDir)}/`);
