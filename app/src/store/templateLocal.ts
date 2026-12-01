// Citation templates written out in the browser, from records already in
// memory, instead of asking the server to select each expression. That
// lets a template be shown for records that aren't saved yet (the Evidence
// Board's loose ends, "Got a lead?"'s preview) and for any template at
// once, without a request per template.
//
// Only the expressions templates are documented to use are evaluated
// here: a path of field names, list indexes (`[0]`), entries by type
// (`attribute_list['Film']`), and GOQL's relationships and collections
// (`source.`, `repositories[0].`). Anything else (a function call, a
// comparison, a comprehension) isn't: renderTemplateLocal() then gives
// null and the caller falls back to the server (renderTemplateFor), which
// runs the whole of GOQL. The same goes for a record the path reaches
// that isn't in memory.
//
// The relationship and collection tables mirror GOQL's own
// (query.py's _RELATIONSHIPS and _COLLECTIONS); templateLocal.test.ts
// checks their names and targets against data/goqlVocabulary.json, so a
// GOQL upgrade that changes them shows up as a failing test.
import { GRAMPS_TYPE_TABLES, type GrampsTypeTable } from "../data/grampsTypeTables";
import { formatTemplateValue } from "./citationTemplate";
import { parseTemplate, renderTemplateRuns, templateExpressions, type CitationTemplate, type TemplateRun } from "./citationTemplateSyntax";
import { loadRecords, type Records } from "./board/records";

type Json = Record<string, unknown>;
/** A record by handle, or undefined when it isn't in memory. */
export type RecordLookup = (handle: string) => Json | undefined;

/** One step from a record's own JSON to a handle: a field, a list index,
 * a field holding an index into a list (Person's birth_ref_index). */
type HandleStep = string | number | { indexFrom: string };

/** A one-to-one relationship: `record.<name>` is the record whose handle
 * is at `path`. */
export const RELATIONSHIPS: Record<string, Record<string, { target: string; path: HandleStep[] }>> = {
  Person: {
    birth: { target: "Event", path: ["event_ref_list", { indexFrom: "birth_ref_index" }, "ref"] },
    death: { target: "Event", path: ["event_ref_list", { indexFrom: "death_ref_index" }, "ref"] },
  },
  Family: {
    father: { target: "Person", path: ["father_handle"] },
    mother: { target: "Person", path: ["mother_handle"] },
  },
  Event: { place: { target: "Place", path: ["place"] } },
  Citation: { source: { target: "Source", path: ["source_handle"] } },
  Place: { enclosed_by: { target: "Place", path: ["placeref_list", 0, "ref"] } },
};

/** A one-to-many collection: `record.<name>[i]` is the record whose handle
 * is entry i of `list` (its `ref` when `ref` is set, else the entry). */
type Collection = { target: string; list: string; ref?: "ref" };
const generic = (on: { notes?: boolean; citations?: boolean; media?: boolean; tags?: boolean }): Record<string, Collection> => ({
  ...(on.notes ? { notes: { target: "Note", list: "note_list" } } : {}),
  ...(on.citations ? { citations: { target: "Citation", list: "citation_list" } } : {}),
  ...(on.media ? { media: { target: "Media", list: "media_list", ref: "ref" as const } } : {}),
  ...(on.tags ? { tags: { target: "Tag", list: "tag_list" } } : {}),
});
export const COLLECTIONS: Record<string, Record<string, Collection>> = {
  Person: {
    ...generic({ notes: true, citations: true, media: true, tags: true }),
    families: { target: "Family", list: "family_list" },
    parent_families: { target: "Family", list: "parent_family_list" },
    associations: { target: "Person", list: "person_ref_list", ref: "ref" },
    events: { target: "Event", list: "event_ref_list", ref: "ref" },
  },
  Family: {
    ...generic({ notes: true, citations: true, media: true, tags: true }),
    children: { target: "Person", list: "child_ref_list", ref: "ref" },
    events: { target: "Event", list: "event_ref_list", ref: "ref" },
  },
  Event: generic({ notes: true, citations: true, media: true, tags: true }),
  Place: { ...generic({ notes: true, citations: true, media: true, tags: true }), enclosing_places: { target: "Place", list: "placeref_list", ref: "ref" } },
  Source: { ...generic({ notes: true, media: true, tags: true }), repositories: { target: "Repository", list: "reporef_list", ref: "ref" } },
  Citation: generic({ notes: true, media: true, tags: true }),
  Repository: generic({ notes: true, tags: true }),
  Media: generic({ notes: true, citations: true, tags: true }),
  Note: generic({ tags: true }),
};

