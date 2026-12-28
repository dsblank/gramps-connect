// An article's text: Markdown blocks inside a Gramps StyledText.
//
// A Gramps note can store bold, italic, colors and links, but has no way to
// say "this line is a heading". So an article keeps its *blocks* as Markdown
// signs at the start of a line ("## Childhood", "- item", "> quote",
// "| a | b |"), while everything *inside* a line stays Gramps formatting:
// record links are real link tags, so they still count as references and
// follow a merge. Gramps desktop and Gramps Web show the signs as text.
//
// Three forms, converted here:
//   StyledText  <->  lines (styledText.ts's one-paragraph-a-line doc)  <->
//   the article document (headings, lists, tables...), which the editor
//   (noteExtensions.tsx), the reading view (ArticleText.tsx) and the PDF
//   (blogPdf.ts) all work with.
//
// A line that only looks like a block ("1850. Moved to Vienna") is kept as
// text by a backslash ("1850\. Moved"), added and removed here. Which
// articles are written this way is marked on the Source (MARKDOWN_ATTRIBUTE):
// older ones are plain lines, and stay so until they're next saved.
//
// Beyond the Markdown everyone knows: ": text" is a caption (Pandoc's sign
// for it) and "[^1]" a footnote, with its text in a "[^1]: ..." line.
import { IMAGE_PLACEHOLDER, docToStyledText, styledTextToDoc, type PmMark, type PmNode, type StyledText } from "./styledText";

/** The Source attribute that says an article's text is Markdown. */
export const MARKDOWN_ATTRIBUTE = "Markdown";

/** Gramps has no "code" formatting, but it has fonts: inline code is text in
 * this one, so it looks right in Gramps desktop too. */
const CODE_FONT = "Monospace";

interface AttributeLike {
  type?: unknown;
}

export function isMarkdownArticle(source: object | null | undefined): boolean {
  const list = (source as { attribute_list?: unknown } | null | undefined)?.attribute_list;
  return Array.isArray(list) && list.some((a: AttributeLike) => {
    const type = a?.type as { string?: unknown } | string | undefined;
    return (typeof type === "string" ? type : type?.string) === MARKDOWN_ATTRIBUTE;
  });
}

/** `list` with the mark that the text is Markdown, once. */
export function withMarkdownAttribute(list: unknown): unknown[] {
  const attributes = Array.isArray(list) ? list : [];
  if (isMarkdownArticle({ attribute_list: attributes })) return attributes;
  return [...attributes, { _class: "SrcAttribute", type: MARKDOWN_ATTRIBUTE, value: "1", private: false }];
}

// --- lines of inline nodes -----------------------------------------------------

/** One line: text nodes and pictures, as in a styledText.ts paragraph. */
type Line = PmNode[];

const plain = (text: string): PmNode => ({ type: "text", text });

/** The line's characters; a picture is one, so offsets into this string are
 * offsets into the line. */
function lineText(line: Line): string {
  return line.map((n) => (n.type === "text" ? n.text ?? "" : IMAGE_PLACEHOLDER)).join("");
}

function withText(node: PmNode, text: string): PmNode {
  return node.marks?.length ? { type: "text", text, marks: node.marks } : { type: "text", text };
}

function slice(line: Line, from: number, to = Infinity): Line {
  const out: Line = [];
  let pos = 0;
  for (const node of line) {
    const length = node.type === "text" ? (node.text ?? "").length : 1;
    const start = Math.max(from - pos, 0);
    const end = Math.min(to - pos, length);
    if (start < end) out.push(node.type === "text" ? withText(node, node.text!.slice(start, end)) : node);
    pos += length;
  }
  return out;
}

/** Joins neighbors with the same formatting, as ProseMirror does. */
function merged(line: Line): Line {
  const out: Line = [];
  for (const node of line) {
    if (node.type === "text" && !node.text) continue;
    const last = out[out.length - 1];
    if (last && last.type === "text" && node.type === "text" && JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])) {
      out[out.length - 1] = withText(last, `${last.text}${node.text}`);
    } else {
      out.push(node);
    }
  }
  return out;
}

