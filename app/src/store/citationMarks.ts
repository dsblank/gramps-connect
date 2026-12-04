// Marks on a pasted citation: which piece of the text is which part.
//
// Step 1 of "paste a citation" (CITATION_PASTE_PLAN.md). Marks are only
// labels on stretches of the original text; they are never stored. Each
// part is an exact piece of the text, so marking an old citation again is
// a search for its saved values (marksForParts).
import type { GrampsRecord } from "./board/records";
import { CITATION_TEMPLATE_ATTRIBUTE, CITATION_TEXT_ATTRIBUTE } from "./citationFormat";
import { DEFAULT_MIN_COVERAGE } from "./displaySettings";
import { confidenceLabel, partsOfValues, partTarget, readCitation, type NamedTemplate, type PartKey, type Reading } from "./citationPaste";

/** One marked stretch of text: [start, end) labelled `part`. */
export interface Mark {
  start: number;
  end: number;
  part: PartKey;
}

/** Whether a part belongs to the shared source side (source and its
 * repository) or to this one citation. */
export const partSide = (part: PartKey): "source" | "citation" => (part.startsWith("citation:") ? "citation" : "source");

/** The parts offered in the marking toolbar, in order. */
export const SOURCE_PARTS: PartKey[] = [
  "source:title",
  "source:author",
  "source:pubinfo",
  "source:attr:Medium",
  "repo:name",
  "source:attr:Original",
];
export const CITATION_PARTS: PartKey[] = [
  "citation:attr:Item",
  "citation:page",
  "citation:attr:URL",
  "citation:attr:Accessed",
  "citation:date",
  "citation:attr:Original",
  "citation:attr:Contributor",
  "citation:confidence",
];

/** Marks for `parts` found in `text`. Longest values first, and a value
 * also found inside another (a record number inside its web address)
 * takes its next free occurrence. Parts not found are left out. */
export function marksForParts(text: string, parts: Map<PartKey, string>): Mark[] {
  const marks: Mark[] = [];
  const entries = [...parts].filter(([, v]) => v).sort((a, b) => b[1].length - a[1].length);
  for (const [part, value] of entries) {
    for (let i = text.indexOf(value); i >= 0; i = text.indexOf(value, i + 1)) {
      const end = i + value.length;
      if (!marks.some((m) => m.start < end && m.end > i)) {
        marks.push({ start: i, end, part });
        break;
      }
    }
  }
  return marks.sort((a, b) => a.start - b.start);
}

/** The text each part is marked with. A part marked more than once keeps
 * its first mark. */
export function partsOfMarks(text: string, marks: Mark[]): Map<PartKey, string> {
  const parts = new Map<PartKey, string>();
  for (const m of [...marks].sort((a, b) => a.start - b.start)) {
    if (!parts.has(m.part)) parts.set(m.part, text.slice(m.start, m.end).trim());
  }
  return parts;
}

/** Left off either end of a mark: people select loosely. A "." stays
 * (it may end an abbreviation such as "Co."). */
const LOOSE_END = /[\s,;:]/;

/** `marks` with [start, end) marked as `part`: spaces and separators at
 * either end are left out, marks it overlaps are removed, and an earlier
 * mark of the same part moves here (a part has one value). */
export function addMark(text: string, marks: Mark[], start: number, end: number, part: PartKey): Mark[] {
  while (start < end && LOOSE_END.test(text[start])) start++;
  while (end > start && LOOSE_END.test(text[end - 1])) end--;
  if (start >= end) return marks;
  return [...marks.filter((m) => m.part !== part && (m.end <= start || m.start >= end)), { start, end, part }].sort(
    (a, b) => a.start - b.start,
  );
}

/** `marks` with the mark at `index` relabelled, or removed when `part`
 * is null. Another mark of the new part is dropped. */
export function relabelMark(marks: Mark[], index: number, part: PartKey | null): Mark[] {
  const mark = marks[index];
  if (!mark) return marks;
  const rest = marks.filter((m, i) => i !== index && (part === null || m.part !== part));
  return part === null ? rest : [...rest, { ...mark, part }].sort((a, b) => a.start - b.start);
}

/** How sure automatic marking is: "high", "low", or "unsure" when the
 * text can be split several ways equally well. */
export type Confidence = "high" | "low" | "unsure";

/** Below this share of the text matched by a template's own words, a
 * reading is not used at all (a generic template that fits by putting
 * nearly everything in one part). To tune with real samples. */
export const MIN_COVERAGE = DEFAULT_MIN_COVERAGE / 100;
/** At or above this share, a reading with no ties is "high". */
export const HIGH_COVERAGE = 0.18;

/** Automatic marking's first guess. */
export interface Guess {
  /** What it looks like, e.g. "Find a Grave" (a template's name; the UI
   * says "looks like a Find a Grave citation"). */
  name: string;
  confidence: Confidence;
  marks: Mark[];
  reading: Reading;
}

/** What `text` may be: the best reading by each of `templates` that
 * recognises enough of it (`minCoverage`), best first. The first is the
 * guess; the others are there to choose instead when it's wrong. */
export function guessAll(text: string, templates: NamedTemplate[], minCoverage = MIN_COVERAGE): Guess[] {
  const out: Guess[] = [];
  const seen = new Set<string>();
  for (const r of readCitation(text, templates)) {
    if (r.coverage < minCoverage || seen.has(r.template.name)) continue;
    seen.add(r.template.name);
    out.push({
      name: r.template.name,
      confidence: r.ties > 1 ? "unsure" : r.coverage >= HIGH_COVERAGE ? "high" : "low",
      marks: marksForParts(text, partsOfValues(r.values)),
      reading: r,
    });
  }
  return out;
}

