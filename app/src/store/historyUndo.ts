// Undo from a record's History (related/HistoryButton.tsx): any change in
// the list, not only the latest. A History row is one record's part of a
// change (a transaction); Undo takes back the whole change, as the Undo
// notice right after it would have, through POST /api/transactions/ with
// ?undo=true (postTransaction).
//
// An older change can be undone as long as its records still hold the
// data it left: in one record's History that means undoing the newer rows
// first, newest first. gramps-web-api checks that itself and refuses the whole undo
// otherwise, but only says "something changed"; checkHistoryUndo() looks
// first so the person is told which records, and that the later change
// has to be undone first (newest first) or the record edited by hand.
//
// One thing the server doesn't check: undoing an add deletes the record
// again, even when later changes made other records point at it (a family
// that added the person as a child). That would leave broken links, so
// it's refused here, naming the records that point at it.
//
// The changes are collapsed per record first (mergeUndo.ts's
// collapseChanges): the server checks each change against its own
// after-state, so a record changed twice in one transaction would
// otherwise look changed since.
import { withoutEstimates } from "./lifeEstimate/attributes";
import { API_BASE } from "../config";
import { formatDisplayName } from "./nameDisplay";
import { apiFetch } from "./apiFetch";
import { GRAMPS_CLASSES, loadRecords, NAMESPACE, type GrampsClass } from "./board/records";
import { collapseChanges, historyToItems, type HistoryTransaction } from "./mergeUndo";
import { missingLinks } from "./recordLinks";
import type { TransactionItem } from "./transactionsApi";

/** A change as History recorded it, ready to take back. */
export interface HistoryUndo {
  id: number;
  /** What the change was called ("Move 15 places into London"); empty
   * when History has no description for it. */
  description: string;
  /** Unix seconds. */
  timestamp: number;
  /** Who made it, when known. */
  user: string | null;
  /** One item per record, as the change left it. */
  items: TransactionItem[];
}

/** Why a change can't be undone now. */
export type UndoBlock =
  | { kind: "changed-since"; records: string[] }
  | { kind: "linked"; records: string[]; linkedFrom: string[]; more: number }
  /** It would put back links to these records, deleted since. */
  | { kind: "missing"; records: string[] };

/** The History entry `id` with its records' before and after data, or
 * null when it isn't there (anymore). */
export async function fetchHistoryUndo(token: string, id: number): Promise<HistoryUndo | null> {
  const headers = { Authorization: `Bearer ${token}` };
  const res = await apiFetch(`${API_BASE}/api/transactions/history/${id}?old=1&new=1`, { headers });
  if (!res.ok) return null;
  const tx = (await res.json()) as HistoryTransaction & {
    timestamp?: number;
    connection?: { user?: { name?: string | null } | null } | null;
  };
  // The single-entry route leaves out the description; the list has it.
  let description = "";
  const list = await apiFetch(`${API_BASE}/api/transactions/history/?after_id=${id - 1}&sort=id&page=1&pagesize=1`, { headers });
  if (list.ok) {
    const [first] = (await list.json()) as { id: number; description?: string }[];
    if (first?.id === id) description = first.description ?? "";
  }
  return {
    id,
    description,
    timestamp: tx.timestamp ?? 0,
    user: tx.connection?.user?.name ?? null,
    items: collapseChanges(historyToItems(tx)),
  };
}

/** "[P0123] London" style label for a record, from whatever data is at hand. */
export function recordLabel(item: { _class: string; handle: string }, data?: unknown): string {
  const d = (data ?? {}) as Record<string, unknown>;
  const id = typeof d.gramps_id === "string" && d.gramps_id ? `[${d.gramps_id}]` : "";
  const person = d.primary_name ? formatDisplayName(d.primary_name as Parameters<typeof formatDisplayName>[0]) : "";
  const nameValue = (d.name as { value?: unknown } | undefined)?.value;
  const name =
    person ? person
    : typeof d.name === "string" ? d.name
    : typeof nameValue === "string" ? nameValue
    : typeof d.title === "string" ? d.title
    : typeof d.desc === "string" ? d.desc
    : "";
  return [id, name.trim()].filter(Boolean).join(" ") || `${item._class} ${item.handle.slice(0, 8)}`;
}

function isGrampsClass(cls: string): cls is GrampsClass {
  return (GRAMPS_CLASSES as string[]).includes(cls);
}

