// Citations written out as a numbered bibliography, the way Gramps'
// reports print endnotes: each source once, numbered, with the citations
// of it lettered below (1. Source / a. page, date). Every citation is
// written exactly as its own panel writes it: as pasted, else this
// citation's format, else its source's, else the tree's.
//
// Two callers: a Gramplet's bibliography(...) (CitationBibliography.tsx),
// listed in citationSort.ts's order (by repository, source, date, page),
// and a blog post's PDF (blogPdf.ts), listed in the order the post first
// mentions each one -- the way a report numbers its endnotes -- with the
// marks ("1a") the text refers to them by.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { chooseCitationFormat, type CitationFormatChoice, type DisplaySettings } from "./displaySettings";
import {
  attributeText,
  CITATION_TEMPLATE_ATTRIBUTE,
  citationFormatRequest,
  sourceMediaType,
  formatCitationText,
  formatSourceText,
} from "./citationFormat";
import { renderTemplateFor, selectForHandles, type TemplateRun } from "./citationTemplate";
import { compareCitationKeys, type CitationSortKey } from "./citationSort";
import { CITATION_VIEW, SOURCE_VIEW } from "./views";

/** Handles per request -- a person with hundreds of citations still makes
 * only a few requests. */
const CHUNK = 200;

const CITATION_FIELDS = ["page", "date", "confidence", "attribute_list", "source_handle", "private"];
const SOURCE_FIELDS = ["title", "author", "pubinfo", "abbrev", "attribute_list", "reporef_list", "repositories[0].name", "private"];

export interface CitationRow {
  handle: string;
  page?: string;
  date?: GrampsDate;
  confidence?: number;
  attributes: unknown;
  source: string | null;
  private: boolean;
}

export interface SourceRow {
  handle: string;
  title?: string;
  author?: string;
  pubinfo?: string;
  abbrev?: string;
  attributes: unknown;
  callNumber?: string;
  repositoryName?: string | null;
  /** Its first repository reference's Media type (sourceMediaType), "" for none. */
  mediaType?: string;
  private: boolean;
}

export interface BibliographyData {
  citations: Map<string, CitationRow>;
  sources: Map<string, SourceRow>;
}

/** One numbered entry, written out: `head` is the source line (or a
 * pasted citation's whole text), `subs` its lettered citations. */
export interface BibliographyBlock {
  number: string;
  head: TemplateRun[];
  target: { objectType: "source" | "citation"; handle: string };
  subs: { letter: string; line: TemplateRun[]; handle: string }[];
}

export interface Bibliography {
  blocks: BibliographyBlock[];
  /** What the text calls each cited record: "1a" for a citation lettered
   * under source 1, "3" for a pasted citation or a source cited on its
   * own. A record left out (private, deleted, nothing to write) has none. */
  marks: Map<string, string>;
}

/** One numbered entry: a source with its citations, or a citation with
 * manual text (which is a whole citation on its own). */
type Entry =
  | { kind: "source"; source: SourceRow; choice: CitationFormatChoice; citations: { row: CitationRow; choice: CitationFormatChoice }[] }
  | { kind: "manual"; row: CitationRow; text: string };

async function selectChunked(endpoint: string, handles: string[], fields: string[], signal?: AbortSignal) {
  const out = new Map<string, Map<string, unknown>>();
  for (let i = 0; i < handles.length; i += CHUNK) {
    const part = await selectForHandles(endpoint, handles.slice(i, i + CHUNK), fields, signal);
    for (const [h, v] of part) out.set(h, v);
  }
  return out;
}

async function renderChunked(endpoint: string, template: string, handles: string[], signal?: AbortSignal) {
  const out = new Map<string, TemplateRun[]>();
  for (let i = 0; i < handles.length; i += CHUNK) {
    const part = await renderTemplateFor(endpoint, template, handles.slice(i, i + CHUNK), signal);
    for (const [h, v] of part) out.set(h, v);
  }
  return out;
}

/** The citations, then their sources (and `sourceHandles`, sources cited
 * on their own): two batched requests. A record the server didn't return
 * (private to this user, deleted) is simply missing from the maps. */
