// "Write up the case" on the Evidence Board (#85, #99): the case as a short
// document to keep editing elsewhere -- the question, where it stands and
// what it found, then who's involved, what happened and the evidence, each
// fact followed by endnotes for the citations that support it, written in
// the tree's citation format.
//
// Built from the board as it is now, unsaved changes included. Which
// citations get endnotes: the ones pinned on the board, or (`allCitations`)
// every citation on the facts written up, pinned or not. A citation whose
// text isn't at hand (not loaded yet, or private) is left out rather than
// shown half-written.
//
// What the citations say (facts.ts, #82) shows in three places, each only
// when there's something to show: under each record in Evidence, which is
// then grouped by source type; in the endnotes; and in a table with a row
// per fact, so everything behind one birth date stands together. A Gramps
// note can't hold a table, so as plain text it's a list under each fact.
//
// The result is a list of blocks, so it can be shown in the app, copied as
// formatted text (HTML, for a word processor or e-mail) or plain text, and
// saved as a note.
import { t, N_ } from "../../i18n/i18n";
import { escapeHtml, type TemplateRun } from "../citationTemplateSyntax";
import type { CaseFile } from "./caseFile";
import { effectiveSourceType, evidencePhrase, evidenceWord, factPhrase, factsOf as citationFacts, factTitle, SOURCE_TYPES, type Fact } from "./facts";
import type { GrampsRecord, Records } from "./records";
import { shortDate, subtitleOf, titleOf, typeName } from "./view";

/** The note type a saved write-up gets, so the next write-up doesn't list
 * the last one as evidence. */
export const WRITE_UP_NOTE_TYPE = "Case Write-up";

/** Text, or (`note`) an endnote number to show raised after it. */
export type WriteUpRun = TemplateRun & { note?: number };

export type WriteUpBlock =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "subheading"; text: string }
  | { kind: "para"; runs: WriteUpRun[] }
  /** `sub`: a short list under it. */
  | { kind: "item"; runs: WriteUpRun[]; sub?: WriteUpRun[][] }
  /** `groups`: the same rows as a list under each first column, for plain text. */
  | { kind: "table"; head: string[]; rows: WriteUpRun[][][]; groups: { title: string; items: WriteUpRun[][] }[] }
  | { kind: "endnote"; n: number; lines: TemplateRun[][] };

export interface WriteUpInput {
  file: CaseFile;
  /** The board's records as they are now, plus any loaded alongside. */
  records: Records;
  /** A citation written out in the tree's format, or null if it can't be yet. */
  citationLines: (handle: string) => TemplateRun[][] | null;
  /** Endnotes for every citation on the facts, not only the pinned ones. */
  allCitations: boolean;
  /** How to write a date (the tree's date format in the app). */
  dateText?: (date: unknown) => string;
}

const STATUS: Record<string, string> = { open: N_("Open"), cold: N_("Cold case"), closed: N_("Closed") };

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const citationsOf = (r: GrampsRecord | undefined): string[] => list<string>(r?.citation_list).filter((h) => typeof h === "string" && !!h);
const eventsOf = (r: GrampsRecord | undefined): string[] =>
  list<{ ref?: unknown }>(r?.event_ref_list).map((e) => e.ref).filter((h): h is string => typeof h === "string" && !!h);
const sortval = (r: GrampsRecord): number => {
  const v = (r.date as { sortval?: unknown } | undefined)?.sortval;
  return typeof v === "number" && v > 0 ? v : Number.POSITIVE_INFINITY;
};
const isWriteUp = (r: GrampsRecord) => r._class === "Note" && typeName(r.type, "NoteType") === WRITE_UP_NOTE_TYPE;

/** The people, families and events the write-up tells about: pinned ones,
 * and the events of pinned people and families (whether pinned or not). */
function factsOf(file: CaseFile, records: Records) {
  const pinned = file.cards.map((c) => records[c.handle]).filter((r): r is GrampsRecord => !!r);
  const people = pinned.filter((r) => r._class === "Person");
  const families = pinned.filter((r) => r._class === "Family");
  const events = new Map<string, GrampsRecord>();
  for (const r of pinned) if (r._class === "Event") events.set(r.handle, r);
  for (const r of [...people, ...families]) for (const e of eventsOf(r)) if (records[e]) events.set(e, records[e]);
  return { pinned, people, families, events: [...events.values()] };
}

