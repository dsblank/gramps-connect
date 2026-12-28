// A blog post (store/views.ts's BLOG_VIEW: a Source plus its Note) as a
// PDF to keep, print or send (BlogDownloadDialog.tsx). Built in the
// browser with jsPDF, the same as chart export, so it works the same in
// the desktop app's window as in a browser.
//
// What changes on paper: a link in the post's text can't be clicked, so
// - a link to a Citation or Source gets a superscript mark ("1a") and is
//   written out in full under "Sources" at the end, numbered in the order
//   the post first cites it -- the way Gramps' reports print endnotes,
//   each citation in the format its own panel uses
//   (store/citationBibliography.ts);
// - a link to a web page stays clickable and its address is printed after
//   the link's text;
// - a link to any other record (a person, a place, ...) is just its text.
//
// Three steps, as for a story download (storyExport.ts): gather the facts
// once when the dialog opens, plan from the privacy switch (cheap, re-run
// on every flip), then build.
import type { jsPDF } from "jspdf";
import { getToken } from "../auth/auth";
import { apiFetch } from "./apiFetch";
import { fetchObjectExtended, zipRefs, type ObjectDetail } from "./objectDetail";
import { mediaThumbnailUrl } from "./mediaCrop";
import { selectForHandles, type TemplateRun } from "./citationTemplate";
import {
  buildBibliography,
  fetchBibliographyData,
  type BibliographyData,
  type CitedRecord,
} from "./citationBibliography";
import type { DisplaySettings } from "./displaySettings";
import { articleDoc, footnotesOf, isMarkdownArticle } from "./articleMarkdown";
import { fetchArticleTable, publicTable, tableNote, type ArticleTable } from "./articleTables";
import { TABLE_LANGUAGE } from "./tableCode";
import { cardLines, cardTitle, fetchArticleCard, publicCard, type ArticleCard } from "./articleCards";
import { cssColor, isBibliographyMarker, isSafeExternalUrl, parseCardBlock, parseGrampsLink, parseMapBlock, type PmNode, type StyledText } from "./styledText";
import { BLOG_VIEW, MEDIA_VIEW } from "./views";
import { boxKey, resolveBox, type BoxOwner } from "./mediaBoxes";
import { fetchPostMap, postMapPicture, type PostMapPicture } from "./postMaps";
import { PAPER_SIZES } from "./chartExport/paperSizes";
import { PDF_FONT_FAMILY, pdfFontsCover, registerPdfFonts } from "./chartExport/pdfFonts";
import {
  baselineShift,
  breakLines,
  drawnSize,
  isRightToLeft,
  MM_PER_PT,
  type Line,
  type Measure,
  type Run,
  type RunStyle,
} from "./blogPdfLayout";
import { t } from "../i18n/i18n";

// --- step 1: gather ----------------------------------------------------------

export interface BlogPdfMedia {
  handle: string;
  rect?: number[];
  desc?: string;
  private: boolean;
}

export interface BlogPdfSource {
  handle: string;
  title: string;
  author: string;
  /** Last changed, unix seconds. */
  change?: number;
  /** The post's Source or its Note is marked private. */
  private: boolean;
  /** The post's text, as paragraphs (styledText.ts's ProseMirror shape). */
  doc: PmNode;
  /** The lead image, then the gallery: the Source's own photos. */
  media: BlogPdfMedia[];
  /** Images inside the text: handle -> marked private. Missing: an image
   * this user can't see, or that's gone. */
  inlineMedia: Map<string, boolean>;
  /** The box each cropped picture in the text has now (mediaBoxes.ts's boxKey). */
  inlineBoxes: Map<string, number[]>;
  /** Each place a `{{map place=…}}` names: its name, whether it is private, and its picture (null when it could not be drawn). */
  maps: Map<string, { title: string; private: boolean; picture: PostMapPicture | null }>;
  /** Each person or family a card shows, by handle. */
  cards: Map<string, ArticleCard>;
  /** What each table written as code shows, by its code. */
  tables: Map<string, ArticleTable>;
  /** The Citations and Sources the text links to, in order. */
  cited: CitedRecord[];
  data: BibliographyData;
}

interface RawMediaRef {
  ref: string;
  rect?: number[];
  private?: boolean;
}

/** Each link in the post's text, in reading order. */
function linksIn(doc: PmNode): string[] {
  const out: string[] = [];
  const walk = (node: PmNode) => {
    for (const mark of node.marks ?? []) {
      if (mark.type === "link") out.push(String(mark.attrs?.href ?? ""));
    }
    node.content?.forEach(walk);
  };
  walk(doc);
  return out;
}

function imagesIn(doc: PmNode): string[] {
  const out: string[] = [];
  const walk = (node: PmNode) => {
    if (node.type === "grampsImage") out.push(String(node.attrs?.handle ?? ""));
    node.content?.forEach(walk);
  };
  walk(doc);
  return out.filter(Boolean);
}

/** Each picture placed in the text, with the record whose box it is cropped to, if any. */
export function inlineImagesIn(doc: PmNode): { handle: string; ref?: BoxOwner }[] {
  const out: { handle: string; ref?: BoxOwner }[] = [];
  const walk = (node: PmNode) => {
    if (node.type === "grampsImage" && node.attrs?.handle) {
      out.push({ handle: String(node.attrs.handle), ref: (node.attrs.ref as BoxOwner | null | undefined) ?? undefined });
    }
    node.content?.forEach(walk);
  };
  walk(doc);
  return out;
}

/** The places the text shows maps of. */
export function mapsIn(doc: PmNode): string[] {
  const out = new Set<string>();
  const walk = (node: PmNode) => {
    const block = node.type === "paragraph" ? parseMapBlock(node) : null;
    if (block) out.add(block.place);
    node.content?.forEach(walk);
  };
  walk(doc);
  return [...out];
}

/** The people and families the text shows cards of. */
function cardsIn(doc: PmNode): { type: ArticleCard["type"]; handle: string }[] {
  const out = new Map<string, { type: ArticleCard["type"]; handle: string }>();
  const walk = (node: PmNode) => {
    const block = node.type === "paragraph" ? parseCardBlock(node) : null;
    if (block) out.set(block.handle, block);
    node.content?.forEach(walk);
  };
  walk(doc);
  return [...out.values()];
}

