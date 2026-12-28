// Gramps StyledText <-> ProseMirror document JSON.
//
// A Gramps note's text is one flat string plus a list of tags, each a
// formatting type (gramps/gen/lib/styledtexttagtype.py: bold, italic,
// underline, strikethrough, superscript, subscript, fontface, fontsize,
// fontcolor, highlight, link) with a value and a list of [start, end)
// ranges. Ranges count Unicode code points (Python string indices), not
// JavaScript's UTF-16 units, so every offset here goes through
// Array.from(). This is the format Gramps desktop and gramps-web both read
// and write, and the only one stored: the ProseMirror document is just how
// the editor (NoteEditor.tsx) and the viewer (NoteText.tsx) work with it.
//
// Lines are paragraphs: each "\n" in the string ends one, so an unedited
// note converts back to exactly the same string. Gramps' own note editor
// has no other block structure (no headings or lists), so neither does the
// editor's schema. Articles add blocks on top of this, as Markdown signs in
// the text (articleMarkdown.ts).
//
// Inline images follow gramps-web's convention (its inlineImages.js): one
// U+FFFC character covered by a `link` tag to gramps://Media/handle/<h>.
// Gramps desktop shows that as a link to the media object.

export interface StyledTextTag {
  _class?: string;
  name: string;
  value: unknown;
  ranges: [number, number][];
}

export interface StyledText {
  _class?: string;
  string: string;
  tags?: StyledTextTag[];
}

export interface PmMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  marks?: PmMark[];
  text?: string;
}

export const IMAGE_PLACEHOLDER = "￼";