/** Every citation on the facts written up, loaded or not: what the board
 * loads before writing up with `allCitations`. */
export function writeUpCitations(file: CaseFile, records: Records): string[] {
  const { people, families, events } = factsOf(file, records);
  return [...new Set([...people, ...families, ...events].flatMap(citationsOf))];
}

/** Lines of free text as paragraphs (blank lines and line breaks alike). */
const paragraphs = (text: string): WriteUpBlock[] =>
  text.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => ({ kind: "para", runs: [{ text: l }] }));

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Birth date: secondary information, direct evidence" */
function factLine(fact: Fact, records: Records): string {
  const phrase = factPhrase(fact);
  return phrase ? `${factTitle(fact, records)}: ${phrase}` : factTitle(fact, records);
}

/** What an endnote adds to its citation: the source type, then each fact. */
function evidenceLine(citation: GrampsRecord, records: Records): string {
  const type = effectiveSourceType(citation, records);
  const parts = [...(type ? [capital(evidencePhrase(type))] : []), ...citationFacts(citation).map(({ fact }) => factLine(fact, records))];
  return parts.map((p) => `${p}.`).join(" ");
}

/** A citation named by its source and where in it: a page alone says
 * little in a table of facts from several sources. */
function citedAs(citation: GrampsRecord, records: Records): string {
  const source = records[String(citation.source_handle ?? "")];
  const page = typeof citation.page === "string" ? citation.page.trim() : "";
  return source && page ? `${titleOf(source.handle, records)}, ${page}` : source ? titleOf(source.handle, records) : titleOf(citation.handle, records);
}

/** A row per fact and citation, the same fact's rows together. A column
 * nothing fills is left out. */
function factsTable(citations: GrampsRecord[], records: Records, cite: (runs: WriteUpRun[], citations: string[]) => WriteUpRun[]): WriteUpBlock | null {
  const rows = citations
    .flatMap((c) => citationFacts(c).map(({ fact }) => ({ c, fact, title: factTitle(fact, records), type: effectiveSourceType(c, records) })))
    .sort((a, b) => a.title.localeCompare(b.title));
  if (!rows.length) return null;
  const word = (w: string) => (w ? evidenceWord(w) : "");
  type Row = (typeof rows)[number];
  const all: { head: string; cell: (r: Row) => string }[] = [
    { head: t("Source type"), cell: (r) => word(r.type) },
    { head: t("Information"), cell: (r) => word(r.fact.information) },
    { head: t("Evidence"), cell: (r) => word(r.fact.evidence) },
    { head: t("Confidence"), cell: (r) => word(r.fact.confidence) },
  ];
  const columns = all.filter((col) => rows.some((r) => col.cell(r)));
  const source = (r: Row) => cite([{ text: citedAs(r.c, records) }], [r.c.handle]);
  const groups = new Map<string, WriteUpRun[][]>();
  for (const r of rows) {
    const says = [r.type && evidencePhrase(r.type), factPhrase(r.fact)].filter(Boolean).join(", ");
    groups.set(r.title, [...(groups.get(r.title) ?? []), [...source(r), ...(says ? [{ text: `: ${says}` }] : [])]]);
  }
  return {
    kind: "table",
    head: [t("Fact"), t("Source"), ...columns.map((c) => c.head)],
    rows: rows.map((r) => [[{ text: r.title }], source(r), ...columns.map((c) => [{ text: c.cell(r) }])]),
    groups: [...groups].map(([title, items]) => ({ title, items })),
  };
}

