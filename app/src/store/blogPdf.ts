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
import { cssColor, isBibliographyMarker, isSafeExternalUrl, parseGrampsLink, parseMapBlock, styledTextToDoc, type PmNode, type StyledText } from "./styledText";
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
  for (const para of doc.content ?? []) {
    const block = parseMapBlock(para);
    if (block) out.add(block.place);
  }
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
): BlogPdfSource {
  const notes = (detail.extended?.notes as { text?: StyledText; private?: boolean }[] | undefined) ?? [];
  const note = notes[0];
  const doc = styledTextToDoc(note?.text?.string ? note.text : null);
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
    cited: citedRecords(doc),
    data,
  };
}

/** Step 1: the post, what it cites, and the privacy of each part. */
export async function gatherBlogPdf(handle: string, signal?: AbortSignal): Promise<BlogPdfSource> {
  const token = await getToken();
  const detail = await fetchObjectExtended(token, BLOG_VIEW, handle);
  const notes = (detail.extended?.notes as { text?: StyledText }[] | undefined) ?? [];
  const doc = styledTextToDoc(notes[0]?.text?.string ? notes[0].text : null);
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
  return blogSourceFromDetail(detail, data, inlineMedia, inlineBoxes, maps);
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
 * span that links to a cited record, and a web link's address after it. */
export function paragraphRuns(nodes: PmNode[], base: RunStyle, marks: Map<string, string>): Run[] {
  const runs: Run[] = [];
  const hrefOf = (node: PmNode | undefined) => String(node?.marks?.find((m) => m.type === "link")?.attrs?.href ?? "");
  nodes.forEach((node, i) => {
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

  const measure: Measure = (text, style) => {
    doc.setFont(PDF_FONT_FAMILY, fontStyle(style));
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
        doc.setFont(PDF_FONT_FAMILY, fontStyle(p.style));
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

  /** A paragraph in a script the embedded fonts can't draw: a picture of
   * it, drawn by the browser (which has the fonts and does the shaping). */
  const rasterParagraph = (runs: Run[], x0: number, maxWidth: number, baseSize: number) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const cssFont = (style: RunStyle) =>
      `${style.italic ? "italic " : ""}${style.bold ? 700 : 400} ${drawnSize(style) * MM_PER_PT * RASTER_PX_PER_MM}px ${BROWSER_FONT}`;
    const canvasMeasure: Measure = (text, style) => {
      ctx.font = cssFont(style);
      return ctx.measureText(text).width / RASTER_PX_PER_MM;
    };
    const lines = breakLines(runs, maxWidth, canvasMeasure, baseSize);
    const rtl = isRightToLeft(runs.map((r) => r.text).join(""));
    for (const line of lines) {
      ensure(line.height);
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
      if (line.pieces.some((p) => p.text.trim())) {
        doc.addImage(canvas.toDataURL("image/png"), "PNG", x0, y, maxWidth, line.height);
      }
      y += line.height;
    }
  };

  const paragraph = (runs: Run[], baseSize: number, x0 = MARGIN, maxWidth = width) => {
    const text = runs.map((r) => r.text).join("");
    if (!pdfFontsCover(text) && typeof document !== "undefined") {
      rasterParagraph(runs, x0, maxWidth, baseSize);
      return;
    }
    for (const line of breakLines(runs, maxWidth, measure, baseSize)) {
      ensure(line.height);
      drawLine(line, x0);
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

  // The text, an inline image splitting its paragraph where it stands.
  const base: RunStyle = { size: BODY_PT, color: TEXT_COLOR };
  const paragraphs = source.doc.content ?? [];
  const empty = paragraphs.every((p) => !(p.content ?? []).some((n) => n.type === "grampsImage" || n.text?.trim()));
  if (empty) {
    paragraph([{ text: t("This post has no content yet."), style: { ...base, italic: true, color: DIM_COLOR } }], BODY_PT);
  } else {
    for (const para of paragraphs) {
      if (isBibliographyMarker(para)) {
        drawSources();
        continue;
      }
      const mapBlock = parseMapBlock(para);
      if (mapBlock) {
        const shown = plan.maps.has(mapBlock.place) ? source.maps.get(mapBlock.place) : undefined;
        if (shown?.picture) {
          y += 2;
          image(shown.picture, 90);
          if (shown.title) paragraph([{ text: shown.title, style: { size: 9, color: DIM_COLOR } }], 9);
          y += 2;
        }
        continue;
      }
      let pending: PmNode[] = [];
      let sawImage = false;
      const flush = (force: boolean) => {
        if (pending.length || force) paragraph(paragraphRuns(pending, base, bibliography.marks), BODY_PT);
        pending = [];
      };
      for (const node of para.content ?? []) {
        if (node.type !== "grampsImage") {
          pending.push(node);
          continue;
        }
        flush(false);
        sawImage = true;
        const handle = String(node.attrs?.handle ?? "");
        const ref = node.attrs?.ref as BoxOwner | null | undefined;
        const rect = ref ? source.inlineBoxes.get(boxKey(handle, ref)) : undefined;
        const img = plan.inlineMedia.has(handle) ? imageFor(handle, rect) : undefined;
        if (img) {
          y += 2;
          image(img, 100);
          y += 2;
        }
      }
      flush(!sawImage);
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
