// The records a stored record points at, and which of those are gone: what
// an undo has to know before it puts old data back (historyUndo.ts).
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { NAMESPACE, type GrampsClass } from "./board/records";
import { fetchObjectHistory } from "./historyApi";
import { recordLabel } from "./historyUndo";
import type { TransactionItem } from "./transactionsApi";

type LinkClass = GrampsClass | "Tag";

/** Fields holding plain handles, wherever they occur in a record. */
const HANDLE_LISTS: Record<string, LinkClass> = {
  citation_list: "Citation", note_list: "Note", tag_list: "Tag", family_list: "Family", parent_family_list: "Family",
};
const HANDLES: Record<string, LinkClass> = {
  father_handle: "Person", mother_handle: "Person", source_handle: "Source", place: "Place", famc: "Family",
};
/** Reference objects, whose `ref` is the handle. */
const REFS: Record<string, LinkClass> = {
  EventRef: "Event", MediaRef: "Media", ChildRef: "Person", PersonRef: "Person", PlaceRef: "Place", RepoRef: "Repository",
};

/** Every record `data` (Gramps' internal form) points at, as "class:handle". */
export function linksIn(data: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(data)) {
    for (const item of data) linksIn(item, found);
  } else if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    const refClass = REFS[String(record._class)];
    if (refClass && typeof record.ref === "string" && record.ref) found.add(`${refClass}:${record.ref}`);
    for (const [key, value] of Object.entries(record)) {
      if (HANDLE_LISTS[key] && Array.isArray(value)) {
        for (const handle of value) if (typeof handle === "string" && handle) found.add(`${HANDLE_LISTS[key]}:${handle}`);
      } else if (HANDLES[key] && typeof value === "string" && value) {
        found.add(`${HANDLES[key]}:${value}`);
      } else {
        linksIn(value, found);
      }
    }
  }
  return found;
}

const CHUNK = 500;

/** Which of `values` some record of `cls` has in `field`. */
export async function valuesInUse(token: string, cls: LinkClass, field: "handle" | "gramps_id", values: string[]): Promise<Set<string>> {
  const used = new Set<string>();
  const path = cls === "Tag" ? "tags" : NAMESPACE[cls];
  for (let i = 0; i < values.length; i += CHUNK) {
    const chunk = values.slice(i, i + CHUNK);
    const res = await apiFetch(`${API_BASE}/api/${path}/query/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        select: field === "handle" ? ["handle"] : ["handle", field],
        where_expr: `${field} in ${JSON.stringify(chunk)}`,
        limit: 1000,
      }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    const { items } = (await res.json()) as { items: Record<string, string>[] };
    for (const item of items) used.add(item[field]);
  }
  return used;
}

/** `keys` ("class:handle") as handles by class. */
function byClass(keys: Iterable<string>): Map<LinkClass, string[]> {
  const out = new Map<LinkClass, string[]>();
  for (const key of keys) {
    const at = key.indexOf(":");
    const cls = key.slice(0, at) as LinkClass;
    out.set(cls, [...(out.get(cls) ?? []), key.slice(at + 1)]);
  }
  return out;
}

/** A record's data as it was before its latest change, i.e. when it's
 * deleted, as it was then; null when History doesn't have it. */
export async function dataBeforeLastChange(token: string, cls: string, handle: string): Promise<Record<string, unknown> | null> {
  const { changes } = await fetchObjectHistory(token, cls, handle, { page: 1, pagesize: 1 });
  return changes[0]?.old_data ?? null;
}

/** The records deleted since that undoing `items` would link to again, by
 * name. A link History knows nothing about was broken before the change
 * already, so it isn't a reason to refuse. */
export async function missingLinks(token: string, items: TransactionItem[]): Promise<string[]> {
  const links = new Set<string>();
  for (const item of items) {
    if (item.type === "add") continue;
    const kept = linksIn(item.new);
    for (const link of linksIn(item.old)) if (!kept.has(link)) links.add(link);
  }
  for (const item of items) links.delete(`${item._class}:${item.handle}`);
  const names: string[] = [];
  for (const [cls, handles] of byClass(links)) {
    const there = await valuesInUse(token, cls, "handle", handles);
    for (const handle of handles) {
      if (there.has(handle)) continue;
      const data = await dataBeforeLastChange(token, cls, handle);
      if (data && Object.keys(data).length) names.push(recordLabel({ _class: cls, handle }, data));
    }
  }
  return names;
}
