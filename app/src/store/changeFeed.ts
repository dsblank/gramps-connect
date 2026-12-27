// The records changed most recently, newest first: Home's Change Log card
// and View > Change Log.
//
// That's the server's search index sorted by each record's `change` stamp,
// except for people in a tree with estimated dates (lifeEstimate/). Storing
// an estimate sets the stamp, so a run of that tool would list everyone as
// just changed. There, people come from the tree's history instead, leaving
// those changes out, and each is listed at their last real edit.
import { getToken, hasPermissions } from "../auth/auth";
import { API_BASE } from "../config";
import { getI18nSnapshot } from "../i18n/i18n";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { fetchObjectHistory, type ObjectChange } from "./historyApi";
import { isEstimate, withoutEstimates } from "./lifeEstimate/attributes";
import { batchOf, isEstimateMessage } from "./lifeEstimate/messages";
import { sameData } from "./historyUndo";
import { fetchSearch, type SearchHit } from "./searchApi";

const OTHER_TYPES = "family,event,place,source,citation,repository,media,note,tag";
/** A change storing estimates lists 500 people, so few at a time; more
 * once they turn out to be small, as single edits are. */
const HISTORY_PAGE = 10;
const HISTORY_PAGE_MAX = 500;
const SMALL_PAGE_CHANGES = 1000;
/** This many people in one page are worth asking the history about. */
const MANY_PEOPLE = 5;
const TXN_DELETE = 2;

interface HistoryEntry {
  id: number;
  description?: string;
  timestamp: number;
  changes: { obj_class: string; obj_handle: string; trans_type: number; timestamp?: number }[];
}