const codeOf = (node: PmNode) => (node.content ?? []).map((n) => n.text ?? "").join("");

/** The code of the tables the text shows. */
function tablesIn(doc: PmNode): string[] {
  const out = new Set<string>();
  const walk = (node: PmNode) => {
    if (node.type === "codeBlock" && node.attrs?.language === TABLE_LANGUAGE) out.add(codeOf(node));
    node.content?.forEach(walk);
  };
  walk(doc);
  return [...out];
}

/** The records the text cites, in order of first mention. */
export function citedRecords(doc: PmNode): CitedRecord[] {
  const seen = new Set<string>();
  const out: CitedRecord[] = [];
  for (const href of linksIn(doc)) {
    const target = parseGrampsLink(href);
    if (!target) continue;
    const objectType = target.objectClass === "Citation" ? "citation" : target.objectClass === "Source" ? "source" : null;
    if (!objectType || seen.has(target.handle)) continue;
    seen.add(target.handle);
    out.push({ objectType, handle: target.handle });
  }
  return out;
}

export function blogSourceFromDetail(
  detail: ObjectDetail,
  data: BibliographyData,
  inlineMedia: Map<string, boolean>,
  inlineBoxes: Map<string, number[]> = new Map(),
  maps: BlogPdfSource["maps"] = new Map(),
  cards: BlogPdfSource["cards"] = new Map(),
  tables: BlogPdfSource["tables"] = new Map(),
): BlogPdfSource {
  const notes = (detail.extended?.notes as { text?: StyledText; private?: boolean }[] | undefined) ?? [];
  const note = notes[0];
  const doc = articleDoc(note?.text?.string ? note.text : null, isMarkdownArticle(detail));
  const media = zipRefs<{ mime?: string; desc?: string; private?: boolean }>(detail.media_list, detail.extended?.media)
    .filter(({ target }) => target?.mime?.startsWith("image/"))
    .map(({ ref, target }) => {
      const raw = ref as unknown as RawMediaRef;
      return { handle: raw.ref, rect: raw.rect, desc: target.desc || undefined, private: Boolean(raw.private || target.private) };
    });
  return {
    handle: detail.handle,
    title: typeof detail.title === "string" ? detail.title : "",
    author: typeof detail.author === "string" ? detail.author : "",
    change: typeof detail.change === "number" ? detail.change : undefined,
    private: Boolean(detail.private || note?.private),
    doc,
    media,
    inlineMedia,
    inlineBoxes,
    maps,
    cards,
    tables,
    cited: citedRecords(doc),
    data,
  };
}

/** Step 1: the post, what it cites, and the privacy of each part. */
export async function gatherBlogPdf(handle: string, signal?: AbortSignal): Promise<BlogPdfSource> {
  const token = await getToken();
  const detail = await fetchObjectExtended(token, BLOG_VIEW, handle);
  const notes = (detail.extended?.notes as { text?: StyledText }[] | undefined) ?? [];
  const doc = articleDoc(notes[0]?.text?.string ? notes[0].text : null, isMarkdownArticle(detail));
  const cited = citedRecords(doc);
  const images = [...new Set(imagesIn(doc))];
  const [data, rawImages] = await Promise.all([
    fetchBibliographyData(
      cited.filter((c) => c.objectType === "citation").map((c) => c.handle),
      signal,
      cited.filter((c) => c.objectType === "source").map((c) => c.handle),
    ),
    selectForHandles(MEDIA_VIEW.endpoint, images, ["mime", "private"], signal),
  ]);
  const inlineMedia = new Map<string, boolean>();
  for (const [h, v] of rawImages) {
    if (String(v.get("mime") ?? "").startsWith("image/")) inlineMedia.set(h, Boolean(v.get("private")));
  }
  const inlineBoxes = new Map<string, number[]>();
  await Promise.all(inlineImagesIn(doc).filter((w) => w.ref).map(async (w) => {
    const rect = await resolveBox(token, w.handle, w.ref!);
    if (rect) inlineBoxes.set(boxKey(w.handle, w.ref!), rect);
  }));
  const maps: BlogPdfSource["maps"] = new Map();
  await Promise.all(mapsIn(doc).map(async (place) => {
    const info = await fetchPostMap(token, place);
    if (info) maps.set(place, { title: info.title, private: info.private, picture: await postMapPicture(info) });
  }));
  const cards: BlogPdfSource["cards"] = new Map();
  await Promise.all(cardsIn(doc).map(async ({ type, handle: record }) => {
    const card = await fetchArticleCard(token, type, record);
    if (card) cards.set(record, card);
  }));
  const tables: BlogPdfSource["tables"] = new Map();
  await Promise.all(tablesIn(doc).map(async (code) => {
    // One that can't be filled in is left out, like a map or card.
    const table = await fetchArticleTable(token, code).catch(() => null);
    if (table) tables.set(code, table);
  }));
  return blogSourceFromDetail(detail, data, inlineMedia, inlineBoxes, maps, cards, tables);
}

// --- step 2: plan ------------------------------------------------------------

export interface BlogPdfOptions {
  /** Keep records marked private. Only offered to users who can see them. */
  includePrivate: boolean;
}

export interface BlogPdfPlan {
  /** Why nothing can be downloaded as the switches stand, or null. */
  blocked: string | null;
  media: BlogPdfMedia[];
  inlineMedia: Set<string>;
  /** The places whose maps are written out. */
  maps: Set<string>;
  /** The cards written out, without what's left out of them. */
  cards: Map<string, ArticleCard>;
  /** The tables written as code, likewise. */
  tables: Map<string, ArticleTable>;
  /** The citations and sources kept; a left-out one gets no mark. */
  data: BibliographyData;
  photosLeftOut: number;
  sourcesLeftOut: number;
  /** Cited records that will be written out. */
  sourcesKept: number;
}

/** Step 2. Left out unless `includePrivate`: photos and citations marked
 * private, and citations of a private source. The post itself being
 * private blocks the download, since its text can't be edited here. */