export function caseWriteUp({ file, records, citationLines, allCitations, dateText = shortDate }: WriteUpInput): WriteUpBlock[] {
  const onBoard = new Set(file.cards.map((c) => c.handle));
  const { pinned, people, families, events } = factsOf(file, records);

  // Endnotes, numbered in the order they're first cited.
  const numbers = new Map<string, number>();
  const endnotes: WriteUpBlock[] = [];
  const noteFor = (citation: string): number | null => {
    if (!allCitations && !onBoard.has(citation)) return null;
    const known = numbers.get(citation);
    if (known) return known;
    const lines = records[citation] ? citationLines(citation) : null;
    if (!lines?.length) return null;
    const n = numbers.size + 1;
    numbers.set(citation, n);
    const says = evidenceLine(records[citation], records);
    endnotes.push({ kind: "endnote", n, lines: says ? [...lines, [{ text: says }]] : lines });
    return n;
  };
  const cite = (runs: WriteUpRun[], citations: string[]): WriteUpRun[] => {
    const ns = [...new Set(citations.map(noteFor).filter((n): n is number => n !== null))];
    return [...runs, ...ns.map((n) => ({ text: String(n), note: n }))];
  };

  const out: WriteUpBlock[] = [{ kind: "title", text: file.name.trim() || t("Untitled case") }];
  if (file.question.trim()) out.push({ kind: "para", runs: [{ text: file.question.trim(), italic: true }] });
  out.push({ kind: "para", runs: [{ text: `${t("Status")}: `, bold: true }, { text: t(STATUS[file.status] ?? "Open") }] });
  if (file.conclusion.trim()) out.push({ kind: "heading", text: t("Conclusion") }, ...paragraphs(file.conclusion));
  if (file.description.trim()) out.push({ kind: "heading", text: t("Notes on the case") }, ...paragraphs(file.description));

  if (people.length || families.length) {
    out.push({ kind: "heading", text: t("Who's involved") });
    for (const r of [...people, ...families]) {
      const span = r._class === "Person" ? subtitleOf(r.handle, records) : "";
      out.push({ kind: "item", runs: cite([{ text: span ? `${titleOf(r.handle, records)} (${span})` : titleOf(r.handle, records) }], citationsOf(r)) });
    }
  }

  if (events.length) {
    out.push({ kind: "heading", text: t("What happened") });
    const sorted = events.map((e, i) => ({ e, i })).sort((a, b) => sortval(a.e) - sortval(b.e) || a.i - b.i);
    for (const { e } of sorted) {
      const place = records[e.place as string];
      const desc = typeof e.description === "string" ? e.description.trim() : "";
      const title = titleOf(e.handle, records);
      const parts = [dateText(e.date), place ? titleOf(place.handle, records) : ""].filter(Boolean);
      const text = `${title}${parts.length ? `, ${parts.join(", ")}` : ""}${desc && desc !== title ? ` (${desc})` : ""}.`;
      out.push({ kind: "item", runs: cite([{ text }], citationsOf(e)) });
    }
  }

  const evidence = pinned.filter((r) => r._class === "Source" || r._class === "Citation" || r._class === "Media" || (r._class === "Note" && !isWriteUp(r)));
  if (evidence.length) {
    out.push({ kind: "heading", text: t("Evidence") });
    const item = (r: GrampsRecord): WriteUpBlock => {
      const sub = r._class === "Citation" ? "" : subtitleOf(r.handle, records);
      // By its source as well when it's only a page or an entry.
      const text = r._class === "Citation" && r.page ? citedAs(r, records) : `${titleOf(r.handle, records)}${sub ? `, ${sub}` : ""}`;
      const facts = r._class === "Citation" ? citationFacts(r).map(({ fact }) => [{ text: factLine(fact, records) }]) : [];
      return { kind: "item", runs: cite([{ text }], r._class === "Citation" ? [r.handle] : citationsOf(r)), ...(facts.length ? { sub: facts } : {}) };
    };
    // Grouped by source type once any has one. Photos and notes have none.
    const typed = evidence.filter((r) => r._class === "Source" || r._class === "Citation").map((r) => ({ r, type: effectiveSourceType(r, records) }));
    if (typed.some((x) => x.type)) {
      const own = [...new Set(typed.map((x) => x.type))].filter((x) => x && !SOURCE_TYPES.some((s) => s === x));
      for (const type of [...SOURCE_TYPES, ...own, ""]) {
        const group = typed.filter((x) => x.type === type);
        if (group.length) out.push({ kind: "subheading", text: type ? evidenceWord(type) : t("Not specified") }, ...group.map((x) => item(x.r)));
      }
      const rest = evidence.filter((r) => r._class === "Media" || r._class === "Note");
      if (rest.length) out.push({ kind: "subheading", text: t("Photos, documents and notes") }, ...rest.map(item));
    } else out.push(...evidence.map(item));
  }

  const told = [...new Set([...onBoard, ...(allCitations ? writeUpCitations(file, records) : [])])]
    .map((h) => records[h])
    .filter((r): r is GrampsRecord => r?._class === "Citation");
  const table = factsTable(told, records, cite);
  if (table) out.push({ kind: "heading", text: t("Facts and their evidence") }, table);

  const notes = file.stickies.filter((s) => s.text.trim());
  if (notes.length) {
    out.push({ kind: "heading", text: t("Research notes") });
    for (const s of notes) {
      const about = (s.about ?? []).filter((h) => records[h]).map((h) => titleOf(h, records));
      out.push({ kind: "item", runs: [{ text: s.text.trim().replace(/\s*\n\s*/g, " ") }, ...(about.length ? [{ text: ` (${t("about {records}").replace("{records}", about.join(", "))})`, italic: true }] : [])] });
    }
  }

  if (endnotes.length) out.push({ kind: "heading", text: t("Notes") }, ...endnotes);
  return out;
}