const insert = (line: Line, at: number, text: string): Line => [...slice(line, 0, at), plain(text), ...slice(line, at)];
const remove = (line: Line, at: number): Line => [...slice(line, 0, at), ...slice(line, at + 1)];

// --- escaping --------------------------------------------------------------------

// What starts a block, after any backslashes. Each pattern's first group is
// what comes before the backslash. Wider than what the reader below accepts,
// never narrower: an unneeded backslash is removed again on reading.
const SIGNS = String.raw`#{1,6} |>|- |-{3,}\s*$|\||${"`"}{3}|~{3}|: |\[[ xX]\] `;
const ESCAPABLE = [
  // A paragraph right after a list that starts with spaces: it would join
  // the list. First, since such a line can match the others as well.
  { bare: /^()\\*\s/, escaped: /^()\\\\*\s/, afterListOnly: true },
  { bare: new RegExp(String.raw`^(\s*)\\*(?:${SIGNS})`), escaped: new RegExp(String.raw`^(\s*)\\\\*(?:${SIGNS})`) },
  { bare: /^(\s*\d{1,9})\\*[.)] /, escaped: /^(\s*\d{1,9})\\\\*[.)] / },
  { bare: /^(\[\^[^\][\s]+\])\\*: /, escaped: /^(\[\^[^\][\s]+\])\\\\*: / },
];

function escapeLine(line: Line, afterList: boolean): Line {
  const text = lineText(line);
  for (const rule of ESCAPABLE) {
    const m = rule.escaped.exec(text) ?? (!rule.afterListOnly || afterList ? rule.bare.exec(text) : null);
    if (m) return insert(line, m[1].length, "\\");
  }
  return line;
}

function unescapeLine(line: Line): Line {
  const text = lineText(line);
  for (const rule of ESCAPABLE) {
    const m = rule.escaped.exec(text);
    if (m) return remove(line, m[1].length);
  }
  return line;
}

const FOOTNOTE_REF = /(\\*)\[\^([^\][\s]+)\]/g;

// --- inline content ----------------------------------------------------------------

const toStoredMark = (mark: PmMark): PmMark => (mark.type === "code" ? { type: "fontface", attrs: { value: CODE_FONT } } : mark);
const toArticleMark = (mark: PmMark): PmMark =>
  mark.type === "fontface" && String(mark.attrs?.value ?? "").toLowerCase() === CODE_FONT.toLowerCase() ? { type: "code" } : mark;

function mapMarks(node: PmNode, map: (mark: PmMark) => PmMark): PmNode {
  return node.marks?.length ? { ...node, marks: node.marks.map(map) } : node;
}

/** Text that reads as a footnote mark, kept as text: an odd number of
 * backslashes in front (n before it become 2n + 1). */
function escapeFootnotes(line: Line, beforeMark: boolean): Line {
  const text = lineText(line);
  let out = line;
  const at: [number, number][] = [];
  for (const m of text.matchAll(FOOTNOTE_REF)) at.push([m.index!, m[1].length + 1]);
  // Backslashes right before a real mark are doubled, so they stay even.
  const tail = beforeMark ? /\\+$/.exec(text) : null;
  if (tail) at.push([tail.index, tail[0].length]);
  for (const [index, count] of at.reverse()) out = insert(out, index, "\\".repeat(count));
  return out;
}

/** Inline content as stored lines: one, or more where it has line breaks. */
function inlineLines(content: PmNode[] | undefined): Line[] {
  const lines: Line[] = [];
  let line: Line = [];
  let run: Line = [];
  const endRun = (beforeMark: boolean) => {
    line.push(...escapeFootnotes(run, beforeMark));
    run = [];
  };
  for (const node of content ?? []) {
    if (node.type === "footnoteRef") {
      endRun(true);
      line.push(plain(`[^${String(node.attrs?.label ?? "")}]`));
    } else if (node.type === "hardBreak") {
      endRun(false);
      lines.push(line);
      line = [];
    } else {
      run.push(mapMarks(node, toStoredMark));
    }
  }
  endRun(false);
  lines.push(line);
  return lines;
}

const joinedLine = (content: PmNode[] | undefined): Line =>
  inlineLines(content).flatMap((line, i) => (i ? [plain(" "), ...line] : line));