async function historyPage(beforeId: number | null, pagesize: number): Promise<HistoryEntry[]> {
  const params = new URLSearchParams({ sort: "-id", page: "1", pagesize: String(pagesize) });
  if (beforeId !== null) params.set("before_id", String(beforeId));
  const res = await apiFetch(`${API_BASE}/api/transactions/history/?${params}`, { headers: { Authorization: `Bearer ${await getToken()}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()) as HistoryEntry[];
}

/** Whether the people among `hits` may be there only for their estimates.
 * After "Remove all estimates" nobody has one, but everyone was changed. */
export async function peopleMovedByEstimates(hits: readonly { object_type: string; object?: Record<string, unknown> }[]): Promise<boolean> {
  const people = hits.filter((h) => h.object_type === "person" && h.object);
  if (people.some((h) => ((h.object!.attribute_list as object[] | undefined) ?? []).some(isEstimate))) return true;
  if (people.length < MANY_PEOPLE || !hasPermissions("ViewPrivate")) return false;
  return (await historyPage(null, HISTORY_PAGE)).some((tx) => isEstimateMessage(tx.description));
}

/** One record in the feed; `load` fetches it as a search hit would have it,
 * null if it's gone. */
interface Entry {
  at: number;
  load: () => Promise<SearchHit | null>;
}
interface Source {
  /** The next entry, or null if there's none changed since `notBefore`. */
  peek(notBefore: number): Promise<Entry | null>;
  take(): void;
}

function searchSource(types: string | null, count: number, first?: { hits: SearchHit[]; total: number }): Source {
  let queue: SearchHit[] = first?.hits ?? [];
  let page = first ? 1 : 0;
  let total = first?.total ?? Infinity;
  return {
    async peek() {
      while (!queue.length && page * count < total) {
        const next = await fetchSearch(await getToken(), "*", ++page, count, types, undefined, "-change");
        queue = next.hits;
        total = next.total;
      }
      const hit = queue[0];
      return hit ? { at: Number(hit.object?.change ?? 0), load: async () => hit } : null;
    },
    take() {
      queue = queue.slice(1);
    },
  };
}

async function loadPerson(handle: string, at: number): Promise<SearchHit | null> {
  const { lang } = getI18nSnapshot();
  const params = new URLSearchParams({ profile: "all", ...(lang.length <= 5 ? { locale: lang } : {}) });
  const res = await apiFetch(`${API_BASE}/api/people/${encodeURIComponent(handle)}?${params}`, { headers: { Authorization: `Bearer ${await getToken()}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return { handle, object_type: "person", score: null, object: { ...(await res.json()), change: at } };
}

/** When someone nobody has edited since the history began was last changed:
 * the stamp they had before their first estimate. */
async function changeBeforeEstimates(hit: SearchHit): Promise<number> {
  const { changes, count } = await fetchObjectHistory(await getToken(), "Person", hit.handle, { page: 1, pagesize: 1 });
  const oldest = count > 1 ? (await fetchObjectHistory(await getToken(), "Person", hit.handle, { page: count, pagesize: 1 })).changes[0] : changes[0];
  return Number(oldest?.old_data?.change ?? hit.object.change ?? 0);
}

/** People by their last real edit, from the history; then those it has no
 * edit of. */
function peopleSource(count: number): Source {
  const seen = new Set<string>();
  let queue: Entry[] = [];
  let beforeId: number | null = null;
  let pagesize = HISTORY_PAGE;
  /** How far back the history has been read. */
  let reached = Infinity;
  let rest: Source | null = null;

  async function readHistory(): Promise<void> {
    const page = await historyPage(beforeId, pagesize);
    if (!page.length) {
      rest = searchSource("person", count);
      return;
    }
    for (const tx of page) {
      reached = tx.timestamp;
      if (isEstimateMessage(tx.description)) continue;
      for (const c of tx.changes ?? []) {
        if (c.obj_class !== "Person" || seen.has(c.obj_handle)) continue;
        seen.add(c.obj_handle);
        const at = Math.floor(c.timestamp ?? tx.timestamp);
        if (c.trans_type !== TXN_DELETE) queue.push({ at, load: () => loadPerson(c.obj_handle, at) });
      }
    }
    const changes = page.reduce((n, tx) => n + (tx.changes?.length ?? 0), 0);
    pagesize = changes < SMALL_PAGE_CHANGES ? Math.min(pagesize * 5, HISTORY_PAGE_MAX) : HISTORY_PAGE;
    const last = page[page.length - 1];
    beforeId = last.id;
    // Partway through a long run of the tool: go straight to its first
    // change, if nothing else was saved in between.
    const back = isEstimateMessage(last.description) ? batchOf(last.description!) - 1 : 0;
    if (back > HISTORY_PAGE) {
      const [first] = await historyPage(last.id - back + 1, 1);
      if (first?.id === last.id - back && isEstimateMessage(first.description) && batchOf(first.description!) === 1) beforeId = first.id;
    }
  }

  async function readRest(): Promise<void> {
    const found: SearchHit[] = [];
    while (found.length < count) {
      const next = await rest!.peek(0);
      if (!next) break;
      rest!.take();
      const hit = (await next.load())!;
      if (!seen.has(hit.handle)) found.push(hit);
    }
    const dated = await Promise.all(found.map(async (hit) => ({ hit, at: await changeBeforeEstimates(hit) })));
    queue = dated.sort((a, b) => b.at - a.at).map(({ hit, at }) => ({ at, load: async () => ({ ...hit, object: { ...hit.object, change: at } }) }));
  }

  return {
    async peek(notBefore) {
      while (!queue.length && !rest) {
        if (reached < notBefore) return null;
        await readHistory();
      }
      if (!queue.length) await readRest();
      return queue[0] ?? null;
    },
    take() {
      queue = queue.slice(1);
    },
  };
}

export interface ChangeFeed {
  /** The next `count` or so, and whether there may be more. */
  next(): Promise<{ hits: SearchHit[]; more: boolean }>;
}

/** Changed records of one type, or of all, `count` at a time. */
export function openChangeFeed(type: string | null, count: number): ChangeFeed {
  let sources: Source[] | null = null;

  async function open(): Promise<Source[]> {
    const first = await fetchSearch(await getToken(), "*", 1, count, type, undefined, "-change");
    const all = [searchSource(type, count, first)];
    if (type !== null && type !== "person") return all;
    // A quiet start to the list says nothing about the people further on.
    const sample = first.hits.some((h) => h.object_type === "person") ? first.hits
      : (await fetchSearch(await getToken(), "*", 1, 1, "person", undefined, "-change")).hits;
    if (!(await peopleMovedByEstimates(sample))) return all;
    if (!hasPermissions("ViewPrivate")) {
      // Guests can't read the history: nothing says who was really edited.
      return type === "person" ? all : [searchSource(OTHER_TYPES, count)];
    }
    return type === "person" ? [peopleSource(count)] : [searchSource(OTHER_TYPES, count), peopleSource(count)];
  }

  return {
    async next() {
      sources ??= await open();
      const hits: SearchHit[] = [];
      let more = true;
      while (more && hits.length < count) {
        const picked: Entry[] = [];
        while (picked.length < count - hits.length) {
          let best: { entry: Entry; source: Source } | null = null;
          for (const source of sources) {
            const entry = await source.peek(best?.entry.at ?? 0);
            if (entry && (!best || entry.at > best.entry.at)) best = { entry, source };
          }
          if (!best) {
            more = false;
            break;
          }
          best.source.take();
          picked.push(best.entry);
        }
        hits.push(...(await Promise.all(picked.map((e) => e.load()))).filter((h): h is SearchHit => !!h));
      }
      return { hits, more };
    },
  };
}

/** A person's data from the history, without their estimates. */
export const personEdit = (data: Record<string, unknown> | null | undefined) =>
  data ? (withoutEstimates({ ...data, change: 0 }) as Record<string, unknown>) : null;

/** Whether a person's history entry changed nothing but their estimates. */
export function onlyEstimatesChanged({ trans_type, old_data, new_data }: Pick<ObjectChange, "trans_type" | "old_data" | "new_data">): boolean {
  return trans_type === 1 && !!old_data && !!new_data && sameData(personEdit(old_data), personEdit(new_data));
}