export const MEDIA_LINK_RE = /^gramps:\/\/Media\/handle\/([^/#?]+)/;
const GRAMPS_LINK_RE = /^gramps:\/\/([A-Za-z]+)\/handle\/([^?#]+)/;

/** The link under an inline picture: always just the photo. Gramps reads
 * everything after `handle/` as the handle itself (Note.get_links), so
 * nothing may be added to it: a suffix made a reference to a record that
 * isn't there, and on PostgreSQL, whose reference column holds 50
 * characters, failed the whole save. A picture shown cropped to a record's
 * box (mediaBoxes.ts) names that record in a second link on the same
 * character instead (see docToStyledText), a plain link Gramps understands. */
export function mediaLink(handle: string): string {
  return `gramps://Media/handle/${handle}`;
}

/** The record a media link takes its box from, in the form first written
 * (`?ref=Citation/<handle>` after the handle). Still read, and written back
 * as a second link the next time the note is saved. */
export function legacyMediaLinkRef(link: string): { objectClass: string; handle: string } | null {
  const m = /[?&]ref=([A-Za-z]+)\/([^&#/]+)/.exec(link);
  return m ? { objectClass: m[1], handle: m[2] } : null;
}

/** A paragraph that is just this marks where a post's list of sources goes
 * (the PDF writes it there; a post without one gets it at the end). Plain
 * text, so any reader of the note sees it as written. */
export const BIBLIOGRAPHY_MARKER = "{{bibliography}}";

export function isBibliographyMarker(paragraph: PmNode): boolean {
  const text = (paragraph.content ?? []).map((n) => (n.type === "text" ? n.text ?? "" : "\u0000")).join("").trim();
  return text === BIBLIOGRAPHY_MARKER;
}

function paragraphText(paragraph: PmNode): string {
  return (paragraph.content ?? []).map((n) => (n.type === "text" ? n.text ?? "" : "\u0000")).join("").trim();
}

/** A paragraph that shows a record from the tree in place of its text:
 * `{{map: Vienna}}` or `{{card: Anna Smith}}`, all of it a link to the
 * record. The link is what says which one, so it counts as a reference to
 * the record and follows it through a merge; the name is only for reading
 * the note elsewhere. */
export function recordBlock(kind: "map" | "card", objectClass: string, handle: string, name: string): PmNode {
  const label = name.replace(/[{}\s]+/g, " ").trim();
  return {
    type: "paragraph",
    content: [{ type: "text", text: `{{${kind}: ${label}}}`, marks: [{ type: "link", attrs: { href: recordLink(objectClass, handle) } }] }],
  };
}

function parseRecordBlock(paragraph: PmNode, kind: "map" | "card"): { objectClass: string; handle: string } | null {
  if (!new RegExp(`^\\{\\{${kind}:[^{}]*\\}\\}$`).test(paragraphText(paragraph))) return null;
  for (const node of paragraph.content ?? []) {
    const href = node.marks?.find((m) => m.type === "link")?.attrs?.href;
    const target = href ? parseGrampsLink(String(href)) : null;
    if (target) return target;
  }
  return null;
}

/** The place a map paragraph shows, with the overlays attached to it, or
 * null for any other paragraph. Maps were first written as plain
 * `{{map place=<handle>}}`; those still work. */
export function parseMapBlock(paragraph: PmNode): { place: string } | null {
  const target = parseRecordBlock(paragraph, "map");
  if (target) return target.objectClass === "Place" ? { place: target.handle } : null;
  const m = /^\{\{map place=([^\s{}]+)\}\}$/.exec(paragraphText(paragraph));
  return m ? { place: m[1] } : null;
}

/** The person or family a card paragraph shows, or null for any other. */
export function parseCardBlock(paragraph: PmNode): { type: "person" | "family"; handle: string } | null {
  const target = parseRecordBlock(paragraph, "card");
  if (target?.objectClass === "Person") return { type: "person", handle: target.handle };
  if (target?.objectClass === "Family") return { type: "family", handle: target.handle };
  return null;
}

export function recordLink(objectClass: string, handle: string): string {
  return `gramps://${objectClass}/handle/${handle}`;
}

/** `gramps://Person/handle/<h>` -> {objectClass: "Person", handle}. */
export function parseGrampsLink(value: string): { objectClass: string; handle: string } | null {
  const m = GRAMPS_LINK_RE.exec(value);
  return m ? { objectClass: m[1], handle: m[2] } : null;
}

/** An external link this app is willing to make clickable. */
export function isSafeExternalUrl(value: string): boolean {
  return /^(https?:|mailto:)/i.test(value.trim());
}

/** The Gramps tag types with no value (Gramps writes None for them). */
const BOOLEAN_TAGS: Record<string, string> = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strikethrough: "strike",
  superscript: "superscript",
  subscript: "subscript",
};
const MARK_TO_BOOLEAN_TAG: Record<string, string> = Object.fromEntries(
  Object.entries(BOOLEAN_TAGS).map(([tag, mark]) => [mark, tag])
);

/** Tag types whose value is kept as-is in the mark's `value` attribute. */
const VALUE_TAGS = new Set(["fontface", "fontsize", "fontcolor", "highlight"]);

/** Any other tag name survives as a `grampsTag` mark, so a tag type this
 * app doesn't know still moves with its text when the note is edited. */
export const UNKNOWN_TAG_MARK = "grampsTag";

function tagToMark(tag: StyledTextTag): PmMark {
  const name = String(tag.name);
  const boolMark = BOOLEAN_TAGS[name];
  if (boolMark) return { type: boolMark };
  if (VALUE_TAGS.has(name)) return { type: name, attrs: { value: tag.value } };
  if (name === "link") return { type: "link", attrs: { href: String(tag.value ?? "") } };
  return { type: UNKNOWN_TAG_MARK, attrs: { name, value: tag.value } };
}

function markToTag(mark: PmMark): { name: string; value: unknown } | null {
  const boolTag = MARK_TO_BOOLEAN_TAG[mark.type];
  if (boolTag) return { name: boolTag, value: null };
  if (VALUE_TAGS.has(mark.type)) return { name: mark.type, value: mark.attrs?.value ?? null };
  if (mark.type === "link") return { name: "link", value: String(mark.attrs?.href ?? "") };
  if (mark.type === UNKNOWN_TAG_MARK) return { name: String(mark.attrs?.name ?? ""), value: mark.attrs?.value ?? null };
  return null;
}

/** Gramps StyledText -> a ProseMirror `doc` (JSON), one paragraph a line. */
export function styledTextToDoc(text: StyledText | null | undefined): PmNode {
  const chars = Array.from(text?.string ?? "");
  const n = chars.length;
  const tags = (text?.tags ?? []).filter((t) => t && Array.isArray(t.ranges));

  // Every place where the set of active tags can change, plus both sides
  // of every newline (a newline is never part of a text node).
  const bounds = new Set<number>([0, n]);
  for (const tag of tags) {
    for (const [s, e] of tag.ranges) {
      bounds.add(Math.max(0, Math.min(n, s)));
      bounds.add(Math.max(0, Math.min(n, e)));
    }
  }
  chars.forEach((ch, i) => {
    if (ch === "\n") {
      bounds.add(i);
      bounds.add(i + 1);
    }
  });
  const sorted = [...bounds].sort((a, b) => a - b);

  const paragraphs: PmNode[] = [];
  let current: PmNode[] = [];
  const endParagraph = () => {
    paragraphs.push(current.length ? { type: "paragraph", content: current } : { type: "paragraph" });
    current = [];
  };

  for (let b = 0; b < sorted.length - 1; b++) {
    const start = sorted[b];
    const end = sorted[b + 1];
    if (start >= end) continue;
    const segment = chars.slice(start, end).join("");
    if (segment === "\n") {
      endParagraph();
      continue;
    }
    const active = tags.filter((t) => t.ranges.some(([s, e]) => s <= start && end <= e));
    // Inline image: a placeholder under a link to a Media object.
    const mediaTag = segment === IMAGE_PLACEHOLDER
      ? active.find((t) => String(t.name) === "link" && MEDIA_LINK_RE.test(String(t.value ?? "")))
      : undefined;
    // A second link on the same picture, to a record other than the photo:
    // the record whose box the picture is cropped to.
    const refTag = mediaTag
      ? active.find((t) => {
          if (t === mediaTag || String(t.name) !== "link") return false;
          const target = parseGrampsLink(String(t.value ?? ""));
          return !!target && target.objectClass !== "Media";
        })
      : undefined;
    // One mark per type (ProseMirror allows no more): a later tag of the
    // same type wins, the way it would display in Gramps.
    const byType = new Map<string, PmMark>();
    for (const tag of active) {
      if (tag === mediaTag || tag === refTag) continue;
      const mark = tagToMark(tag);
      const key = mark.type === UNKNOWN_TAG_MARK ? `${mark.type}:${String(tag.name)}` : mark.type;
      byType.set(key, mark);
    }
    const marks = [...byType.values()];
    if (mediaTag) {
      const link = String(mediaTag.value);
      const handle = MEDIA_LINK_RE.exec(link)![1];
      const node: PmNode = { type: "grampsImage", attrs: { handle, link: mediaLink(handle) } };
      const ref = refTag ? parseGrampsLink(String(refTag.value)) : legacyMediaLinkRef(link);
      if (ref) node.attrs!.ref = ref;
      if (marks.length) node.marks = marks;
      current.push(node);
      continue;
    }
    const node: PmNode = { type: "text", text: segment };
    if (marks.length) node.marks = marks;
    current.push(node);
  }
  endParagraph();
  return { type: "doc", content: paragraphs };
}

/** A ProseMirror `doc` (JSON) -> Gramps StyledText. */
export function docToStyledText(doc: PmNode): StyledText {
  const parts: string[] = [];
  let pos = 0;
  const ranges = new Map<string, { name: string; value: unknown; ranges: [number, number][] }>();

  const addRange = (name: string, value: unknown, start: number, end: number) => {
    const key = `${name}\u0000${JSON.stringify(value ?? null)}`;
    let entry = ranges.get(key);
    if (!entry) {
      entry = { name, value: value ?? null, ranges: [] };
      ranges.set(key, entry);
    }
    entry.ranges.push([start, end]);
  };
  const addMarks = (marks: PmMark[] | undefined, start: number, end: number) => {
    for (const mark of marks ?? []) {
      const tag = markToTag(mark);
      if (tag && tag.name) addRange(tag.name, tag.value, start, end);
    }
  };

  const walkInline = (node: PmNode) => {
    if (node.type === "text") {
      const text = node.text ?? "";
      const len = Array.from(text).length;
      parts.push(text);
      addMarks(node.marks, pos, pos + len);
      pos += len;
    } else if (node.type === "hardBreak") {
      parts.push("\n");
      pos += 1;
    } else if (node.type === "grampsImage") {
      const ref = node.attrs?.ref as { objectClass: string; handle: string } | null | undefined;
      const handle = String(node.attrs?.handle ?? "");
      const link = ref ? mediaLink(handle) : String(node.attrs?.link || mediaLink(handle));
      parts.push(IMAGE_PLACEHOLDER);
      addRange("link", link, pos, pos + 1);
      if (ref) addRange("link", recordLink(ref.objectClass, ref.handle), pos, pos + 1);
      addMarks(node.marks, pos, pos + 1);
      pos += 1;
    } else {
      for (const child of node.content ?? []) walkInline(child);
    }
  };

  (doc.content ?? []).forEach((block, i) => {
    if (i > 0) {
      parts.push("\n");
      pos += 1;
    }
    for (const child of block.content ?? []) walkInline(child);
  });

  const string = parts.join("");
  const chars = Array.from(string);
  const tags: StyledTextTag[] = [];
  for (const entry of ranges.values()) {
    tags.push({ _class: "StyledTextTag", name: entry.name, value: entry.value, ranges: mergeRanges(entry.ranges, chars) });
  }
  return { _class: "StyledText", string, tags };
}

/** Sorted, with touching or overlapping ranges joined -- and ranges with
 * only line breaks between them, since a newline is never inside a text
 * node: a tag Gramps stored across several lines comes back as one range,
 * not one per line. */
function mergeRanges(list: [number, number][], chars: string[]): [number, number][] {
  const sorted = [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  const onlyNewlines = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (chars[i] !== "\n") return false;
    return true;
  };
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && (s <= last[1] || onlyNewlines(last[1], s))) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** A Gramps color value as CSS, or undefined when it isn't one. Gramps
 * desktop has written both #rrggbb and GTK's 16-bit #rrrrggggbbbb; only
 * the display is normalized, the stored value is kept as it was. */
export function cssColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  const long = /^#([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})$/i.exec(v);
  if (long) return `#${long[1].slice(0, 2)}${long[2].slice(0, 2)}${long[3].slice(0, 2)}`;
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v : undefined;
}

/** A Gramps font size (points, an integer) as CSS. */
export function cssFontSize(value: unknown): string | undefined {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(n) && n > 0 && n < 200 ? `${n}pt` : undefined;
}

/** True when two StyledTexts hold the same text and formatting. */
export function sameStyledText(a: StyledText | null | undefined, b: StyledText | null | undefined): boolean {
  return styledTextKey(a) === styledTextKey(b);
}

function styledTextKey(t: StyledText | null | undefined): string {
  const tags = (t?.tags ?? [])
    .map((tag) => ({ n: String(tag.name), v: tag.value ?? null, r: tag.ranges }))
    .sort((x, y) => (x.n + JSON.stringify(x.v)).localeCompare(y.n + JSON.stringify(y.v)));
  return JSON.stringify({ s: t?.string ?? "", tags });
}

// Notes whose text is JSON naming records -- stories (their events and
// photos) and Evidence Board case files (their cards) -- also carry a
// Gramps link over each record's handle where it first appears in the
// JSON, the way an inline image does. Gramps counts a note's links as
// references, so those records show the note under "Referenced by", and
// aren't "unused" while a story or board still shows them. Gramps' merges
// also rewrite these links to the record that's kept (but not the JSON),
// so readers go through recordLinkedJson() to pick that up.

/** Gramps' StyledTextTagType.LINK, the code a link tag's name has in
 * Gramps' own form (what the Evidence Board loads and saves). The API's
 * ordinary reads give the name as "link" instead. */
export const LINK_TAG_CODE = 8;

function isLinkTag(tag: StyledTextTag): boolean {
  const name = tag.name as unknown;
  if (name && typeof name === "object") return (name as { value?: unknown }).value === LINK_TAG_CODE;
  return String(name).toLowerCase() === "link";
}

/** A record a JSON note names: its Gramps class ("Person", "Media", ...)
 * and handle. */
export interface LinkedRecord {
  objectClass: string;
  handle: string;
}

/** `json` as a note's text, with one link per record in `records`, over
 * the first place its handle appears as a JSON string. A record whose
 * handle isn't in the text gets no link. */
export function jsonWithRecordLinks(json: string, records: LinkedRecord[]): StyledText {
  const tags: StyledTextTag[] = [];
  const seen = new Set<string>();
  for (const { objectClass, handle } of records) {
    if (!handle || seen.has(handle)) continue;
    seen.add(handle);
    const at = json.indexOf(JSON.stringify(handle));
    if (at < 0) continue;
    // Gramps counts code points: a slide's text before the handle may hold
    // characters JavaScript counts as two.
    const start = Array.from(json.slice(0, at + 1)).length;
    tags.push({ name: "link", value: recordLink(objectClass, handle), ranges: [[start, start + Array.from(handle).length]] });
  }
  return { string: json, tags };
}

/** A JSON note's text with each handle whose link now names a different
 * record -- one a merge folded it into -- replaced by that record's
 * handle. Links that still match change nothing. */
export function recordLinkedJson(text: StyledText | null | undefined): string {
  let json = text?.string ?? "";
  const chars = Array.from(json);
  const moves: [string, string][] = [];
  for (const tag of text?.tags ?? []) {
    if (!isLinkTag(tag) || tag.ranges?.length !== 1) continue;
    const link = parseGrampsLink(String(tag.value ?? ""));
    const [start, end] = tag.ranges[0];
    const covered = chars.slice(start, end).join("");
    if (link && covered && covered !== link.handle && chars[start - 1] === '"' && chars[end] === '"') {
      moves.push([covered, link.handle]);
    }
  }
  for (const [from, to] of moves) json = json.split(JSON.stringify(from)).join(JSON.stringify(to));
  return json;
}