/** A stored line's own text as inline content. */
function readInline(line: Line): PmNode[] {
  const text = lineText(line);
  const out: PmNode[] = [];
  let pos = 0;
  for (const m of text.matchAll(FOOTNOTE_REF)) {
    const slashes = m[1].length;
    // The added backslashes are the first ones; the rest keep their formatting.
    out.push(...slice(line, pos, m.index!), ...slice(line, m.index! + Math.ceil(slashes / 2), m.index! + slashes));
    pos = m.index! + slashes;
    if (slashes % 2 === 0) {
      out.push({ type: "footnoteRef", attrs: { label: m[2] } });
      pos = m.index! + m[0].length;
    }
  }
  out.push(...slice(line, pos));
  return merged(out.map((n) => mapMarks(n, toArticleMark)));
}

function block(type: string, content: PmNode[], attrs?: Record<string, unknown>): PmNode {
  return { type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
}

// --- article document -> lines -------------------------------------------------------

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
/** Two of these in a row would be read back as one. */
const JOINING = new Set([...LISTS, "blockquote", "table"]);

function prefixed(lines: Line[], first: string, rest: string): Line[] {
  return lines.map((line, i) => [plain(i ? rest : first), ...line]);
}

function cellLine(cell: PmNode): Line {
  const parts = (cell.content ?? []).flatMap((para) => inlineLines(para.content));
  return parts.flatMap((part, i) => {
    const escaped = part.map((n) => (n.type === "text" ? withText(n, n.text!.replace(/\\|\||<(?=br>)/g, "\\$&")) : n));
    return i ? [plain("<br>"), ...escaped] : escaped;
  });
}

const ALIGN_SIGN: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };

function tableLines(table: PmNode): Line[] {
  const rows = (table.content ?? []).map((row) => row.content ?? []);
  const columns = Math.max(1, ...rows.map((r) => r.length));
  const out = rows.map((row) => {
    const line: Line = [plain("|")];
    for (let c = 0; c < columns; c++) line.push(plain(" "), ...(row[c] ? cellLine(row[c]) : []), plain(" |"));
    return line;
  });
  const signs = Array.from({ length: columns }, (_, c) => ALIGN_SIGN[String(rows[0]?.[c]?.attrs?.align ?? "")] ?? "---");
  out.splice(1, 0, [plain(`| ${signs.join(" | ")} |`)]);
  return out;
}

