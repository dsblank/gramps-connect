// Discussions that name the record they're about in their own note
// (TopicSpec.about), because whoever started them couldn't change that
// record: adding a discussion to a record's note_list needs EditObject,
// which a Contributor doesn't have. This finds them from the record's side.
//
// All of them are read in one small query and kept, rather than one query
// for each record opened, and read again after a note changes
// (topicWindows.ts's activity counter), only while something shows them.
import { useMemo, useSyncExternalStore } from "react";
import { getToken, hasPermissions } from "../auth/auth";
import { fetchPage, PAGE_SIZE } from "./api";
import { isAbout, parseTopicSpec, type TopicSpec } from "./topicsApi";
import { getTopicActivityVersion, subscribeTopicActivity } from "./topicWindows";
import { TOPICS_VIEW, type ViewConfig } from "./views";

export interface AboutTopic {
  handle: string;
  spec: TopicSpec;
}

/** Several note changes often arrive together. */
const REREAD_DELAY_MS = 300;

let topics: AboutTopic[] = [];
let readVersion: number | null = null;
let reads = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let stopWatching: (() => void) | null = null;
const listeners = new Set<() => void>();

const TITLE_COLUMNS = TOPICS_VIEW.columns.filter((c) => c.key === "title");

async function read(): Promise<void> {
  const mine = ++reads;
  const version = getTopicActivityVersion();
  readVersion = version;
  try {
    const token = await getToken();
    const found: AboutTopic[] = [];
    let after: string | null = null;
    do {
      const { page }: Awaited<ReturnType<typeof fetchPage>> = await fetchPage(
        TOPICS_VIEW, token, after, false, `(${TOPICS_VIEW.baseFilter}) and ('"about":[' in text.string)`,
        TOPICS_VIEW.orderBy, PAGE_SIZE, TITLE_COLUMNS,
      );
      for (const item of page.items) {
        const raw = item.title as { string?: string } | string | null;
        const spec = parseTopicSpec(typeof raw === "string" ? raw : raw?.string);
        if (spec.about?.length) found.push({ handle: item.handle, spec });
      }
      after = page.next_after;
    } while (after !== null);
    if (mine !== reads) return; // a later read is on its way
    topics = found;
    for (const listener of listeners) listener();
  } catch (err) {
    if (mine === reads) readVersion = null; // try again next time
    console.warn("discussions: couldn't read which records they're about", err);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Discussions are private notes, so a Guest never has any.
  if (!stopWatching && hasPermissions("ViewPrivate")) {
    stopWatching = subscribeTopicActivity(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void read(), REREAD_DELAY_MS);
    });
    if (readVersion !== getTopicActivityVersion()) void read();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopWatching?.();
    stopWatching = null;
    if (timer) {
      clearTimeout(timer);
      timer = null;
      readVersion = null;
    }
  };
}

const snapshot = () => topics;

/** The discussions that say they're about this record, without those in
 * `linked` (already in its own note_list). */
export function useTopicsAbout(view: ViewConfig, handle: string, linked: string[]): AboutTopic[] {
  const all = useSyncExternalStore(subscribe, snapshot);
  return useMemo(
    () => all.filter((topic) => isAbout(topic.spec, view, handle) && !linked.includes(topic.handle)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, view, handle, linked.join()],
  );
}