export function planBlogPdf(source: BlogPdfSource, options: BlogPdfOptions): BlogPdfPlan {
  const keep = options.includePrivate;
  const media = source.media.filter((m) => keep || !m.private);
  const inline = [...source.inlineMedia].filter(([, priv]) => keep || !priv).map(([h]) => h);
  const sources = new Map([...source.data.sources].filter(([, s]) => keep || !s.private));
  const citations = new Map(
    [...source.data.citations].filter(([, c]) => keep || (!c.private && !(c.source && source.data.sources.get(c.source)?.private))),
  );
  const shown = (c: CitedRecord) => (c.objectType === "citation" ? citations.has(c.handle) : sources.has(c.handle));
  const known = (c: CitedRecord) => (c.objectType === "citation" ? source.data.citations.has(c.handle) : source.data.sources.has(c.handle));
  const imagesInText = imagesIn(source.doc).filter((h) => source.inlineMedia.has(h));
  return {
    blocked: source.private && !keep ? t('This post is marked private. Turn on "Include data marked private" to download it.') : null,
    media,
    inlineMedia: new Set(inline),
    maps: new Set([...source.maps].filter(([, m]) => keep || !m.private).map(([h]) => h)),
    cards: new Map([...source.cards].flatMap(([h, card]) => {
      const shown = keep ? card : publicCard(card);
      return shown ? [[h, shown] as const] : [];
    })),
    tables: new Map([...source.tables].map(([key, table]) => [key, keep ? table : publicTable(table)])),
    data: { citations, sources },
    photosLeftOut: source.media.length - media.length + new Set(imagesInText.filter((h) => !inline.includes(h))).size,
    sourcesLeftOut: source.cited.filter((c) => known(c) && !shown(c)).length,
    sourcesKept: source.cited.filter(shown).length,
  };
}

// --- step 3: build -----------------------------------------------------------

export interface LoadedImage {
  data: Uint8Array;
  format: "JPEG" | "PNG";
  width: number;
  height: number;
}

/** Fetches one image (cropped to `rect`), or null when it can't be had. */
export type BlogImageLoader = (handle: string, rect?: number[]) => Promise<LoadedImage | null>;

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

/** The real loader: the server's thumbnail at print size, passed through
 * as-is when it's JPEG or PNG (what jsPDF embeds), else re-encoded. */
export function apiBlogImageLoader(token: string): BlogImageLoader {
  return async (handle, rect) => {
    try {
      const res = await apiFetch(mediaThumbnailUrl(handle, 1600, token, { rect }), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      let data = new Uint8Array(await blob.arrayBuffer());
      let format: LoadedImage["format"] = "JPEG";
      if (isPng(data)) format = "PNG";
      else if (!isJpeg(data)) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0);
        const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
        if (!jpeg) return null;
        data = new Uint8Array(await jpeg.arrayBuffer());
      }
      bitmap.close();
      return { data, format, width, height };
    } catch {
      return null;
    }
  };
}

export type PaperChoice = "A4" | "Letter";

/** Letter where people print on it, A4 everywhere else. */
export function defaultPaper(language = typeof navigator !== "undefined" ? navigator.language : ""): PaperChoice {
  const region = (language.split(/[-_]/)[1] ?? "").toUpperCase();
  return ["US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PR"].includes(region) ? "Letter" : "A4";
}

/** "Grandma's Kitchen" -> "Grandma's Kitchen.pdf", minus characters some
 * file system won't take. */
export function blogPdfFileName(title: string): string {
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return `${safe || "blog post"}.pdf`;
}

const MARGIN = 20;
const BODY_PT = 11;
const NOTE_PT = 9.5;
const TEXT_COLOR = "#222222";
const DIM_COLOR = "#666666";
const LINK_COLOR = "#1c5fb4";
const RULE_COLOR = "#cccccc";
const CODE_COLOR = "#f1f1f1";
const HEADING_PT = [18, 15.5, 13.5, 12, 11, 11];
/** jsPDF's built-in fixed-width font, which has only Western European letters. */
const MONO_FONT = "courier";
const monoCovers = (text: string) => /^[\x20-\x7e\u00a0-\u00ff]*$/.test(text);
/** Pictures of text (scripts the embedded fonts can't draw), pixels per mm. */
const RASTER_PX_PER_MM = 300 / 25.4;
const BROWSER_FONT = `"${PDF_FONT_FAMILY}", "Noto Sans", system-ui, sans-serif`;

function fontStyle(style: RunStyle): string {
  if (style.bold && style.italic) return "bolditalic";
  if (style.bold) return "bold";
  if (style.italic) return "italic";
  return "normal";
}