function codeLines(node: PmNode): Line[] {
  const text = (node.content ?? []).map((n) => n.text ?? "").join("");
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return [[plain(fence + String(node.attrs?.language ?? "").replace(/[`\n]/g, ""))], ...text.split("\n").map((l) => (l ? [plain(l)] : [])), [plain(fence)]];
}

function listLines(list: PmNode): Line[] {
  const start = Number(list.attrs?.start ?? 1) || 0;
  return (list.content ?? []).flatMap((item, i) => {
    const marker = list.type === "orderedList" ? `${start + i}. ` : "- ";
    const box = list.type === "taskList" ? (item.attrs?.checked ? "[x] " : "[ ] ") : "";
    return prefixed(blockLines(item.content ?? []), marker + box, " ".repeat(marker.length));
  });
}

function blockLines(blocks: PmNode[]): Line[] {
  const out: Line[] = [];
  let previous: string | null = null;
  for (const node of blocks) {
    if (previous && JOINING.has(node.type) && node.type === previous) out.push([]);
    switch (node.type) {
      case "paragraph":
        inlineLines(node.content).forEach((line, i) => out.push(escapeLine(line, i === 0 && LISTS.has(previous ?? ""))));
        break;
      case "heading":
        out.push([plain(`${"#".repeat(Number(node.attrs?.level ?? 1))} `), ...joinedLine(node.content)]);
        break;
      case "caption":
        out.push([plain(": "), ...joinedLine(node.content)]);
        break;
      case "footnoteDef":
        out.push([plain(`[^${String(node.attrs?.label ?? "")}]: `), ...joinedLine(node.content)]);
        break;
      case "horizontalRule":
        out.push([plain("---")]);
        break;
      case "blockquote":
        out.push(...prefixed(blockLines(node.content ?? []), "> ", "> "));
        break;
      case "codeBlock":
        out.push(...codeLines(node));
        break;
      case "table":
        out.push(...tableLines(node));
        break;
      default:
        if (LISTS.has(node.type)) out.push(...listLines(node));
        else out.push(...blockLines(node.content ?? []));
    }
    previous = node.type;
  }
  return out;
}

/** The article document -> the StyledText that's stored. */
export function docToArticleText(doc: PmNode): StyledText {
  const lines = blockLines(doc.content ?? []);
  return docToStyledText({ type: "doc", content: lines.map((line) => block("paragraph", merged(line))) });
}

// --- lines -> article document -------------------------------------------------------

const HEADING = /^ {0,3}(#{1,6}) /;
const RULE = /^ {0,3}-{3,}\s*$/;
const QUOTE = /^ {0,3}> ?/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;
const BULLET = /^( {0,3}- )(\[[ xX]\] )?/;
const ORDERED = /^ {0,3}(\d{1,9})[.)] /;
const CAPTION = /^ {0,3}: /;
const FOOTNOTE_DEF = /^\[\^([^\][\s]+)\]: /;
const TABLE_ROW = /^ {0,3}\|/;
const TABLE_SIGNS = /^ {0,3}\|(?:\s*:?-+:?\s*\|)+\s*$/;

/** A table row's cells: split at each "|" that isn't escaped. */
function rowCells(line: Line): PmNode[][] {
  const text = lineText(line);
  const cells: PmNode[][] = [];
  let cell: Line = [];
  let parts: Line[] = [];
  let open = false;
  const endPart = () => {
    parts.push(cell);
    cell = [];
  };
  const endCell = () => {
    endPart();
    const content = parts.flatMap((part, i) => {
      const t = lineText(part);
      const from = i === 0 ? t.length - t.trimStart().length : 0;
      const to = i === parts.length - 1 ? t.trimEnd().length : t.length;
      const inline = readInline(merged(slice(part, from, Math.max(from, to))));
      return i ? [{ type: "hardBreak" }, ...inline] : inline;
    });
    cells.push(content);
    parts = [];
  };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i++;
      cell.push(...slice(line, i, i + 1));
    } else if (text[i] === "|") {
      if (open) endCell();
      open = true;
      cell = [];
    } else if (text.startsWith("<br>", i)) {
      endPart();
      i += 3;
    } else if (open) {
      cell.push(...slice(line, i, i + 1));
    }
  }
  if (lineText(cell).trim() || parts.length) endCell();
  return cells;
}

function readTable(rows: Line[]): PmNode {
  const signs = lineText(rows[1]).trim().slice(1, -1).split("|").map((s) => s.trim());
  const align = signs.map((s) => (s.startsWith(":") ? (s.endsWith(":") && s.length > 1 ? "center" : "left") : s.endsWith(":") ? "right" : null));
  const body = [rows[0], ...rows.slice(2)].map(rowCells);
  const columns = Math.max(signs.length, ...body.map((r) => r.length));
  return block("table", body.map((cells, r) => block("tableRow", Array.from({ length: columns }, (_, c) => ({
    type: r === 0 ? "tableHeader" : "tableCell",
    ...(align[c] ? { attrs: { align: align[c] } } : {}),
    content: [block("paragraph", cells[c] ?? [])],
  })))));
}

function readBlocks(lines: Line[]): PmNode[] {
  const out: PmNode[] = [];
  const texts = lines.map(lineText);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const text = texts[i];
    let m: RegExpExecArray | null;

    if ((m = FENCE.exec(text))) {
      const close = new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}\\s*$`);
      const end = texts.findIndex((l, j) => j > i && close.test(l));
      if (end > 0) {
        const code = texts.slice(i + 1, end).join("\n");
        out.push(block("codeBlock", code ? [plain(code)] : [], { language: m[2].trim() || null }));
        i = end + 1;
        continue;
      }
    }
    if ((m = HEADING.exec(text))) {
      out.push(block("heading", readInline(slice(line, m[0].length)), { level: m[1].length }));
      i++;
      continue;
    }
    if (RULE.test(text)) {
      out.push({ type: "horizontalRule" });
      i++;
      continue;
    }
    if (QUOTE.test(text)) {
      const inner: Line[] = [];
      for (; i < lines.length && (m = QUOTE.exec(texts[i])); i++) inner.push(slice(lines[i], m[0].length));
      out.push(block("blockquote", readBlocks(inner)));
      continue;
    }
    const kind = listKind(text);
    if (kind) {
      const start = Number(ORDERED.exec(text)?.[1] ?? 1);
      const items: PmNode[] = [];
      while (i < lines.length && listKind(texts[i]) === kind) {
        const bullet = BULLET.exec(texts[i]);
        const sign = (kind === "orderedList" ? ORDERED.exec(texts[i])![0] : kind === "taskList" ? bullet![0] : bullet![1]).length;
        const indent = " ".repeat(kind === "orderedList" ? sign : bullet![1].length);
        const inner = [slice(lines[i], sign)];
        for (i++; i < lines.length && texts[i].startsWith(indent); i++) inner.push(slice(lines[i], indent.length));
        const content = readBlocks(inner);
        // An item starts with a line of text, even when it's written "- # x".
        if (content[0]?.type !== "paragraph") content.unshift({ type: "paragraph" });
        items.push(kind === "taskList"
          ? block("taskItem", content, { checked: /x/i.test(bullet![2]) })
          : block("listItem", content));
      }
      out.push(block(kind, items, kind === "orderedList" ? { start } : undefined));
      continue;
    }
    if (TABLE_ROW.test(text) && TABLE_SIGNS.test(texts[i + 1] ?? "")) {
      const from = i;
      while (i < lines.length && (i < from + 2 || TABLE_ROW.test(texts[i]))) i++;
      out.push(readTable(lines.slice(from, i)));
      continue;
    }
    if ((m = FOOTNOTE_DEF.exec(text))) {
      out.push(block("footnoteDef", readInline(slice(line, m[0].length)), { label: m[1] }));
      i++;
      continue;
    }
    if ((m = CAPTION.exec(text))) {
      out.push(block("caption", readInline(slice(line, m[0].length))));
      i++;
      continue;
    }
    out.push(block("paragraph", readInline(unescapeLine(line))));
    i++;
  }
  return out;
}

function listKind(text: string): "bulletList" | "taskList" | "orderedList" | null {
  const bullet = BULLET.exec(text);
  if (bullet) return bullet[2] ? "taskList" : "bulletList";
  return ORDERED.test(text) ? "orderedList" : null;
}

/** The stored StyledText of a Markdown article -> the article document. */
export function articleTextToDoc(text: StyledText | null | undefined): PmNode {
  const lines = (styledTextToDoc(text).content ?? []).map((para) => para.content ?? []);
  return { type: "doc", content: readBlocks(lines) };
}

/** An article's document, whichever way it was written. */
export function articleDoc(text: StyledText | null | undefined, markdown: boolean): PmNode {
  return markdown ? articleTextToDoc(text) : styledTextToDoc(text);
}

/** An older article's plain lines, written so that they read the same as
 * Markdown. */
export function plainToArticleText(text: StyledText): StyledText {
  return docToArticleText(styledTextToDoc(text));
}

// --- footnotes -----------------------------------------------------------------------

export interface Footnotes {
  /** The number each label shows as: 1, 2, 3 in the order they're mentioned. */
  numbers: Map<string, number>;
  /** The notes in that order; ones never mentioned come last. */
  notes: { number: number; label: string; content: PmNode[] }[];
}

export function footnotesOf(doc: PmNode): Footnotes {
  const numbers = new Map<string, number>();
  const texts = new Map<string, PmNode[]>();
  const walk = (node: PmNode) => {
    const label = String(node.attrs?.label ?? "");
    if (node.type === "footnoteRef" && !numbers.has(label)) numbers.set(label, numbers.size + 1);
    if (node.type === "footnoteDef" && !texts.has(label)) texts.set(label, node.content ?? []);
    node.content?.forEach(walk);
  };
  walk(doc);
  for (const label of texts.keys()) if (!numbers.has(label)) numbers.set(label, numbers.size + 1);
  const notes = [...numbers].filter(([label]) => texts.has(label)).map(([label, number]) => ({ number, label, content: texts.get(label)! }));
  return { numbers, notes };
}
