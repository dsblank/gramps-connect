// The records nothing else in the tree points to, newest first, for View >
// Needs connecting: what someone who can add records but not change any (a
// Contributor) has added, and an Editor still has to connect. "Nothing
// points to it" is what each list's own Unused filter says.
import { getToken } from "../auth/auth";
import { gqlFilterPresets } from "../data/gqlFilterPresets";
import { fetchPage } from "./api";
import { fetchObjectsByHandle } from "./objectsByHandle";
import type { SearchHit } from "./searchApi";
import { VIEWS } from "./views";

/** Every type that can be connected to something (a tag is a label). */
export const CONNECTABLE_TYPES = ["person", "family", "event", "place", "source", "citation", "repository", "media", "note"] as const;

function unusedExpr(type: string): string {
  const preset = gqlFilterPresets.find((p) => p.id === `${type}-unused`);
  if (!preset?.expr) throw new Error(`no Unused filter for ${type}`);
  return preset.expr;
}

interface Row {
  type: string;
  handle: string;
  change: number;
}

/** One type's unconnected records, read a page at a time. */
function openType(type: string, count: number) {
  const view = VIEWS.find((v) => v.key === type)!;
  const columns = view.columns.filter((c) => c.key === "change");
  let queue: Row[] = [];
  let after: string | null = null;
  let done = false;
  return {
    async fill(): Promise<void> {
      if (queue.length > 0 || done) return;
      const { page } = await fetchPage(
        view, await getToken(), after, false, unusedExpr(type), [{ column: "change", direction: "desc" }], count, columns,
      );
      queue = page.items.map((item) => ({ type, handle: item.handle, change: Number(item.change ?? 0) }));
      after = page.next_after;
      done = after === null;
    },
    peek: (): Row | undefined => queue[0],
    take: (): Row => queue.shift()!,
    more: (): boolean => queue.length > 0 || !done,
  };
}

export interface UnconnectedFeed {
  /** The next `count` or so, and whether there may be more. */
  next(): Promise<{ hits: SearchHit[]; more: boolean }>;
}

/** Unconnected records of one type, or of all together, `count` at a time. */
export function openUnconnectedFeed(type: string | null, count: number): UnconnectedFeed {
  const sources = (type ? [type] : CONNECTABLE_TYPES).map((key) => openType(key, count));
  return {
    async next() {
      const rows: Row[] = [];
      while (rows.length < count) {
        // Every type's next one has to be known to tell which is newest.
        await Promise.all(sources.map((s) => s.fill()));
        const waiting = sources.filter((s) => s.peek());
        if (waiting.length === 0) break;
        rows.push(waiting.reduce((a, b) => (b.peek()!.change > a.peek()!.change ? b : a)).take());
      }
      const handles = new Map<string, string[]>();
      for (const row of rows) handles.set(row.type, [...(handles.get(row.type) ?? []), row.handle]);
      const token = await getToken();
      const records = new Map(await Promise.all(
        [...handles].map(async ([key, list]) => [key, await fetchObjectsByHandle(token, key, list)] as const),
      ));
      const hits = rows.flatMap(({ type: key, handle }): SearchHit[] => {
        const object = records.get(key)?.get(handle);
        return object ? [{ handle, object_type: key, object, score: null }] : []; // deleted meanwhile
      });
      return { hits, more: sources.some((s) => s.more()) };
    },
  };
}