export async function fetchBibliographyData(
  citationHandles: string[],
  signal?: AbortSignal,
  sourceHandles: string[] = [],
): Promise<BibliographyData> {
  const rawCitations = await selectChunked(CITATION_VIEW.endpoint, citationHandles, CITATION_FIELDS, signal);
  const citations = new Map<string, CitationRow>();
  for (const [handle, v] of rawCitations) {
    citations.set(handle, {
      handle,
      page: v.get("page") as string | undefined,
      date: v.get("date") as GrampsDate | undefined,
      confidence: v.get("confidence") as number | undefined,
      attributes: v.get("attribute_list"),
      source: (v.get("source_handle") as string) || null,
      private: Boolean(v.get("private")),
    });
  }
  const wanted = [...new Set([...[...citations.values()].map((c) => c.source).filter((h): h is string => !!h), ...sourceHandles])];
  const rawSources = await selectChunked(SOURCE_VIEW.endpoint, wanted, SOURCE_FIELDS, signal);
  const sources = new Map<string, SourceRow>();
  for (const [handle, v] of rawSources) {
    const refs = v.get("reporef_list") as { call_number?: string }[] | undefined;
    sources.set(handle, {
      handle,
      title: v.get("title") as string | undefined,
      author: v.get("author") as string | undefined,
      pubinfo: v.get("pubinfo") as string | undefined,
      abbrev: v.get("abbrev") as string | undefined,
      attributes: v.get("attribute_list"),
      callNumber: refs?.[0]?.call_number,
      mediaType: sourceMediaType({ reporef_list: refs }),
      repositoryName: (v.get("repositories[0].name") as string | null | undefined) ?? null,
      private: Boolean(v.get("private")),
    });
  }
  return { citations, sources };
}

function sortKey(row: CitationRow | null, source: SourceRow | undefined): CitationSortKey {
  return {
    repository: source?.repositoryName ?? null,
    sourceHandle: source?.handle ?? null,
    sourceTitle: source?.title ?? "",
    sortval: row?.date?.sortval,
    page: row?.page,
  };
}

/** A cited record, in `order`: a citation, or a source cited on its own. */
export interface CitedRecord {
  objectType: "citation" | "source";
  handle: string;
}

function buildEntries(settings: DisplaySettings, cited: CitedRecord[], data: BibliographyData, sorted: boolean): Entry[] {
  const entries: Entry[] = [];
  const bySource = new Map<string, Extract<Entry, { kind: "source" }>>();
  const sourceEntry = (source: SourceRow) => {
    let entry = bySource.get(source.handle);
    if (!entry) {
      const sourceAsks = attributeText(source.attributes, CITATION_TEMPLATE_ATTRIBUTE);
      entry = { kind: "source", source, choice: chooseCitationFormat(settings, sourceAsks, source.mediaType).choice, citations: [] };
      bySource.set(source.handle, entry);
      entries.push(entry);
    }
    return entry;
  };
  const seen = new Set<string>();
  const items: ({ row: CitationRow; source: SourceRow | undefined } | { row: null; source: SourceRow })[] = [];
  for (const rec of cited) {
    if (seen.has(rec.handle)) continue;
    seen.add(rec.handle);
    if (rec.objectType === "source") {
      const source = data.sources.get(rec.handle);
      if (source) items.push({ row: null, source });
      continue;
    }
    const row = data.citations.get(rec.handle);
    if (row) items.push({ row, source: row.source ? data.sources.get(row.source) : undefined });
  }
  // Sorted first, so sources are numbered (and their citations lettered)
  // in that order; a citation with pasted text takes its place among them.
  if (sorted) {
    items.sort((a, b) => compareCitationKeys(sortKey(a.row, a.source), sortKey(b.row, b.source)));
  }
  for (const { row, source } of items) {
    if (!row) {
      sourceEntry(source);
      continue;
    }
    const { pasted, requested } = citationFormatRequest(row.attributes, source?.attributes);
    if (pasted) {
      entries.push({ kind: "manual", row, text: pasted });
      continue;
    }
    if (!source) continue;
    sourceEntry(source).citations.push({ row, choice: chooseCitationFormat(settings, requested, source.mediaType).choice });
  }
  return entries;
}