/** GOQL collections not evaluated here (they need more than a list of
 * handles on the record itself): an expression using one goes to the server. */
export const SERVER_ONLY = new Set(["backlinks", "child_refs", "event_refs", "siblings"]);

type Step = { k: "name"; name: string } | { k: "index"; i: number } | { k: "type"; name: string };

const PATH_TOKEN = /\s*(?:\.?\s*([A-Za-z_][A-Za-z0-9_]*)|\[\s*(-?\d+)\s*\]|\[\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*\])/y;

/** `expr` as path steps, or null when it's more than a path. */
export function parsePath(expr: string): Step[] | null {
  const steps: Step[] = [];
  const text = expr.trim();
  PATH_TOKEN.lastIndex = 0;
  let at = 0;
  while (at < text.length) {
    PATH_TOKEN.lastIndex = at;
    const m = PATH_TOKEN.exec(text);
    if (!m) return null;
    // A name needs a dot before it, except the first.
    const dotted = m[0].trimStart().startsWith(".");
    if (m[1] !== undefined) {
      if (steps.length ? !dotted : dotted) return null;
      steps.push({ k: "name", name: m[1] });
    } else if (m[2] !== undefined) {
      if (!steps.length) return null;
      steps.push({ k: "index", i: Number(m[2]) });
    } else {
      if (!steps.length) return null;
      steps.push({ k: "type", name: (m[3] ?? m[4]).replace(/\\(.)/g, "$1") });
    }
    at = PATH_TOKEN.lastIndex;
  }
  return steps.length ? steps : null;
}

/** Why an expression couldn't be evaluated here. */
export type NotLocal = { reason: "unsupported" } | { reason: "missing"; handle: string };

class Stop extends Error {
  constructor(readonly why: NotLocal) {
    super(why.reason);
  }
}

/** Entry `i` of `list`, counting from the end when negative (as in Python). */
const entry = (list: unknown[], i: number): unknown => list[i < 0 ? list.length + i : i];

const isRecord = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v) && typeof (v as Json)._class === "string" && typeof (v as Json).handle === "string";

function load(handle: unknown, lookup: RecordLookup): Json | null {
  if (typeof handle !== "string" || !handle) return null;
  const record = lookup(handle);
  if (!record) throw new Stop({ reason: "missing", handle });
  return record;
}

function handleAt(record: Json, path: HandleStep[]): unknown {
  let v: unknown = record;
  for (const step of path) {
    if (v == null) return null;
    const key = typeof step === "object" ? (record[step.indexFrom] as number) : step;
    if (typeof key === "number" && (!Array.isArray(v) || key < 0)) return null;
    v = (v as Record<string | number, unknown>)[key];
  }
  return v;
}

/** Does a typed entry (an attribute, a URL, ...) have type `name`? A
 * custom type matches on its stored name; a built-in name (Occupation)
 * also matches its number, as GOQL does. */
function hasType(entry: unknown, name: string): boolean {
  const type = (entry as Json | null)?.type as { _class?: string; string?: string; value?: number } | undefined;
  if (!type || typeof type !== "object") return false;
  if (type.string === name) return true;
  const table = GRAMPS_TYPE_TABLES[type._class as GrampsTypeTable];
  return !!table && table[name] !== undefined && table[name] === type.value && !type.string;
}

/** `expr` evaluated against `record` (internal form, as stored), with
 * records it reaches through relationships from `lookup`. A missing field
 * or an index past the end is null, as in GOQL. */
