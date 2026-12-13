// Reading a pasted citation the way an earlier one from the same place was
// marked (issue #125). Text copied from one archive's website is laid out
// the same way every time ("Drents Archief, Assen, access number 1100.18,
// inventory number 1862, Birth Register Odoorn 1862, act 80, birth
// certificate of ..."), but the parts themselves have commas in them, so a
// citation template can't tell where one ends and the next begins. The
// earlier citation can: split both texts at their commas and semicolons,
// and each part takes as many pieces of the new text as it took of the old.
import { getToken } from "../auth/auth";
import { fetchPage } from "./api";
import { CITATION_TEXT_ATTRIBUTE } from "./citationFormat";
import type { Mark } from "./citationMarks";
import type { PartKey } from "./citationPaste";
import { reopenFrom } from "./citationReopen";
import { goqlLikeTerm } from "./goqlText";
import { loadTemplateRecords } from "./templateLocal";
import { CITATION_VIEW } from "./views";

/** Where one piece of the text starts and ends, without its separator or
 * the spaces around it. */
export interface Piece {
  start: number;
  end: number;
}

/** The text's pieces between its commas and semicolons. Empty ones (",,")
 * are left out. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  const re = /[^,;]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const lead = m[0].length - m[0].trimStart().length;
    const trimmed = m[0].trim();
    if (trimmed) out.push({ start: m.index + lead, end: m.index + lead + trimmed.length });
  }
  return out;
}

/** How a text was marked, piece by piece: each run of pieces one mark
 * covers (or that no mark covers, `part` null) and how many pieces it is. */
export type Layout = { part: PartKey | null; count: number }[];

/** `text`'s layout as `marks` mark it, or null when a mark starts or ends
 * inside a piece (its split can't be carried over) or nothing is marked. */
export function learnLayout(text: string, marks: Mark[]): Layout | null {
  const layout: Layout = [];
  let previous: Mark | null = null;
  for (const p of pieces(text)) {
    const mark = marks.find((m) => m.start < p.end && m.end > p.start) ?? null;
    if (mark && (mark.start > p.start || mark.end < p.end)) return null;
    const last = layout[layout.length - 1];
    if (last && mark === previous) last.count++;
    else layout.push({ part: mark?.part ?? null, count: 1 });
    previous = mark;
  }
  // Each mark must start and end with its pieces, not part-way into one.
  for (const m of marks) {
    const covered = pieces(text).filter((p) => p.start >= m.start && p.end <= m.end);
    if (!covered.length || covered[0].start !== m.start || covered[covered.length - 1].end !== m.end) return null;
  }
  return layout.some((r) => r.part) ? layout : null;
}

/** Marks for `text` laid out like `layout`, or null when it has a
 * different number of pieces. */
export function applyLayout(layout: Layout, text: string): Mark[] | null {
  const ps = pieces(text);
  if (ps.length !== layout.reduce((n, r) => n + r.count, 0)) return null;
  const marks: Mark[] = [];
  let i = 0;
  for (const run of layout) {
    if (run.part) marks.push({ start: ps[i].start, end: ps[i + run.count - 1].end, part: run.part });
    i += run.count;
  }
  return marks;
}

/** A way to mark the new text, learned from an earlier citation. */
export interface Learned {
  /** What to call it: the earlier citation's repository, or its source. */
  name: string;
  marks: Mark[];
}

/** How many earlier citations, newest first, are tried. */
const TRY_AT_MOST = 10;

/** Marks for `text` like those of the newest earlier pasted citation that
 * starts the same way (its first piece) and splits into as many pieces,
 * or null when there is none. */
export async function findEarlierLayout(text: string, signal?: AbortSignal): Promise<Learned | null> {
  const first = pieces(text)[0];
  if (!first) return null;
  const start = text.slice(first.start, first.end);
  if (start.length < 3) return null;
  const token = await getToken();
  if (signal?.aborted) return null;
  const where =
    `any(a for a in attribute_list if a.type == '${goqlLikeTerm(CITATION_TEXT_ATTRIBUTE)}'` +
    ` and like(a.value, '${goqlLikeTerm(start)}%'))`;
  const { page } = await fetchPage(CITATION_VIEW, token, null, false, where, [{ column: "change", direction: "desc" }], TRY_AT_MOST, []);
  const handles = page.items.map((item) => String(item.handle));
  if (!handles.length || signal?.aborted) return null;
  const records = await loadTemplateRecords(handles, []);
  for (const handle of handles) {
    if (!records[handle]) continue;
    const earlier = reopenFrom(records, handle);
    const layout = learnLayout(earlier.text, earlier.marks);
    const marks = layout && applyLayout(layout, text);
    if (!marks) continue;
    const parts = new Map(earlier.marks.map((m) => [m.part, earlier.text.slice(m.start, m.end)]));
    const name = parts.get("repo:name") ?? parts.get("source:title") ?? start;
    return { name, marks };
  }
  return null;
}