/** "Looks like"'s two lists. Recognised: the best guess, when its own
 * words cover at least `minCoverage` of the text and `minLead` times as
 * much as the next guess that reads it differently (a template written
 * for the text stands far above the rest; one that only fits loosely has
 * close rivals), and which splits it only one way. It is chosen
 * without asking. Also fits: the rest, to
 * choose by hand, with
 * the tree's own format (`preferred`) first: there every score is low and
 * close, and a few commas decide it -- Enhanced outscores Legacy on
 * Legacy's own text by splitting "Hart, Thomas" into a repository and an
 * author. */
export function groupGuesses(
  guesses: Guess[],
  minCoverage: number,
  minLead: number,
  preferred: string,
): { recognised: Guess[]; alsoFits: Guess[] } {
  const best = guesses[0];
  const same = (a: Guess, b: Guess) => [...a.reading.values.values()].join("\u0000") === [...b.reading.values.values()].join("\u0000");
  const rival = best ? guesses.slice(1).find((g) => !same(g, best)) : undefined;
  // ... and splits the text only one way (several equally good splits:
  // it fits loosely, and the split would be a guess).
  const sure =
    !!best && best.reading.ties <= 1 && best.reading.coverage >= minCoverage && best.reading.coverage >= minLead * (rival?.reading.coverage ?? 0);
  const recognised = sure ? [best] : [];
  const rest = guesses.filter((g) => !recognised.includes(g));
  const isPreferred = (g: Guess) => g.name.trim().toLowerCase() === preferred.trim().toLowerCase();
  return { recognised, alsoFits: [...rest.filter(isPreferred), ...rest.filter((g) => !isPreferred(g))] };
}

/** A guess's share of the text matched by its format's own words, as "23%". */
export function coverageLabel(g: Guess): string {
  return `${Math.round(g.reading.coverage * 100)}%`;
}

/** Marks `text` automatically with the best reading by `templates`, or
 * null when nothing recognises enough of it. */
export function guessMarks(text: string, templates: NamedTemplate[]): Guess | null {
  return guessAll(text, templates)[0] ?? null;
}

type Attr = { type?: { string?: string } | string; value?: string };
const attrName = (a: Attr) => (typeof a.type === "string" ? a.type : a.type?.string ?? "");

/** The parts saved in records, for marking their original text again.
 * The date is taken from its text when it has one. */
export function partsOfRecords(
  source: GrampsRecord | null,
  citation: GrampsRecord,
  repository: GrampsRecord | null,
): Map<PartKey, string> {
  const parts = new Map<PartKey, string>();
  // Settings kept as attributes, not parts of the citation.
  const SETTINGS = new Set([CITATION_TEXT_ATTRIBUTE, CITATION_TEMPLATE_ATTRIBUTE].map((n) => `:attr:${n}`));
  const put = (key: PartKey, value: unknown) => {
    if ([...SETTINGS].some((s) => key.endsWith(s))) return;
    if (typeof value === "string" && value.trim() && partTarget(key)) parts.set(key, value.trim());
  };
  if (source) {
    for (const f of ["title", "author", "pubinfo", "abbrev"]) put(`source:${f}`, source[f]);
    for (const a of (source.attribute_list ?? []) as Attr[]) put(`source:attr:${attrName(a)}`, a.value);
    const ref = ((source.reporef_list ?? []) as { call_number?: string }[])[0];
    put("repo:call", ref?.call_number);
  }
  if (repository) put("repo:name", repository.name);
  put("citation:page", citation.page);
  put("citation:date", (citation.date as { text?: string } | undefined)?.text);
  put("citation:confidence", confidenceLabel(citation.confidence));
  for (const a of (citation.attribute_list ?? []) as Attr[]) put(`citation:attr:${attrName(a)}`, a.value);
  return parts;
}

/** `marks` after `before` was edited into `after`: marks before the edit
 * stay, marks after it move with the text, a mark the edit is inside of
 * grows or shrinks with it, and a mark the edit cuts across is dropped
 * (its text is no longer what was marked). `caret`, where the cursor is
 * after the edit, says where the edit was when the text alone can't
 * ("p. page" from "page": typed before "page", not after its "p"). */
export function shiftMarks(before: string, after: string, marks: Mark[], caret?: number): Mark[] {
  if (before === after) return marks;
  const max = Math.min(before.length, after.length);
  const sameAtEnd = (n: number) => before[before.length - 1 - n] === after[after.length - 1 - n];
  let start = 0;
  let tail = 0;
  if (caret !== undefined) {
    // The edit ends at the cursor: the text after it is unchanged.
    const limit = Math.min(max, after.length - caret);
    while (tail < limit && sameAtEnd(tail)) tail++;
    while (start < max - tail && before[start] === after[start]) start++;
  } else {
    while (start < max && before[start] === after[start]) start++;
    while (tail < max - start && sameAtEnd(tail)) tail++;
  }
  const oldEnd = before.length - tail; // [start, oldEnd) of `before` was replaced
  const delta = after.length - before.length;
  const out: Mark[] = [];
  for (const m of marks) {
    // Typing right after a mark leaves it alone; right before one, moves it.
    if (m.end <= start) {
      out.push(m); // wholly before the edit
    } else if (m.start >= oldEnd) {
      out.push({ ...m, start: m.start + delta, end: m.end + delta }); // wholly after
    } else if (m.start <= start && oldEnd <= m.end) {
      const end = m.end + delta;
      if (end > m.start) out.push({ ...m, end }); // inside it
    }
    // else: the edit cuts across it
  }
  return out;
}