/** The records' current data (absent: deleted), by `class:handle`. */
export async function currentRecords(token: string, items: TransactionItem[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  const byClass = new Map<string, string[]>();
  for (const item of items) byClass.set(item._class, [...(byClass.get(item._class) ?? []), item.handle]);
  for (const [cls, handles] of byClass) {
    if (isGrampsClass(cls)) {
      const records = await loadRecords(cls, handles);
      for (const [handle, record] of Object.entries(records)) out.set(`${cls}:${handle}`, record as Record<string, unknown>);
    } else if (cls === "Tag") {
      for (const handle of handles) {
        const res = await apiFetch(`${API_BASE}/api/tags/${encodeURIComponent(handle)}`, { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) out.set(`${cls}:${handle}`, await res.json());
      }
    }
  }
  return out;
}

/** Whether `current` holds the same data as `left`, as gramps-web-api
 * judges it (gramps.gen.merge.diff.diff_items): every field `left` has,
 * at any depth, except the `change` stamp, which every save (an undo
 * too) sets anew. `_class` is a label, not data. */
export function sameData(left: unknown, current: unknown): boolean {
  if (left === current) return true;
  if (Array.isArray(left) && Array.isArray(current)) {
    return left.length === current.length && left.every((v, i) => sameData(v, current[i]));
  }
  if (left && current && typeof left === "object" && typeof current === "object" && !Array.isArray(left) && !Array.isArray(current)) {
    const l = left as Record<string, unknown>;
    const c = current as Record<string, unknown>;
    return Object.keys(l).every((k) => k === "change" || k === "_class" || sameData(l[k], c[k]));
  }
  return false;
}

/** Whether a record is still as the change left it: deleted ones still
 * gone, the rest holding the same data. So after undoing the latest
 * change to a record, the one before it can be undone next. */
export function stillAsLeft(item: TransactionItem, current: Record<string, unknown> | undefined): boolean {
  if (item.type === "delete") return current === undefined;
  if (!current) return false;
  // Estimated dates are worked out again after each save; not an edit.
  if (item._class === "Person") return sameData(withoutEstimates(item.new), withoutEstimates(current));
  return sameData(item.new, current);
}

/** Records outside the change that point at `handle` now. */
async function linkedFrom(
  token: string, cls: GrampsClass, handle: string, inChange: Set<string>,
): Promise<{ cls: GrampsClass; handle: string }[]> {
  const res = await apiFetch(`${API_BASE}/api/${NAMESPACE[cls]}/${encodeURIComponent(handle)}?backlinks=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const backlinks = ((await res.json()) as { backlinks?: Record<string, string[]> }).backlinks ?? {};
  const out: { cls: GrampsClass; handle: string }[] = [];
  for (const [key, handles] of Object.entries(backlinks)) {
    // Backlinks come keyed by lower-case class ("person", "family").
    const linkCls = GRAMPS_CLASSES.find((c) => c.toLowerCase() === key.toLowerCase());
    if (!linkCls) continue;
    for (const h of handles) if (!inChange.has(h)) out.push({ cls: linkCls, handle: h });
  }
  return out;
}

/** How many records pointing at an undone add are named; the rest are
 * counted. */
export const LINKED_NAMED = 5;

/** Why `undo` can't go through now, or null when it can. */
export async function checkHistoryUndo(
  token: string,
  undo: HistoryUndo,
  /** The records as they are now, when the caller has them already. */
  known?: Map<string, Record<string, unknown>>,
): Promise<UndoBlock | null> {
  const current = known ?? (await currentRecords(token, undo.items));
  const changed = undo.items.filter((item) => !stillAsLeft(item, current.get(`${item._class}:${item.handle}`)));
  if (changed.length) {
    return {
      kind: "changed-since",
      records: changed.map((item) => recordLabel(item, current.get(`${item._class}:${item.handle}`) ?? item.new ?? item.old)),
    };
  }
  // What it puts back may point at records deleted later on (a citation
  // deleted before its source).
  const gone = await missingLinks(token, undo.items);
  if (gone.length) return { kind: "missing", records: gone };
  // Undoing an add deletes the record: nothing outside the change may
  // point at it by now.
  const inChange = new Set(undo.items.map((item) => item.handle));
  const records: string[] = [];
  const from = new Map<string, { cls: GrampsClass; handle: string }>();
  for (const item of undo.items) {
    if (item.type !== "add" || !isGrampsClass(item._class)) continue;
    const links = await linkedFrom(token, item._class, item.handle, inChange);
    if (links.length) {
      records.push(recordLabel(item, item.new));
      for (const link of links) from.set(link.handle, link);
    }
  }
  if (!records.length) return null;
  // Name the first few of the records pointing at them.
  const named = [...from.values()].slice(0, LINKED_NAMED);
  const labels: string[] = [];
  for (const cls of new Set(named.map((l) => l.cls))) {
    const loaded = await loadRecords(cls, named.filter((l) => l.cls === cls).map((l) => l.handle));
    for (const l of named.filter((n) => n.cls === cls)) labels.push(recordLabel({ _class: cls, handle: l.handle }, loaded[l.handle]));
  }
  return { kind: "linked", records, linkedFrom: labels, more: from.size - labels.length };
}
