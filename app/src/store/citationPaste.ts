// Reading a pasted citation with citation templates run backwards
// (PROOF OF CONCEPT -- see CITATION_PASTE_PLAN.md).
//
// A template says where each part of a citation comes from (`title`,
// `page`, `attribute_list['URL'].value`, ...). Run backwards over pasted
// text, its own words ("accessed", "citing", "Memorial ID") pin the pieces
// down and its slots say which field each piece goes in. Every way the
// text fits is enumerated (not just the first), turned into candidate
// Source / Citation / Repository records, and rendered again with the
// in-browser renderer (templateLocal.ts) to check the round trip.
//
// Only slots that are a plain field path can be read back (see
// pathTarget); a template with any other slot is skipped.
import { blank, type GrampsRecord, type Records } from "./board/records";
import {
  linesToText,
  parseTemplate,
  templateExpressions,
  type CitationTemplate,
  type TemplateNode,
} from "./citationTemplateSyntax";
import { parsePath, templateLines } from "./templateLocal";
import { Modifier } from "@gramps-connect/gramps-date";
import { parseDisplayDate } from "./placeIndex";
import { t } from "../i18n/i18n";

/** A template to read with, by name. */
export interface NamedTemplate extends CitationTemplate {
  name: string;
}

export { SITE_TEMPLATES } from "./citationTemplateSyntax";

export type Line = "source" | "citation";

/** Gramps' confidence levels (CONF_VERY_LOW..CONF_VERY_HIGH), as a
 * template writes them (citationTemplate.ts's formatTemplateValue, which
 * leaves Normal out). */
const CONFIDENCE_LABELS = ["Very Low", "Low", "Normal", "High", "Very High"];
export const CONF_NORMAL = 2;

/** The confidence level a label written by a template stands for, in
 * this language or English, or null when it isn't one. */
export function confidenceLevel(label: string): number | null {
  const want = label.trim().toLowerCase();
  const i = CONFIDENCE_LABELS.findIndex((l) => l.toLowerCase() === want || t(l).toLowerCase() === want);
  return i < 0 ? null : i;
}

/** A confidence level as a template writes it ("" for Normal). */
export function confidenceLabel(level: unknown): string {
  return typeof level === "number" && level !== CONF_NORMAL && CONFIDENCE_LABELS[level] ? t(CONFIDENCE_LABELS[level]) : "";
}

/** Where a readable slot writes. */
export type Target =
  | { record: "source"; field: "title" | "author" | "pubinfo" | "abbrev" }
  | { record: "source"; attribute: string }
  | { record: "repository"; field: "name" }
  | { record: "reporef"; field: "call_number" }
  | { record: "citation"; field: "page" | "date" | "confidence" }
  | { record: "citation"; attribute: string };

const SOURCE_FIELDS = new Set(["title", "author", "pubinfo", "abbrev"]);

/** Where `expr` on `line` writes, or null when it can't be read back. */
export function pathTarget(expr: string, line: Line): Target | null {
  let steps = parsePath(expr);
  if (!steps) return null;
  let onSource = line === "source";
  if (!onSource && steps[0].k === "name" && steps[0].name === "source") {
    onSource = true;
    steps = steps.slice(1);
  }
  const sig = steps.map((s) => (s.k === "name" ? s.name : s.k === "index" ? `[${s.i}]` : "[type]")).join(".");
  const typeName = steps.find((s) => s.k === "type");
  if (sig === "attribute_list.[type].value" && typeName?.k === "type") {
    return onSource ? { record: "source", attribute: typeName.name } : { record: "citation", attribute: typeName.name };
  }
  if (onSource) {
    if (steps.length === 1 && SOURCE_FIELDS.has(sig)) return { record: "source", field: sig as "title" };
    if (sig === "repositories.[0].name") return { record: "repository", field: "name" };
    if (sig === "reporef_list.[0].call_number") return { record: "reporef", field: "call_number" };
    return null;
  }
  if (sig === "page" || sig === "date" || sig === "confidence") return { record: "citation", field: sig };
  return null;
}

/** The first blank in `template` that can't be read back from pasted
 * text (a function, `confidence`, ...), as "<line>: <expr>", or null when
 * every blank can be. Such a template formats citations but doesn't
 * recognise pasted ones. Null too for a template that doesn't parse. */
export function unreadableSlot(template: CitationTemplate): { line: Line; expr: string } | null {
  for (const line of ["source", "citation"] as Line[]) {
    let exprs: string[];
    try {
      exprs = templateExpressions(parseTemplate(template[line]));
    } catch {
      return null;
    }
    const bad = exprs.find((e) => !pathTarget(e, line));
    if (bad !== undefined) return { line, expr: bad };
  }
  return null;
}