function hexColor(value: unknown): string | undefined {
  const c = cssColor(value);
  if (!c) return undefined;
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${[...c.slice(1)].map((d) => d + d).join("")}`;
  return /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) : undefined;
}

/** A paragraph's text nodes as runs, with a superscript mark after each
 * span that links to a cited record, and a web link's address after it. A
 * footnote's mark is in brackets ("[1]"), so it isn't taken for a source's. */
export function paragraphRuns(nodes: PmNode[], base: RunStyle, marks: Map<string, string>, footnotes: Map<string, number> = new Map()): Run[] {
  const runs: Run[] = [];
  const hrefOf = (node: PmNode | undefined) => String(node?.marks?.find((m) => m.type === "link")?.attrs?.href ?? "");
  nodes.forEach((node, i) => {
    if (node.type === "footnoteRef") {
      const number = footnotes.get(String(node.attrs?.label ?? ""));
      if (number) runs.push({ text: `[${number}]`, style: { size: base.size, color: base.color, superscript: true } });
      return;
    }
    if (node.type !== "text" || !node.text) return;
    const style: RunStyle = { ...base };
    for (const mark of node.marks ?? []) {
      const value = mark.attrs?.value;
      switch (mark.type) {
        case "bold": style.bold = true; break;
        case "italic": style.italic = true; break;
        case "underline": style.underline = true; break;
        case "strike": style.strike = true; break;
        case "superscript": style.superscript = true; break;
        case "subscript": style.subscript = true; break;
        case "code":
          style.mono = true;
          style.highlight ??= CODE_COLOR;
          break;
        case "fontcolor": style.color = hexColor(value) ?? style.color; break;
        case "highlight": style.highlight = hexColor(value); break;
        case "fontsize": {
          const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
          if (Number.isFinite(n) && n > 0) style.size = Math.min(48, Math.max(6, n));
          break;
        }
      }
    }
    const href = hrefOf(node);
    const external = href && !parseGrampsLink(href) && isSafeExternalUrl(href) ? href.trim() : "";
    if (external) {
      style.link = external;
      style.color = LINK_COLOR;
    }
    runs.push({ text: node.text, style });
    // The end of a link span: the next node links elsewhere (or nowhere).
    if (!href || hrefOf(nodes[i + 1]) === href) return;
    const target = parseGrampsLink(href);
    const mark = target ? marks.get(target.handle) : undefined;
    if (mark) runs.push({ text: mark, style: { size: base.size, color: base.color, superscript: true } });
    if (external && external.replace(/^mailto:/i, "") !== node.text.trim()) {
      const shown = external.replace(/^mailto:/i, "");
      runs.push({ text: ` (${shown})`, style: { size: base.size * 0.9, color: DIM_COLOR, link: external } });
    }
  });
  return runs;
}

function templateRuns(runs: TemplateRun[], size: number): Run[] {
  return runs.map((r) => ({ text: r.text, style: { size, bold: r.bold, italic: r.italic, color: TEXT_COLOR } }));
}

export interface BuildBlogPdfOptions {
  settings: DisplaySettings;
  paper: PaperChoice;
  loadImage: BlogImageLoader;
  /** Embeds the fonts; tests hand in their own. */
  registerFonts?: (doc: jsPDF) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export interface BuiltBlogPdf {
  pdf: Blob;
  fileName: string;
  /** Images that couldn't be fetched or decoded, and so were left out. */
  failedImages: number;
}

/** A table from the tree as one written in the article. */
function tableNode(table: ArticleTable): PmNode {
  const row = (type: string, texts: string[]): PmNode => ({
    type: "tableRow",
    content: texts.map((text) => ({ type, content: [{ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }] })),
  });
  return { type: "table", content: [row("tableHeader", table.columns), ...table.rows.map((r) => row("tableCell", r.cells.map((c) => c.text)))] };
}

/** Step 3: the PDF. */
export async function buildBlogPdf(source: BlogPdfSource, plan: BlogPdfPlan, options: BuildBlogPdfOptions): Promise<BuiltBlogPdf> {
  if (plan.blocked) throw new Error(plan.blocked);
  const { jsPDF } = await import("jspdf");
  const [pageWidth, pageHeight] = PAPER_SIZES[options.paper];
  const doc = new jsPDF({ unit: "mm", format: [pageWidth, pageHeight], orientation: "portrait" });
  await (options.registerFonts ?? ((d) => registerPdfFonts(d, { italic: true })))(doc);
  doc.setProperties({ title: source.title, author: source.author, creator: "Gramps Connect" });

  const bibliography = await buildBibliography(options.settings, source.cited, plan.data, { order: "given" });

  // Images first, so the layout knows their shapes.
  const wanted: { handle: string; rect?: number[] }[] = [
    ...plan.media.map((m) => ({ handle: m.handle, rect: m.rect })),
    ...inlineImagesIn(source.doc)
      .filter((w) => plan.inlineMedia.has(w.handle))
      .map((w) => ({ handle: w.handle, rect: w.ref ? source.inlineBoxes.get(boxKey(w.handle, w.ref)) : undefined })),
    ...[...plan.cards.values()].flatMap((card) => card.people).flatMap((p) => (p.photo ? [{ handle: p.photo.handle, rect: p.photo.rect }] : [])),
  ];
  const images = new Map<string, LoadedImage>();
  let failedImages = 0;
  let done = 0;
  options.onProgress?.(0, wanted.length);
  for (const w of wanted) {
    const key = `${w.handle}:${w.rect?.join(",") ?? ""}`;
    if (!images.has(key)) {
      const img = await options.loadImage(w.handle, w.rect);
      if (img) images.set(key, img);
      else failedImages++;
    }
    options.onProgress?.(++done, wanted.length);
  }
  const imageFor = (handle: string, rect?: number[]) => images.get(`${handle}:${rect?.join(",") ?? ""}`);

  const width = pageWidth - 2 * MARGIN;
  const top = MARGIN;
  const bottom = pageHeight - MARGIN;
  let y = top;

  const setFont = (text: string, style: RunStyle) =>
    doc.setFont(style.mono && monoCovers(text) ? MONO_FONT : PDF_FONT_FAMILY, fontStyle(style));

  const measure: Measure = (text, style) => {
    setFont(text, style);
    doc.setFontSize(drawnSize(style));
    return doc.getTextWidth(text);
  };

  const ensure = (height: number) => {
    if (y + height > bottom && y > top) {
      doc.addPage([pageWidth, pageHeight], "portrait");
      y = top;
    }
  };

  const drawLine = (line: Line, x0: number) => {
    const baseline = y + line.ascent;
    for (const p of line.pieces) {
      const size = drawnSize(p.style);
      const sizeMm = size * MM_PER_PT;
      const x = x0 + p.x;
      if (p.style.highlight) {
        doc.setFillColor(p.style.highlight);
        doc.rect(x, baseline - sizeMm * 0.85, p.width, sizeMm * 1.1, "F");
      }
      if (p.text.trim()) {
        setFont(p.text, p.style);
        doc.setFontSize(size);
        doc.setTextColor(p.style.color ?? TEXT_COLOR);
        doc.text(p.text, x, baseline + baselineShift(p.style));
      }
      if (p.style.underline || p.style.strike) {
        doc.setDrawColor(p.style.color ?? TEXT_COLOR);
        doc.setLineWidth(sizeMm * 0.06);
        if (p.style.underline) doc.line(x, baseline + sizeMm * 0.12, x + p.width, baseline + sizeMm * 0.12);
        if (p.style.strike) doc.line(x, baseline - sizeMm * 0.28, x + p.width, baseline - sizeMm * 0.28);
      }
      if (p.style.link) doc.link(x, baseline - sizeMm * 0.85, p.width, sizeMm * 1.1, { url: p.style.link });
    }
  };

  /** A line ready to draw, with its left edge at x0 and its top at `y`. */
  interface LaidLine {
    height: number;
    width: number;
    draw: (x0: number) => void;
  }

  /** A paragraph in a script the embedded fonts can't draw: a picture of
   * it, drawn by the browser (which has the fonts and does the shaping). */
  const layRaster = (runs: Run[], maxWidth: number, baseSize: number): LaidLine[] => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const cssFont = (style: RunStyle) =>
      `${style.italic ? "italic " : ""}${style.bold ? 700 : 400} ${drawnSize(style) * MM_PER_PT * RASTER_PX_PER_MM}px ${style.mono ? "monospace" : BROWSER_FONT}`;
    const canvasMeasure: Measure = (text, style) => {
      ctx.font = cssFont(style);
      return ctx.measureText(text).width / RASTER_PX_PER_MM;
    };
    const rtl = isRightToLeft(runs.map((r) => r.text).join(""));
    return breakLines(runs, maxWidth, canvasMeasure, baseSize).map((line) => ({
      height: line.height,
      width: rtl ? maxWidth : line.width,
      draw: (x0) => {
        if (!line.pieces.some((p) => p.text.trim())) return;
        canvas.width = Math.ceil(maxWidth * RASTER_PX_PER_MM);
        canvas.height = Math.ceil(line.height * RASTER_PX_PER_MM);
        ctx.textBaseline = "alphabetic";
        const base = line.ascent * RASTER_PX_PER_MM;
        if (rtl) {
          // Right to left: the line as one string, so the browser orders it.
          const style = line.pieces.find((p) => p.text.trim())?.style ?? runs[0]?.style ?? { size: baseSize };
          ctx.direction = "rtl";
          ctx.textAlign = "right";
          ctx.font = cssFont(style);
          ctx.fillStyle = style.color ?? TEXT_COLOR;
          ctx.fillText(line.pieces.map((p) => p.text).join("").trim(), canvas.width, base);
        } else {
          ctx.direction = "ltr";
          ctx.textAlign = "left";
          for (const p of line.pieces) {
            ctx.font = cssFont(p.style);
            ctx.fillStyle = p.style.color ?? TEXT_COLOR;
            ctx.fillText(p.text, p.x * RASTER_PX_PER_MM, base + baselineShift(p.style) * RASTER_PX_PER_MM);
          }
        }
        doc.addImage(canvas.toDataURL("image/png"), "PNG", x0, y, maxWidth, line.height);
      },
    }));
  };

  const layLines = (runs: Run[], baseSize: number, maxWidth: number): LaidLine[] => {
    const text = runs.map((r) => r.text).join("");
    if (!pdfFontsCover(text) && typeof document !== "undefined") return layRaster(runs, maxWidth, baseSize);
    return breakLines(runs, maxWidth, measure, baseSize).map((line) => ({ height: line.height, width: line.width, draw: (x0) => drawLine(line, x0) }));
  };

  const paragraph = (runs: Run[], baseSize: number, x0 = MARGIN, maxWidth = width) => {
    for (const line of layLines(runs, baseSize, maxWidth)) {
      ensure(line.height);
      line.draw(x0);
      y += line.height;
    }
  };

  const image = (img: LoadedImage, maxHeight: number, x0 = MARGIN, maxWidth = width) => {
    let scale = Math.min(maxWidth / img.width, Math.min(maxHeight, bottom - top) / img.height);
    // Shrunk to the rest of the page when that's still a fair size, rather
    // than leaving a gap the height of the photo at the bottom of this one.
    const room = bottom - y;
    if (img.height * scale > room && room >= Math.min(60, (img.height * scale) / 2)) scale = room / img.height;
    const w = img.width * scale;
    const h = img.height * scale;
    ensure(h);
    doc.addImage(img.data, img.format, x0 + (maxWidth - w) / 2, y, w, h);
    y += h;
    return h;
  };

  // Title and byline.
  paragraph([{ text: source.title || t("Blog post"), style: { size: 22, bold: true, color: TEXT_COLOR } }], 22);
  y += 1;
  const byline = [source.author, source.change ? new Date(source.change * 1000).toLocaleDateString() : ""].filter(Boolean).join(" · ");
  if (byline) paragraph([{ text: byline, style: { size: 10.5, color: DIM_COLOR } }], 10.5);
  y += 5;

  // Lead image.
  const [hero, ...gallery] = plan.media;
  const heroImage = hero && imageFor(hero.handle, hero.rect);
  if (heroImage) {
    image(heroImage, 120);
    y += 6;
  }

  let sourcesPlaced = false;
  // The numbered list of sources: where the text puts its marker, else the end.
  const drawSources = () => {
    sourcesPlaced = true;
    if (!bibliography.blocks.length) return;
    y += 6;
    ensure(20);
    doc.setDrawColor("#cccccc");
    doc.setLineWidth(0.3);
    doc.line(MARGIN, y, MARGIN + width, y);
    y += 5;
    paragraph([{ text: t("Sources"), style: { size: 14, bold: true, color: TEXT_COLOR } }], 14);
    y += 1.5;
    const numberWidth = 9;
    const letterWidth = 6;
    for (const block of bibliography.blocks) {
      ensure(NOTE_PT * MM_PER_PT * 2);
      const lineTop = y;
      paragraph([{ text: block.number, style: { size: NOTE_PT, color: TEXT_COLOR } }], NOTE_PT, MARGIN, numberWidth - 2);
      y = lineTop;
      paragraph(templateRuns(block.head, NOTE_PT), NOTE_PT, MARGIN + numberWidth, width - numberWidth);
      for (const sub of block.subs) {
        const subTop = y;
        paragraph([{ text: sub.letter, style: { size: NOTE_PT, color: DIM_COLOR } }], NOTE_PT, MARGIN + numberWidth, letterWidth);
        y = subTop;
        paragraph(templateRuns(sub.line, NOTE_PT), NOTE_PT, MARGIN + numberWidth + letterWidth, width - numberWidth - letterWidth);
      }
      y += 1.5;
    }
  };

  // The text, block by block (articleMarkdown.ts), each within the column
  // (x0, columnWidth) that the list or quotation around it leaves.
  const base: RunStyle = { size: BODY_PT, color: TEXT_COLOR };
  const footnotes = footnotesOf(source.doc);
  const runsOf = (nodes: PmNode[], style: RunStyle) => paragraphRuns(nodes, style, bibliography.marks, footnotes.numbers);

  const pictureOf = (node: PmNode): LoadedImage | undefined => {
    const handle = String(node.attrs?.handle ?? "");
    const ref = node.attrs?.ref as BoxOwner | null | undefined;
    const rect = ref ? source.inlineBoxes.get(boxKey(handle, ref)) : undefined;
    return plan.inlineMedia.has(handle) ? imageFor(handle, rect) : undefined;
  };

  /** A line of text, an inline image splitting it where it stands. */
  const textBlock = (nodes: PmNode[], style: RunStyle, x0: number, columnWidth: number) => {
    let pending: PmNode[] = [];
    let sawImage = false;
    const flush = (force: boolean) => {
      if (pending.length || force) paragraph(runsOf(pending, style), style.size, x0, columnWidth);
      pending = [];
    };
    for (const node of nodes) {
      if (node.type === "hardBreak") {
        flush(true);
        continue;
      }
      if (node.type !== "grampsImage") {
        pending.push(node);
        continue;
      }
      flush(false);
      sawImage = true;
      const img = pictureOf(node);
      if (img) {
        y += 2;
        image(img, 100, x0, columnWidth);
        y += 2;
      }
    }
    flush(!sawImage);
  };

  /** Draws `content` with a bar down its left side, over as many pages as
   * it takes. */
  const withBar = (x: number, content: () => void) => {
    const firstPage = doc.getNumberOfPages();
    const from = y;
    content();
    const lastPage = doc.getNumberOfPages();
    for (let page = firstPage; page <= lastPage; page++) {
      doc.setPage(page);
      doc.setDrawColor(RULE_COLOR);
      doc.setLineWidth(0.8);
      const end = page === lastPage ? y : bottom;
      const start = page === firstPage ? from : top;
      if (end > start) doc.line(x, start, x, end);
    }
  };

  const codeBlock = (text: string, x0: number, columnWidth: number) => {
    const pad = 2;
    const style: RunStyle = { size: 9, color: TEXT_COLOR, mono: true };
    y += 1.5;
    for (const row of text.replace(/\t/g, "    ").split("\n")) {
      // Line breaking drops the spaces a line starts with, so they're an indent.
      const indent = Math.min(measure(" ", style) * (row.length - row.trimStart().length), columnWidth / 2);
      for (const line of layLines([{ text: row.trimStart(), style }], style.size, columnWidth - 2 * pad - indent)) {
        ensure(line.height);
        doc.setFillColor(CODE_COLOR);
        doc.rect(x0, y, columnWidth, line.height + 0.05, "F");
        line.draw(x0 + pad + indent);
        y += line.height;
      }
    }
    y += 1.5;
  };

  const tableBlock = (table: PmNode, x0: number, tableWidth: number) => {
    const pad = 1.6;
    const size = 9.5;
    const rows = (table.content ?? []).map((row) => row.content ?? []);
    const columns = Math.max(...rows.map((r) => r.length));
    /** A cell's lines and pictures, each piece on its own. */
    const pieces = (cell: PmNode | undefined): (Run[] | LoadedImage)[] => {
      const style: RunStyle = { ...base, size, bold: cell?.type === "tableHeader" || undefined };
      const out: (Run[] | LoadedImage)[] = [];
      for (const para of cell?.content ?? []) {
        // Too narrow for a card: just the name.
        const cardOf = parseCardBlock(para);
        if (cardOf) {
          const card = plan.cards.get(cardOf.handle);
          if (card) out.push([{ text: cardTitle(card), style }]);
          continue;
        }
        let pending: PmNode[] = [];
        const flush = () => {
          if (pending.length) out.push(runsOf(pending, style));
          pending = [];
        };
        for (const node of para.content ?? []) {
          if (node.type === "hardBreak") flush();
          else if (node.type === "grampsImage") {
            flush();
            const img = pictureOf(node);
            if (img) out.push(img);
          } else pending.push(node);
        }
        flush();
      }
      return out;
    };
    const cells = rows.map((row) => Array.from({ length: columns }, (_, c) => pieces(row[c])));

    // Columns as wide as their text when that fits; otherwise each gets its
    // longest word and a share of what's left.
    const longest = (runs: Run[], split: RegExp) => Math.max(0, ...runs.flatMap((run) => run.text.split(split).map((part) => measure(part, run.style))));
    const least: number[] = [];
    const most: number[] = [];
    for (let c = 0; c < columns; c++) {
      const all = cells.flatMap((row) => row[c]);
      const words = all.map((p) => (Array.isArray(p) ? longest(p, /\s+/) : 15));
      const whole = all.map((p) => (Array.isArray(p) ? p.reduce((sum, run) => sum + measure(run.text, run.style), 0) : 40));
      least.push(Math.max(6, ...words) + 2 * pad + 0.2);
      most.push(Math.max(least[c], Math.max(0, ...whole) + 2 * pad + 0.2));
    }
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    let widths = most;
    if (sum(most) > tableWidth) {
      let spare = tableWidth - sum(least);
      if (spare <= 0) {
        widths = least.map((w) => (w * tableWidth) / sum(least));
      } else {
        // Those wanting least first, so a short column doesn't wrap to make
        // room for a long one that wraps anyway.
        widths = [...least];
        const order = least.map((_, c) => c).sort((a, b) => most[a] - least[a] - (most[b] - least[b]));
        order.forEach((c, i) => {
          const more = Math.min(most[c] - least[c], spare / (order.length - i));
          widths[c] += more;
          spare -= more;
        });
      }
    }
    const lefts = widths.map((_, c) => x0 + sum(widths.slice(0, c)));

    const laid = cells.map((row) => row.map((cell, c) => cell.flatMap((piece): LaidLine[] => {
      const room = widths[c] - 2 * pad;
      if (Array.isArray(piece)) return layLines(piece, size, room);
      const scale = Math.min(room / piece.width, 40 / piece.height);
      const [w, h] = [piece.width * scale, piece.height * scale];
      return [{ height: h + 1, width: w, draw: (x) => doc.addImage(piece.data, piece.format, x, y + 0.5, w, h) }];
    })));

    /** Draws a row's lines from here down, as many as fit; true when done. */
    const drawPart = (lines: LaidLine[][], head: boolean): boolean => {
      const rowTop = y;
      const room = bottom - rowTop - 2 * pad;
      const part = lines.map((cell) => {
        const fitting: LaidLine[] = [];
        // At least one line on an empty page, so there's always progress.
        while (cell.length && (sum(fitting.map((l) => l.height)) + cell[0].height <= room || (!fitting.length && rowTop <= top + 0.01))) fitting.push(cell.shift()!);
        return fitting;
      });
      const height = Math.max(size * MM_PER_PT * 1.45, ...part.map((cell) => sum(cell.map((l) => l.height)))) + 2 * pad;
      if (head) {
        doc.setFillColor(CODE_COLOR);
        doc.rect(x0, rowTop, sum(widths), height, "F");
      }
      doc.setDrawColor(RULE_COLOR);
      doc.setLineWidth(0.2);
      part.forEach((cell, c) => {
        doc.rect(lefts[c], rowTop, widths[c], height);
        const align = rows[0][c]?.attrs?.align;
        y = rowTop + pad;
        for (const line of cell) {
          const slack = Math.max(0, widths[c] - 2 * pad - line.width);
          line.draw(lefts[c] + pad + (align === "right" ? slack : align === "center" ? slack / 2 : 0));
          y += line.height;
        }
        doc.setDrawColor(RULE_COLOR);
        doc.setLineWidth(0.2);
      });
      y = rowTop + height;
      return lines.every((cell) => !cell.length);
    };
    const heightOf = (row: LaidLine[][]) => Math.max(size * MM_PER_PT * 1.45, ...row.map((cell) => sum(cell.map((l) => l.height)))) + 2 * pad;
    const headHeight = heightOf(laid[0]);
    // The heading row is repeated on each page, unless it's a page itself.
    const repeat = headHeight < (bottom - top) / 3;
    const newPage = (r: number) => {
      doc.addPage([pageWidth, pageHeight], "portrait");
      y = top;
      if (r > 0 && repeat) drawPart(laid[0].map((cell) => [...cell]), true);
    };

    y += 2;
    laid.forEach((row, r) => {
      const height = heightOf(row) + (r === 0 && laid[1] ? Math.min(heightOf(laid[1]), 20) : 0);
      const pageRoom = bottom - top - (r > 0 && repeat ? headHeight : 0);
      // Kept whole on the next page if it fits there, else split.
      if (y + height > bottom && y > top && (height <= pageRoom || bottom - y < 15)) newPage(r);
      const rest = row.map((cell) => [...cell]);
      while (!drawPart(rest, r === 0)) newPage(r);
    });
    y += 2;
  };

  /** The photo, or both partners', beside the name and dates, in a frame. */
  const cardBlock = (card: ArticleCard, x0: number, columnWidth: number) => {
    const pad = 3;
    const cardWidth = Math.min(columnWidth, 120);
    const photos = card.people.flatMap((p) => {
      const img = p.photo && imageFor(p.photo.handle, p.photo.rect);
      if (!img) return [];
      const scale = Math.min(20 / img.width, 24 / img.height);
      return [{ img, w: img.width * scale, h: img.height * scale }];
    });
    const textLeft = pad + photos.reduce((sum, p) => sum + p.w + pad, 0);
    const lines = [
      ...layLines([{ text: cardTitle(card), style: { ...base, bold: true } }], base.size, cardWidth - textLeft - pad),
      ...cardLines(card).flatMap((text) => layLines([{ text, style: { size: 9, color: DIM_COLOR } }], 9, cardWidth - textLeft - pad)),
    ];
    const height = Math.max(lines.reduce((sum, l) => sum + l.height, 0), ...photos.map((p) => p.h)) + 2 * pad;
    y += 2;
    ensure(height);
    const cardTop = y;
    doc.setDrawColor(RULE_COLOR);
    doc.setLineWidth(0.2);
    doc.rect(x0, cardTop, cardWidth, height);
    let x = x0 + pad;
    for (const { img, w, h } of photos) {
      doc.addImage(img.data, img.format, x, cardTop + pad, w, h);
      x += w + pad;
    }
    y = cardTop + pad;
    for (const line of lines) {
      line.draw(x0 + textLeft);
      y += line.height;
    }
    y = cardTop + height + 2;
  };

  const blocks = (content: PmNode[] | undefined, x0: number, columnWidth: number) => {
    for (const node of content ?? []) {
      switch (node.type) {
        case "paragraph": {
          if (isBibliographyMarker(node)) {
            drawSources();
            break;
          }
          const mapBlock = parseMapBlock(node);
          if (mapBlock) {
            const shown = plan.maps.has(mapBlock.place) ? source.maps.get(mapBlock.place) : undefined;
            if (shown?.picture) {
              y += 2;
              image(shown.picture, 90, x0, columnWidth);
              if (shown.title) paragraph([{ text: shown.title, style: { size: 9, color: DIM_COLOR } }], 9, x0, columnWidth);
              y += 2;
            }
            break;
          }
          const cardOf = parseCardBlock(node);
          if (cardOf) {
            const card = plan.cards.get(cardOf.handle);
            if (card) cardBlock(card, x0, columnWidth);
            break;
          }
          textBlock(node.content ?? [], base, x0, columnWidth);
          break;
        }
        case "heading": {
          const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
          const size = HEADING_PT[level - 1];
          if (y > top) y += size * MM_PER_PT * 0.8;
          // Not left alone at the bottom of a page.
          ensure(size * MM_PER_PT * 1.45 + BODY_PT * MM_PER_PT * 4);
          textBlock(node.content ?? [], { size, bold: true, italic: level === 6 || undefined, color: TEXT_COLOR }, x0, columnWidth);
          y += 1;
          break;
        }
        case "caption":
          textBlock(node.content ?? [], { size: 9, color: DIM_COLOR }, x0, columnWidth);
          y += 2;
          break;
        case "horizontalRule":
          y += 4;
          ensure(1);
          doc.setDrawColor(RULE_COLOR);
          doc.setLineWidth(0.3);
          doc.line(x0, y, x0 + columnWidth, y);
          y += 4;
          break;
        case "blockquote":
          y += 1.5;
          ensure(BODY_PT * MM_PER_PT * 1.45);
          withBar(x0 + 0.8, () => blocks(node.content, x0 + 5, columnWidth - 5));
          y += 1.5;
          break;
        case "bulletList":
        case "orderedList":
        case "taskList":
          list(node, x0, columnWidth);
          break;
        case "codeBlock": {
          if (node.attrs?.language !== TABLE_LANGUAGE) {
            codeBlock(codeOf(node), x0, columnWidth);
            break;
          }
          const table = plan.tables.get(codeOf(node));
          if (table) {
            tableBlock(tableNode(table), x0, columnWidth);
            const note = tableNote(table);
            if (note) paragraph([{ text: note, style: { size: 9, color: DIM_COLOR } }], 9, x0, columnWidth);
            y += 1;
          }
          break;
        }
        case "table":
          tableBlock(node, x0, columnWidth);
          break;
        // Written together after the text.
        case "footnoteDef":
          break;
        default:
          blocks(node.content, x0, columnWidth);
      }
    }
  };

  const list = (node: PmNode, x0: number, columnWidth: number) => {
    const items = node.content ?? [];
    const start = Number(node.attrs?.start ?? 1);
    const markOf = (i: number) => (node.type === "orderedList" ? `${start + i}.` : "•");
    const indent = Math.max(6, measure(markOf(items.length - 1), base) + 2);
    items.forEach((item, i) => {
      const lineHeight = BODY_PT * MM_PER_PT * 1.45;
      ensure(lineHeight);
      if (node.type === "taskList") {
        const side = 3;
        const boxTop = y + (lineHeight - side) / 2;
        doc.setDrawColor(DIM_COLOR);
        doc.setLineWidth(0.25);
        doc.rect(x0 + 0.5, boxTop, side, side);
        if (item.attrs?.checked) {
          doc.setLineWidth(0.5);
          doc.line(x0 + 1.1, boxTop + 1.6, x0 + 1.8, boxTop + 2.3);
          doc.line(x0 + 1.8, boxTop + 2.3, x0 + 3, boxTop + 0.7);
        }
      } else {
        const itemTop = y;
        paragraph([{ text: markOf(i), style: base }], BODY_PT, x0, indent);
        y = itemTop;
      }
      blocks(item.content, x0 + indent, columnWidth - indent);
    });
  };

  const hasContent = (node: PmNode): boolean =>
    node.type === "grampsImage" || node.type === "horizontalRule" || !!node.text?.trim() || (node.content ?? []).some(hasContent);
  if (!hasContent(source.doc)) {
    paragraph([{ text: t("This post has no content yet."), style: { ...base, italic: true, color: DIM_COLOR } }], BODY_PT);
  } else {
    blocks(source.doc.content, MARGIN, width);
  }

  // Footnotes, apart from the numbered sources.
  if (footnotes.notes.length) {
    y += 5;
    ensure(12);
    doc.setDrawColor(RULE_COLOR);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, y, MARGIN + 40, y);
    y += 2;
    const numberWidth = 9;
    for (const note of footnotes.notes) {
      ensure(NOTE_PT * MM_PER_PT * 1.45);
      const noteTop = y;
      paragraph([{ text: `[${note.number}]`, style: { size: NOTE_PT, color: TEXT_COLOR } }], NOTE_PT, MARGIN, numberWidth);
      y = noteTop;
      textBlock(note.content, { size: NOTE_PT, color: TEXT_COLOR }, MARGIN + numberWidth, width - numberWidth);
      y += 0.8;
    }
  }

  // Gallery: two across, each with its description.
  const galleryImages = gallery
    .map((m) => ({ m, img: imageFor(m.handle, m.rect) }))
    .filter((g): g is { m: BlogPdfMedia; img: LoadedImage } => !!g.img);
  if (galleryImages.length) {
    y += 6;
    const gap = 6;
    const cell = (width - gap) / 2;
    for (let i = 0; i < galleryImages.length; i += 2) {
      const row = galleryImages.slice(i, i + 2);
      const heights = row.map(({ img }) => Math.min(cell / img.width, 75 / img.height) * img.height);
      const rowHeight = Math.max(...heights);
      ensure(rowHeight + (row.some(({ m }) => m.desc) ? 20 : 4));
      const rowTop = y;
      let rowBottom = rowTop;
      row.forEach(({ m, img }, j) => {
        y = rowTop;
        const x0 = MARGIN + j * (cell + gap);
        image(img, 75, x0, cell);
        y = rowTop + rowHeight + 1.5;
        if (m.desc) paragraph([{ text: m.desc, style: { size: 9, color: DIM_COLOR } }], 9, x0, cell);
        rowBottom = Math.max(rowBottom, y);
      });
      y = rowBottom + 4;
    }
  }

  // Sources, unless the text has already placed them.
  if (!sourcesPlaced) drawSources();

  // Page numbers, once the count is known.
  const pages = doc.getNumberOfPages();
  if (pages > 1) {
    doc.setFont(PDF_FONT_FAMILY, "normal");
    doc.setFontSize(9);
    doc.setTextColor(DIM_COLOR);
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.text(`${i} / ${pages}`, pageWidth / 2, pageHeight - MARGIN / 2, { align: "center" });
    }
  }

  return { pdf: doc.output("blob"), fileName: blogPdfFileName(source.title), failedImages };
}
