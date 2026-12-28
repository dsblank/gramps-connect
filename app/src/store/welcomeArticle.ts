// The tree's welcome article: an ordinary article (blogApi.ts) tagged
// "Welcome page", which Guests see first (useHistorySync.ts, WelcomeView.tsx)
// and an editor picks on the Home page (WelcomeControl.tsx).
import { apiFetch } from "./apiFetch";
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { getOrCreateTagHandle } from "./jobsApi";
import { fetchObjectExtended, type ObjectDetail } from "./objectDetail";
import { getViewStore } from "./registry";
import { loadRecords } from "./board/records";
import { validateRecords } from "./board/validate";
import { postTransaction, type TransactionItem } from "./transactionsApi";
import { BLOG_VIEW } from "./views";

export const WELCOME_TAG = "Welcome page";

/** The Sources with the tag. Asked of the tag, not by querying Sources: for
 * a Guest the server answers a query by reading every one of them. */
async function taggedSources(token: string): Promise<string[]> {
  const get = async (path: string) => {
    const res = await apiFetch(`${API_BASE}/api/tags/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    return res.json();
  };
  const tag = ((await get("?keys=handle,name")) as { handle: string; name: string }[]).find((found) => found.name === WELCOME_TAG);
  if (!tag) return [];
  return ((await get(`${encodeURIComponent(tag.handle)}?backlinks=1`)) as { backlinks?: { source?: string[] } }).backlinks?.source ?? [];
}

/** The welcome article, or null when there's none this user can see. The
 * newest, should someone have put the tag on several by hand. */
export async function fetchWelcomeArticle(token: string): Promise<ObjectDetail | null> {
  const found = await Promise.allSettled((await taggedSources(token)).map((handle) => fetchObjectExtended(token, BLOG_VIEW, handle)));
  const articles = found.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  return articles.sort((a, b) => Number(b.change ?? 0) - Number(a.change ?? 0))[0] ?? null;
}

/** Whether Guests can't read it: the article or its text is private. */
export function hiddenFromGuests(article: ObjectDetail): boolean {
  const notes = (article.extended?.notes as { private?: boolean }[] | undefined) ?? [];
  return Boolean(article.private || notes[0]?.private);
}

/** Makes this the welcome article in place of any other, or with null
 * leaves the tree without one. One transaction, so one Undo. */
export async function setWelcomeArticle(token: string, handle: string | null): Promise<void> {
  const tagged = await taggedSources(token);
  if (handle === null && !tagged.length) return;
  const tag = await getOrCreateTagHandle(token, WELCOME_TAG);
  const records = Object.values(await loadRecords("Source", [...tagged, ...(handle ? [handle] : [])]));
  const items = records.flatMap((old): TransactionItem[] => {
    const tags = (old.tag_list as string[] | undefined) ?? [];
    const wanted = old.handle === handle;
    if (tags.includes(tag) === wanted) return [];
    const changed = { ...old, tag_list: wanted ? [...tags, tag] : tags.filter((h) => h !== tag) };
    return [{ type: "update", _class: old._class, handle: old.handle, old, new: changed }];
  });
  if (!items.length) return;
  // The endpoint doesn't validate, so nothing malformed may leave here.
  validateRecords(items.map((item) => item.new as (typeof records)[number]));
  await postTransaction(items, { message: handle ? "Set welcome page" : "Remove welcome page" });
  getViewStore("blog").requeryDebounced();
}