const runsText = (runs: TemplateRun[]) => runs.map((r) => r.text).join("");

/** The number to raise at `i`, set off from one right before it: "1,2",
 * which would otherwise read as twelve. */
export function raisedNote(runs: WriteUpRun[], i: number): string {
  return `${runs[i - 1]?.note ? "," : ""}${runs[i].note}`;
}

/** Plain text: endnote numbers in brackets, list items with a dash. */
export function writeUpText(blocks: WriteUpBlock[]): string {
  const out: string[] = [];
  const text = (runs: WriteUpRun[]) => runs.map((r) => (r.note ? `[${r.note}]` : r.text)).join("");
  for (const b of blocks) {
    if (b.kind === "title") out.push(b.text, "");
    else if (b.kind === "heading" || b.kind === "subheading") out.push("", b.text, "");
    else if (b.kind === "para") out.push(text(b.runs), "");
    else if (b.kind === "item") out.push(`- ${text(b.runs)}`, ...(b.sub ?? []).map((s) => `  - ${text(s)}`));
    else if (b.kind === "table") for (const g of b.groups) out.push(g.title, ...g.items.map((i) => `- ${text(i)}`), "");
    else out.push(`${b.n}. ${b.lines.map(runsText).join("\n   ")}`);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** HTML for a rich copy: headings, lists, the table, raised endnote numbers. */
export function writeUpHtml(blocks: WriteUpBlock[]): string {
  const run = (r: WriteUpRun, i: number, runs: WriteUpRun[]) => {
    if (r.note) return `<sup>${raisedNote(runs, i)}</sup>`;
    let html = escapeHtml(r.text);
    if (r.italic) html = `<i>${html}</i>`;
    if (r.bold) html = `<b>${html}</b>`;
    return html;
  };
  const out: string[] = [];
  let open: "ul" | "ol" | null = null;
  const to = (tag: "ul" | "ol" | null) => {
    if (open === tag) return;
    if (open) out.push(`</${open}>`);
    if (tag) out.push(`<${tag}>`);
    open = tag;
  };
  for (const b of blocks) {
    if (b.kind === "item") {
      to("ul");
      const sub = b.sub?.length ? `<ul>${b.sub.map((s) => `<li>${s.map(run).join("")}</li>`).join("")}</ul>` : "";
      out.push(`<li>${b.runs.map(run).join("")}${sub}</li>`);
    } else if (b.kind === "endnote") {
      to("ol");
      out.push(`<li value="${b.n}">${b.lines.map((l) => l.map(run).join("")).join("<br>")}</li>`);
    } else {
      to(null);
      if (b.kind === "title") out.push(`<h1>${escapeHtml(b.text)}</h1>`);
      else if (b.kind === "heading") out.push(`<h2>${escapeHtml(b.text)}</h2>`);
      else if (b.kind === "subheading") out.push(`<h3>${escapeHtml(b.text)}</h3>`);
      else if (b.kind === "table") {
        const row = (cells: string[], tag: "th" | "td") => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join("")}</tr>`;
        out.push(`<table border="1" cellspacing="0" cellpadding="4" style="border-collapse: collapse"><thead>${row(b.head.map(escapeHtml), "th")}</thead><tbody>${b.rows.map((r) => row(r.map((c) => c.map(run).join("")), "td")).join("")}</tbody></table>`);
      }
      else out.push(`<p>${b.runs.map(run).join("")}</p>`);
    }
  }
  to(null);
  return out.join("\n");
}