export const letter = (i: number) => (i < 26 ? String.fromCharCode(97 + i) : `${String.fromCharCode(97 + Math.floor(i / 26) - 1)}${String.fromCharCode(97 + (i % 26))}`);

/** Writes the entries out: built-in formats here, templates by the server
 * (one batched request per template and line). `order` "sorted" is
 * citationSort.ts's order; "given" numbers sources in the order `cited`
 * first mentions them, and letters citations the same way. */
export async function buildBibliography(
  settings: DisplaySettings,
  cited: CitedRecord[],
  data: BibliographyData,
  options: { order: "sorted" | "given"; signal?: AbortSignal },
): Promise<Bibliography> {
  const entries = buildEntries(settings, cited, data, options.order === "sorted");
  const signal = options.signal;

  const sourceJobs = new Map<string, { template: string; handles: string[] }>();
  const citationJobs = new Map<string, { template: string; handles: string[] }>();
  for (const entry of entries) {
    if (entry.kind !== "source") continue;
    const st = entry.choice.template;
    if (st?.source.trim()) {
      const job = sourceJobs.get(st.id) ?? { template: st.source, handles: [] };
      job.handles.push(entry.source.handle);
      sourceJobs.set(st.id, job);
    }
    for (const { row, choice } of entry.citations) {
      const ct = choice.template;
      if (!ct?.citation.trim()) continue;
      const job = citationJobs.get(ct.id) ?? { template: ct.citation, handles: [] };
      job.handles.push(row.handle);
      citationJobs.set(ct.id, job);
    }
  }
  // Keyed by template id + handle, since one record can't use two formats here.
  const templatedSources = new Map<string, TemplateRun[]>();
  const templatedCitations = new Map<string, TemplateRun[]>();
  await Promise.all([
    ...[...sourceJobs].map(async ([id, job]) => {
      for (const [h, runs] of await renderChunked(SOURCE_VIEW.endpoint, job.template, job.handles, signal)) {
        templatedSources.set(`${id}\u0000${h}`, runs);
      }
    }),
    ...[...citationJobs].map(async ([id, job]) => {
      for (const [h, runs] of await renderChunked(CITATION_VIEW.endpoint, job.template, job.handles, signal)) {
        templatedCitations.set(`${id}\u0000${h}`, runs);
      }
    }),
  ]);

  const sourceLine = (entry: Extract<Entry, { kind: "source" }>): TemplateRun[] => {
    const tpl = entry.choice.template;
    if (tpl) return templatedSources.get(`${tpl.id}\u0000${entry.source.handle}`) ?? [];
    const s = entry.source;
    const repository = s.repositoryName != null ? { name: s.repositoryName, callNumber: s.callNumber } : null;
    const text = formatSourceText(entry.choice.formatter ?? "legacy", s, repository);
    return text ? [{ text }] : [];
  };
  const citationLine = (row: CitationRow, choice: CitationFormatChoice): TemplateRun[] => {
    if (choice.template) return templatedCitations.get(`${choice.template.id}\u0000${row.handle}`) ?? [];
    const text = formatCitationText({ page: row.page, date: row.date, confidence: row.confidence });
    return text ? [{ text }] : [];
  };

  const marks = new Map<string, string>();
  const blocks = entries.map((entry, i): BibliographyBlock => {
    const n = String(i + 1);
    if (entry.kind === "manual") {
      marks.set(entry.row.handle, n);
      return { number: `${n}.`, head: [{ text: entry.text }], target: { objectType: "citation", handle: entry.row.handle }, subs: [] };
    }
    marks.set(entry.source.handle, n);
    const subs = entry.citations
      .map(({ row, choice }) => ({ line: citationLine(row, choice), handle: row.handle }))
      .filter((sub) => {
        // A citation with nothing of its own to write (no page, no date)
        // is still that source: the text points at the source's number.
        if (!sub.line.length) marks.set(sub.handle, n);
        return sub.line.length;
      })
      .map((sub, j) => {
        marks.set(sub.handle, `${n}${letter(j)}`);
        return { ...sub, letter: `${letter(j)}.` };
      });
    return { number: `${n}.`, head: sourceLine(entry), target: { objectType: "source", handle: entry.source.handle }, subs };
  });
  return { blocks, marks };
}