/** One way the text fits a template: slot -> captured text, keyed
 * "<line>:<expr>". */
export interface Fit {
  values: Map<string, string>;
  /** Characters matched by the template's own words (not spaces). */
  anchored: number;
  /** Spaces in the template's own words that met whitespace in the text
   * (spacing is matched loosely; this breaks ties: " : " is likelier the
   * gap after a web address than the ":" inside it). */
  spaced: number;
  /** The source and citation lines meet at a line break in the text
   * (null: the template writes only one line). */
  onBreak: boolean | null;
}

const QUOTES: Record<string, string> = { "“": '"', "”": '"', "„": '"', "‘": "'", "’": "'" };
const norm = (ch: string) => QUOTES[ch] ?? ch;
const SPACE = /\s/;
const SEPARATOR = /[,;:]/;
const LEADING_SEPARATORS = /^[\s,;:.\-–—]+/;

/** Matches template text `lit` at `pos` in `text`, loosely: a run of
 * spaces matches any run of whitespace (or none, unless the literal is
 * only spaces), quotes match their curly forms, and a separator the
 * renderer would tidy away (before a closing quote or bracket) may be
 * missing. New position and the number of
 * non-space characters matched, or null. */
function matchLiteral(text: string, pos: number, lit: string): { pos: number; anchored: number; spaced: number } | null {
  const spacesOnly = lit.trim() === "";
  let p = pos;
  let anchored = 0;
  let spaced = 0;
  for (let i = 0; i < lit.length; i++) {
    const c = lit[i];
    if (SPACE.test(c)) {
      while (i + 1 < lit.length && SPACE.test(lit[i + 1])) i++;
      const start = p;
      while (p < text.length && SPACE.test(text[p])) p++;
      if (spacesOnly && p === start) return null;
      if (p > start) spaced++;
      continue;
    }
    if (p < text.length && norm(text[p]) === norm(c)) {
      p++;
      anchored++;
      continue;
    }
    if (SEPARATOR.test(c)) {
      const rest = lit.slice(i + 1).trim();
      if (/^["')\]”’]/.test(rest)) continue;
    }
    return null;
  }
  return { pos: p, anchored, spaced };
}

/** Does `nodes` (a group's children) hold a slot directly? A group with
 * none is always written, so it isn't optional. */
const hasDirectExpr = (nodes: TemplateNode[]) => nodes.some((n) => n.kind === "expr");

const MAX_FITS = 50;
const MAX_STEPS = 200_000;

/** Every way (up to MAX_FITS) `text` fits `template`. Null when the
 * template has a slot that can't be read back, or doesn't parse. */
export function fitTemplate(template: CitationTemplate, text: string): Fit[] | null {
  let lines: { line: Line; nodes: TemplateNode[] }[];
  try {
    lines = (["source", "citation"] as Line[])
      .map((line) => ({ line, nodes: template[line].trim() ? parseTemplate(template[line]) : [] }))
      .filter((l) => l.nodes.length);
  } catch {
    return null;
  }
  const readable = (nodes: TemplateNode[], line: Line): boolean =>
    nodes.every((n) => (n.kind === "expr" ? !!pathTarget(n.expr, line) : n.kind === "group" ? readable(n.children, line) : true));
  if (!lines.every((l) => readable(l.nodes, l.line))) return null;

  // A final "." is left out, so it never ends up in the last part.
  const input = text.trim().replace(/\.$/, "").trimEnd();
  const fits: Fit[] = [];
  const seen = new Set<string>();
  let steps = 0;
  type State = { values: Map<string, string>; anchored: number; spaced: number; line: Line; lineStart: number; inGroup: boolean; onBreak: boolean | null };
  type Next = (pos: number, s: State) => void;

  const seq = (nodes: TemplateNode[], i: number, pos: number, s: State, k: Next): void => {
    if (fits.length >= MAX_FITS || ++steps > MAX_STEPS) return;
    if (i === nodes.length) return k(pos, s);
    const node = nodes[i];
    const next = (p: number, s2: State) => seq(nodes, i + 1, p, s2, k);
    if (node.kind === "style") return next(pos, s);
    if (node.kind === "text") {
      // The renderer drops a group's leading separators at a line's start.
      const lit = s.inGroup && pos === s.lineStart ? node.text.replace(LEADING_SEPARATORS, "") : node.text;
      if (!lit) return next(pos, s);
      const m = matchLiteral(input, pos, lit);
      if (m) next(m.pos, { ...s, anchored: s.anchored + m.anchored, spaced: s.spaced + m.spaced });
      return;
    }
    if (node.kind === "expr") {
      const key = `${s.line}:${node.expr}`;
      const known = s.values.get(key);
      if (known !== undefined) {
        if (input.startsWith(known, pos)) next(pos + known.length, s);
        return;
      }
      for (let end = pos + 1; end <= input.length; end++) {
        if (SPACE.test(input[pos]) || SPACE.test(input[end - 1])) continue;
        const values = new Map(s.values).set(key, input.slice(pos, end));
        next(end, { ...s, values });
        if (fits.length >= MAX_FITS || steps > MAX_STEPS) return;
      }
      return;
    }
    // A group: written (all its slots filled), or left out.
    seq(node.children, 0, pos, { ...s, inGroup: true }, (p, s2) => next(p, { ...s2, inGroup: s.inGroup }));
    if (hasDirectExpr(node.children)) next(pos, s);
  };

  const runLine = (li: number, pos: number, s: State): void => {
    if (li === lines.length) {
      if (pos !== input.length) return;
      const sig = [...s.values].sort().map(([k, v]) => `${k}=${v}`).join("\u0000");
      if (!seen.has(sig)) {
        seen.add(sig);
        fits.push({ values: s.values, anchored: s.anchored, spaced: s.spaced, onBreak: s.onBreak });
      }
      return;
    }
    let start = pos;
    let onBreak = s.onBreak;
    if (li > 0) {
      // Between the lines: whitespace and at most one separator, at
      // least one of them.
      const m = /^(?:\s+[,;.]?|[,;.])\s*/.exec(input.slice(pos));
      if (!m) return;
      start = pos + m[0].length;
      onBreak = m[0].includes("\n");
    }
    const { line, nodes } = lines[li];
    seq(nodes, 0, start, { ...s, line, lineStart: start, inGroup: false, onBreak }, (p, s2) => runLine(li + 1, p, s2));
  };
  runLine(0, 0, { values: new Map(), anchored: 0, spaced: 0, line: lines[0]?.line ?? "citation", lineStart: 0, inGroup: false, onBreak: null });
  return fits;
}

/** The records a fit describes, not saved: a Citation, its Source and,
 * when the template names one, a Repository. */
export interface Candidate {
  citation: GrampsRecord;
  source: GrampsRecord;
  repository: GrampsRecord | null;
}

let handleCounter = 0;
/** Local handles for unsaved candidates (the real draft gets createHandle()). */
const tempHandle = (prefix: string) => `${prefix}_paste_${++handleCounter}`;

const attribute = (name: string, value: string) =>
  blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });

