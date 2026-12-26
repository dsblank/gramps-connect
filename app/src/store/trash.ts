// View > Trash (TrashView.tsx): the tree's deleted records, newest first.
//
// Nothing is moved anywhere on delete. gramps-web-api's change history
// already keeps every deleted record's data, so this reads the history
// backwards for deletes, leaving out records that something newer touched:
// those were restored, or deleted again later and are listed for that.
//
// The server can't list deletes only, so it's read a page at a time, without
// the records' data, and only as far back as is asked for. The names come
// from each deleted record's own history, for the few that are shown.
import { API_BASE } from "../config";
import { summaryLine } from "../components/related/summary";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { loadRecords } from "./board/records";
import { typeName } from "./board/view";
import { dataBeforeLastChange } from "./recordLinks";
import { parseTopicMessageText } from "./topicText";

export interface TrashEntry {
  /** The change that deleted them. */
  id: number;
  /** Unix seconds. */
  timestamp: number;
  user: string | null;
  description: string;
  /** What's still deleted, the record the delete was about first. */
  records: { cls: string; handle: string }[];
}

export interface TrashScan {
  entries: TrashEntry[];
  /** Records changed in the part read so far. */
  seen: Set<string>;
  /** Oldest change read. */
  beforeId: number | null;
  /** When that was, Unix seconds. */
  backTo: number | null;
  /** The whole history has been read. */
  done: boolean;
}

export const newTrashScan = (): TrashScan => ({ entries: [], seen: new Set(), beforeId: null, backTo: null, done: false });

interface RawTransaction {
  id: number;
  timestamp: number;
  description?: string | null;
  changes: { obj_class: string | number; obj_handle: string; trans_type: number }[];
  connection?: { user?: { name: string | null } | null } | null;
}

const ADDED = 0;
const DELETED = 2;
/** gramps.gen.db.REFERENCE_KEY: backlink bookkeeping, not a record. */
const REFERENCE_CLASS = "7";

/** Pure: `scan` with the next (older) transactions, newest first, read. */
export function readTransactions(scan: TrashScan, transactions: RawTransaction[], done: boolean): TrashScan {
  const seen = new Set(scan.seen);
  const entries = [...scan.entries];
  for (const tx of transactions) {
    const touched = new Map<string, { cls: string; handle: string; first: number; last: number }>();
    for (const c of tx.changes) {
      const cls = String(c.obj_class);
      if (cls === REFERENCE_CLASS) continue;
      const key = `${cls}:${c.obj_handle}`;
      const known = touched.get(key);
      if (known) known.last = c.trans_type;
      else touched.set(key, { cls, handle: c.obj_handle, first: c.trans_type, last: c.trans_type });
    }
    const records = [...touched]
      .filter(([key, r]) => r.last === DELETED && r.first !== ADDED && !seen.has(key))
      .map(([, { cls, handle }]) => ({ cls, handle }));
    for (const key of touched.keys()) seen.add(key);
    if (!records.length) continue;
    const description = tx.description ?? "";
    // "Delete Source" also deletes the source's citations, and lists them first.
    records.sort((a, b) => Number(description === `Delete ${b.cls}`) - Number(description === `Delete ${a.cls}`));
    entries.push({ id: tx.id, timestamp: tx.timestamp, user: tx.connection?.user?.name ?? null, description, records });
  }
  const last = transactions[transactions.length - 1];
  return { entries, seen, beforeId: last?.id ?? scan.beforeId, backTo: last?.timestamp ?? scan.backTo, done };
}

const PAGE = 100;
/** Changes read per "Look further back", at most. */
const MAX_PAGES = 10;

/** Reads on from `scan` until `wanted` more deletes turn up, or it has read
 * MAX_PAGES, or there's no more. */
export async function scanFurther(token: string, scan: TrashScan, wanted = 20): Promise<TrashScan> {
  const enough = scan.entries.length + wanted;
  for (let page = 0; page < MAX_PAGES && !scan.done && scan.entries.length < enough; page++) {
    const params = new URLSearchParams({ sort: "-id", page: "1", pagesize: String(PAGE) });
    if (scan.beforeId !== null) params.set("before_id", String(scan.beforeId));
    const res = await apiFetch(`${API_BASE}/api/transactions/history/?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    const transactions = (await res.json()) as RawTransaction[];
    scan = readTransactions(scan, transactions, transactions.length < PAGE);
  }
  return scan;
}

/** "Delete Person" says no more than the list does; "Merge Places" does. */
export function isPlainDelete(entry: TrashEntry): boolean {
  return /^delete\b/i.test(entry.description);
}

export interface TrashName {
  /** A VIEWS key, for its icon and label ("story" for a story's note). */
  type: string;
  name: string;
}

const NOTE_VIEWS: Record<string, string> = { story: "story", topic: "topics", "Case File": "casefile" };

/** The names of the first `count` of an entry's records. */
export async function fetchTrashNames(token: string, entry: TrashEntry, count = 3): Promise<TrashName[]> {
  return Promise.all(entry.records.slice(0, count).map(async ({ cls, handle }) => {
    const data = (await dataBeforeLastChange(token, cls, handle)) ?? {};
    return nameDeleted(cls, { ...data, handle });
  }));
}

/** What a deleted record was called, from its stored data. */
export async function nameDeleted(cls: string, data: Record<string, unknown>): Promise<TrashName> {
  const type = cls.toLowerCase();
  if (cls === "Event") return { type, name: summaryLine(type, { ...data, type: typeName(data.type, "EventType") }) };
  if (cls === "Note") {
    const kind = typeName(data.type, "NoteType");
    if (kind === "topic-message") {
      const { message } = parseTopicMessageText((data.text as { string?: string } | undefined)?.string ?? "");
      return { type, name: summaryLine(type, { ...data, text: { string: message } }) };
    }
    const view = NOTE_VIEWS[kind] ?? type;
    return { type: view, name: summaryLine(view, data) };
  }
  // A family is named by its parents and a citation by its source, which
  // are usually still there.
  if (cls === "Family") {
    const parents = [data.father_handle, data.mother_handle].filter((h): h is string => typeof h === "string" && h !== "");
    const people = parents.length ? await loadRecords("Person", parents) : {};
    return { type, name: summaryLine(type, { ...data, father: people[String(data.father_handle)], mother: people[String(data.mother_handle)] }) };
  }
  if (cls === "Citation" && typeof data.source_handle === "string" && data.source_handle) {
    const sources = await loadRecords("Source", [data.source_handle]);
    return { type, name: summaryLine(type, { ...data, source: sources[data.source_handle] }) };
  }
  return { type, name: summaryLine(type, data) };
}
