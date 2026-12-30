// When each discussion last had something posted in it. A message is its own
// Note, so posting one doesn't change the discussion's note, and only
// someone with EditObject could change that note to say so. The latest
// message times are read from the messages instead, so a Contributor's
// message moves its discussion up the lists like anyone else's.
import { fetchPage, PAGE_SIZE, type QueryItem } from "./api";
import { parseTopicMessageText } from "./topicText";
import { TOPIC_MESSAGES_VIEW, TOPICS_VIEW, type OrderBy, type ViewConfig } from "./views";

const latestMessage = new Map<string, number>();
/** The newest message time read so far: after the first full read, only
 * messages from then on are asked for. */
let readUpTo = 0;

const MESSAGE_COLUMNS = TOPIC_MESSAGES_VIEW.columns.filter((c) => c.key === "text" || c.key === "change");

async function readNewMessages(token: string): Promise<void> {
  const base = TOPIC_MESSAGES_VIEW.baseFilter!;
  // >=, not >: `change` is in whole seconds.
  const whereExpr = readUpTo > 0 ? `(${base}) and (change >= ${readUpTo})` : base;
  let newest = readUpTo;
  let after: string | null = null;
  do {
    const { page }: Awaited<ReturnType<typeof fetchPage>> = await fetchPage(
      TOPIC_MESSAGES_VIEW, token, after, false, whereExpr, TOPIC_MESSAGES_VIEW.orderBy, PAGE_SIZE, MESSAGE_COLUMNS,
    );
    for (const item of page.items) {
      const raw = item.text as { string?: string } | string | null;
      const { topicHandle } = parseTopicMessageText(typeof raw === "string" ? raw : raw?.string ?? "");
      const change = Number(item.change ?? 0);
      if (topicHandle) latestMessage.set(topicHandle, Math.max(change, latestMessage.get(topicHandle) ?? 0));
      newest = Math.max(newest, change);
    }
    after = page.next_after;
  } while (after !== null);
  // Only once every page is in, so a failed read is started over.
  readUpTo = newest;
}

/** Whether `view` sorted by `orderBy` is the discussions list by "Last
 * changed", which the server can't sort by itself (see above). */
export function sortsByTopicActivity(view: ViewConfig, orderBy: readonly OrderBy[]): boolean {
  return view.key === TOPICS_VIEW.key && orderBy[0]?.column === "change";
}

/** Every discussion matching `whereExpr`, each one's `change` moved up to
 * its latest message, sorted by that. All of them at once: a page of the
 * server's own order could leave out the one just posted in. */
export async function fetchTopicsByActivity(
  token: string, whereExpr: string | null, direction: OrderBy["direction"] = "desc",
): Promise<QueryItem[]> {
  const readMessages = readNewMessages(token).catch((err) => {
    console.warn("discussions: couldn't read the latest messages", err);
  });
  const items: QueryItem[] = [];
  let after: string | null = null;
  do {
    const { page }: Awaited<ReturnType<typeof fetchPage>> = await fetchPage(
      TOPICS_VIEW, token, after, false, whereExpr, [{ column: "change", direction }], PAGE_SIZE,
    );
    items.push(...page.items);
    after = page.next_after;
  } while (after !== null);
  await readMessages;
  const sign = direction === "desc" ? -1 : 1;
  return items
    .map((item) => ({ ...item, change: Math.max(Number(item.change ?? 0), latestMessage.get(item.handle) ?? 0) }))
    .sort((a, b) => sign * (a.change - b.change));
}

/** For tests: forget every message time read. */
export function resetTopicActivity(): void {
  latestMessage.clear();
  readUpTo = 0;
}