/** A part of a citation, by where it is stored:
 *  "source:title" | "source:author" | "source:pubinfo" | "source:abbrev" |
 *  "source:attr:<name>" | "repo:name" | "repo:call" | "citation:page" |
 *  "citation:date" | "citation:attr:<name>".
 * Marks in pasted text, template readings and saved records all use it. */
export type PartKey = string;

export function partKey(target: Target): PartKey {
  if (target.record === "repository") return "repo:name";
  if (target.record === "reporef") return "repo:call";
  return "attribute" in target ? `${target.record}:attr:${target.attribute}` : `${target.record}:${target.field}`;
}

/** Where a part is stored, or null for a key that names nothing. */
export function partTarget(key: PartKey): Target | null {
  if (key === "repo:name") return { record: "repository", field: "name" };
  if (key === "repo:call") return { record: "reporef", field: "call_number" };
  const m = /^(source|citation):(?:attr:(.+)|(\w+))$/.exec(key);
  if (!m) return null;
  if (m[1] === "source") {
    if (m[2]) return { record: "source", attribute: m[2] };
    return SOURCE_FIELDS.has(m[3]) ? { record: "source", field: m[3] as "title" } : null;
  }
  if (m[2]) return { record: "citation", attribute: m[2] };
  return m[3] === "page" || m[3] === "date" || m[3] === "confidence" ? { record: "citation", field: m[3] } : null;
}

/** The parts a template reading found, by part key. */
export function partsOfValues(values: Map<string, string>): Map<PartKey, string> {
  const parts = new Map<PartKey, string>();
  for (const [key, value] of values) {
    const i = key.indexOf(":");
    const target = pathTarget(key.slice(i + 1), key.slice(0, i) as Line);
    if (target) parts.set(partKey(target), value);
  }
  return parts;
}

/** New, unsaved records holding `parts`: a Citation, its Source and,
 * when a website/archive or call number is given, a Repository. */