export function evaluatePath(expr: string, record: Json, lookup: RecordLookup): { value: unknown } | NotLocal {
  const steps = parsePath(expr);
  if (!steps) return { reason: "unsupported" };
  try {
    let v: unknown = record;
    // A collection reached but not yet indexed: its records' handles.
    let pending: { handles: unknown[] } | null = null;
    for (const step of steps) {
      if (pending) {
        if (step.k !== "index") throw new Stop({ reason: "unsupported" });
        const h = entry(pending.handles, step.i);
        pending = null;
        v = h === undefined ? null : load(h, lookup);
        continue;
      }
      if (v == null) return { value: null };
      if (step.k === "name") {
        if (isRecord(v)) {
          const rel = RELATIONSHIPS[v._class as string]?.[step.name];
          if (rel) {
            v = load(handleAt(v, rel.path), lookup);
            continue;
          }
          const col = COLLECTIONS[v._class as string]?.[step.name];
          if (col) {
            const list = Array.isArray(v[col.list]) ? (v[col.list] as unknown[]) : [];
            pending = { handles: list.map((e) => (col.ref ? (e as Json | null)?.ref : e)) };
            continue;
          }
          if (SERVER_ONLY.has(step.name)) throw new Stop({ reason: "unsupported" });
        }
        v = typeof v === "object" && !Array.isArray(v) ? (v as Json)[step.name] ?? null : null;
      } else if (step.k === "index") {
        v = Array.isArray(v) ? entry(v, step.i) ?? null : null;
      } else {
        v = Array.isArray(v) ? v.find((e) => hasType(e, step.name)) ?? null : null;
      }
    }
    // A collection left unindexed is a list of records: nothing a template writes.
    return { value: pending ? null : v };
  } catch (err) {
    if (err instanceof Stop) return err.why;
    throw err;
  }
}

/** Template line `source` for `record`, as styled runs, or null when an
 * expression in it can't be evaluated here (see the module comment). */
export function renderTemplateLocal(source: string, record: Json, lookup: RecordLookup): TemplateRun[] | null {
  let nodes;
  try {
    nodes = parseTemplate(source);
  } catch {
    return null;
  }
  const values = new Map<string, string>();
  for (const expr of templateExpressions(nodes)) {
    const result = evaluatePath(expr, record, lookup);
    if (!("value" in result)) return null;
    values.set(expr, formatTemplateValue(expr, result.value));
  }
  return renderTemplateRuns(nodes, values);
}

/** A template's lines for one citation, as the server's would be: the
 * source line against `handles.source`, the citation line against
 * `handles.citation` (either left out: no such line), empty lines
 * dropped. Null when either can't be written here, including when the
 * record itself isn't in memory. */
export function templateLines(template: CitationTemplate, handles: { source?: string | null; citation?: string | null }, lookup: RecordLookup): TemplateRun[][] | null {
  const line = (source: string, handle: string | null | undefined): TemplateRun[] | null => {
    if (!handle || !source.trim()) return [];
    const record = lookup(handle);
    return record ? renderTemplateLocal(source, record, lookup) : null;
  };
  const sourceLine = line(template.source, handles.source);
  const citationLine = line(template.citation, handles.citation);
  if (!sourceLine || !citationLine) return null;
  return [sourceLine, citationLine].filter((l) => l.some((run) => run.text));
}

/** Loads, as stored, what citation templates reach: `citations`, their
 * sources and `sources`, and those sources' repositories. What isn't
 * loaded (a private record, notes or media a template names) is left to
 * the server by templateLines(). */
export async function loadTemplateRecords(citations: string[], sources: string[]): Promise<Records> {
  const records: Records = citations.length ? await loadRecords("Citation", citations) : {};
  const sourceHandles = [...new Set([...sources, ...Object.values(records).map((c) => c.source_handle).filter((h): h is string => typeof h === "string" && !!h)])];
  Object.assign(records, sourceHandles.length ? await loadRecords("Source", sourceHandles) : {});
  const repos = new Set<string>();
  for (const h of sourceHandles) {
    for (const ref of (records[h]?.reporef_list as { ref?: string }[] | undefined) ?? []) if (ref?.ref) repos.add(ref.ref);
  }
  Object.assign(records, repos.size ? await loadRecords("Repository", [...repos]) : {});
  return records;
}