export function recordsFromParts(parts: Map<PartKey, string>): Candidate {
  const source = blank<GrampsRecord>("Source", { handle: tempHandle("S"), gramps_id: "" });
  const citation = blank<GrampsRecord>("Citation", { handle: tempHandle("C"), gramps_id: "", source_handle: source.handle });
  let repository: GrampsRecord | null = null;
  let callNumber = "";
  const srcAttrs: unknown[] = [];
  const citAttrs: unknown[] = [];
  for (const [key, value] of parts) {
    const target = partTarget(key);
    if (!target || !value) continue;
    if (target.record === "source") {
      if ("attribute" in target) srcAttrs.push(attribute(target.attribute, value));
      else source[target.field] = value;
    } else if (target.record === "citation") {
      if ("attribute" in target) citAttrs.push(attribute(target.attribute, value));
      else if (target.field === "page") citation.page = value;
      else if (target.field === "date") citation.date = parseDisplayDate(value);
      else {
        // Not a confidence label: left unset, so the reading won't write
        // the text back and is dropped.
        const level = confidenceLevel(value);
        if (level !== null) citation.confidence = level;
      }
    } else if (target.record === "repository") {
      repository = blank<GrampsRecord>("Repository", { handle: tempHandle("R"), gramps_id: "", name: value });
    } else {
      callNumber = value;
    }
  }
  source.attribute_list = srcAttrs;
  citation.attribute_list = citAttrs;
  if (repository || callNumber) {
    if (!repository) repository = blank<GrampsRecord>("Repository", { handle: tempHandle("R"), gramps_id: "", name: "" });
    source.reporef_list = [blank("RepoRef", { ref: repository.handle, call_number: callNumber })];
  }
  return { citation, source, repository };
}

export function candidateRecords(values: Map<string, string>): Candidate {
  return recordsFromParts(partsOfValues(values));
}

/** Whitespace collapsed, curly quotes straightened, a final "." dropped. */
export function normalizeCitationText(text: string): string {
  return [...text.replace(/\s+/g, " ").trim().replace(/\.$/, "")].map(norm).join("");
}

/** A template's reading of the pasted text. */
export interface Reading {
  template: NamedTemplate;
  values: Map<string, string>;
  candidate: Candidate;
  /** The template rendered from the candidate records, as plain text. */
  rendered: string;
  /** Rendered text equals the pasted text (normalizeCitationText). */
  roundTrip: boolean;
  anchored: number;
  spaced: number;
  /** How many ways this template fit the text. More than one: the split
   * between some slots is a guess. */
  fitsForTemplate: number;
  /** Share of the pasted text (non-space characters) matched by the
   * template's own words. A template with one slot that takes the whole
   * text renders it back exactly too, so an exact round trip alone says
   * little; this says how much the template actually recognised. */
  coverage: number;
  /** Readings of the same template that match as much text as this one
   * (itself included). More than one: which split is right is a guess,
   * for the user (or a tie-breaker such as a Source that already
   * exists) to settle. */
  ties: number;
}

/** Every template's readings of `text` whose round trip is exact, best
 * first: most text matched by template words, then most parts filled. */
export function readCitation(text: string, templates: NamedTemplate[]): Reading[] {
  const readings: Reading[] = [];
  const broken = text.trim().includes("\n");
  for (const template of templates) {
    let fits = fitTemplate(template, text);
    if (!fits?.length) continue;
    if (broken) {
      // Text on several lines (copied from a report): where the source
      // and the citation meet is a line break, when any reading puts it
      // there; and a piece that runs across one is less likely.
      if (fits.some((f) => f.onBreak)) fits = fits.filter((f) => f.onBreak !== false);
      const whole = fits.filter((f) => ![...f.values.values()].some((v) => v.includes("\n")));
      if (whole.length) fits = whole;
    }
    for (const fit of fits) {
      const candidate = candidateRecords(fit.values);
      // Text that isn't a date becomes a text-only date, which renders
      // back unchanged: a date slot only counts when it reads as a date.
      const date = candidate.citation.date as { modifier?: number } | undefined;
      if (date?.modifier === Modifier.TEXTONLY) continue;
      const records: Records = { [candidate.source.handle]: candidate.source, [candidate.citation.handle]: candidate.citation };
      if (candidate.repository) records[candidate.repository.handle] = candidate.repository;
      const lines = templateLines(template, { source: candidate.source.handle, citation: candidate.citation.handle }, (h) => records[h]);
      const rendered = lines ? linesToText(lines).replace(/\n/g, " ") : "";
      const roundTrip = !!lines && normalizeCitationText(rendered) === normalizeCitationText(text);
      if (!roundTrip) continue;
      readings.push({
        template,
        values: fit.values,
        candidate,
        rendered,
        roundTrip,
        anchored: fit.anchored,
        spaced: fit.spaced,
        fitsForTemplate: fits.length,
        coverage: fit.anchored / Math.max(1, text.replace(/\s/g, "").length),
        ties: 0,
      });
    }
  }
  for (const r of readings) {
    r.ties = readings.filter((o) => o.template === r.template && o.anchored === r.anchored && o.spaced === r.spaced).length;
  }
  return readings.sort(
    (a, b) => b.anchored - a.anchored || b.spaced - a.spaced || b.values.size - a.values.size,
  );
}
