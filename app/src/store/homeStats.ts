// Data for the Home page (App.tsx's "home" route): per-type object counts,
// the most recently changed records across every type, the newest Topics
// (fetchRecentTopics), and the newest stories. Independent, lightweight
// reads -- none of them touch a ViewStore or its OPFS cache, since the
// point of a dashboard is a cheap glance at the whole tree, not loading all
// ten of it locally.
import { openChangeFeed, peopleMovedByEstimates } from "./changeFeed";
import { API_BASE } from "../config";
import { fetchPage, parseErrorMessage, type QueryItem } from "./api";
import { countsFromMetadata } from "./cacheMeta";
import { fetchMetadata } from "./metadataApi";
import { fetchTopicsByActivity } from "./topicOrder";
import { VIEWS, TOPICS_VIEW, STORY_VIEW, BLOG_VIEW, BLOG_PUBLISHED_FILTER, formatChange, type ViewConfig } from "./views";
import { getI18nSnapshot, t } from "../i18n/i18n";
import { apiFetch } from "./apiFetch";
import { forgetVisits, getVisits } from "./visitedHistory";
import { BOOKMARKABLE_TYPES, getBookmarks, loadBookmarks } from "./bookmarks";
import { fetchObjectsByHandle } from "./objectsByHandle";
import { endpointBaseFor } from "./objectDetail";
import { formatDisplayName, type RawName } from "./nameDisplay";

/** The object types Home's Statistics/Recently-changed sections cover --
 * every VIEWS entry that names a real Gramps object type rather than a
 * fixed-filter window onto another one's table (GENERATED_VIEW/
 * TOPICS_VIEW both set `table` to something other than their own `key`;
 * see ViewConfig.table's doc comment). Counting or "recently changed"-ing
 * those two would double up rows already reachable through Media/Notes. */
export const STAT_VIEWS: ViewConfig[] = VIEWS.filter((v) => (v.table ?? v.key) === v.key);

/** Reads a cached column's value back the way DataTable does: `toSql`
 * first (a freshly fetched item is shaped like the server's JSON response,
 * not yet the string a json_path column's `toDisplay` expects -- see
 * views.ts's ColumnConfig), then `toDisplay`, falling back to a plain
 * String() when a column defines neither. */
function cellText(view: ViewConfig, item: QueryItem, key: string): string {
  const column = view.columns.find((c) => c.key === key);
  if (!column) return "";
  const raw = item[key];
  const stored = column.toSql ? column.toSql(raw) : (raw as string | number | null | undefined);
  if (stored === null || stored === undefined || stored === "") return "";
  const displayed = column.toDisplay ? column.toDisplay(stored) : String(stored);
  // toDisplay may return non-text ReactNode (e.g. Tag's color swatch) for
  // DataTable's own rendering -- Home's Recently Changed list wants text,
  // so fall back to the raw stored value rather than stringifying JSX.
  return typeof displayed === "string" ? displayed : String(stored);
}

/** The raw-object shape the Recently Changed labels below read -- whatever
 * gramps-web-api's /api/search/ hit carries as `object` (the plain Gramps
 * JSON, plus `profile` when one was asked for), not a /query/ projection. */
type RawObject = Record<string, any>;

/** One-line label per type for the Recently Changed list, from a search
 * hit's raw object. Picks the same field(s) each view's own DataTable
 * columns treat as "the everyday label" for that type. Family and Citation
 * read `profile` (requested as profile=self) since the raw object only
 * carries the parents'/source's handles. */
const RECENT_LABEL: Record<string, (obj: RawObject) => string> = {
  person: (o) => formatDisplayName(o.primary_name) || t("(unnamed)"),
  // name_display: formatted by the server in its own default name format --
  // /api/search/ takes no name_format (see fetchRecentlyChanged).
  family: (o) =>
    [o.profile?.father, o.profile?.mother]
      .map((p) => p?.name_display)
      .filter(Boolean)
      .join(" & ") || t("(family)"),
  event: (o) => o.description || t((typeof o.type === "string" ? o.type : o.type?.string) || "") || t("(event)"),
  place: (o) => o.title || o.name?.value || t("(place)"),
  repository: (o) => o.name || t("(repository)"),
  source: (o) => o.title || t("(source)"),
  citation: (o) => [o.profile?.source?.title, o.page].filter(Boolean).join(", ") || t("(citation)"),
  media: (o) => o.desc || t("(media)"),
  note: (o) => (typeof o.text === "string" ? o.text : o.text?.string) || t("(note)"),
  tag: (o) => o.name || t("(tag)"),
};

/** Note types Recently Changed leaves out -- the same three NOTE_VIEW's own
 * baseFilter excludes (topics, stories and topic messages each have their
 * own Home panel or view), applied client-side here since /api/search/ has
 * no where_expr to push it into. */
const RECENT_EXCLUDED_NOTE_TYPES = new Set(["topic", "story", "topic-message", "Case File"]);

/** True for a hit Recently Changed lists leave out -- see
 * RECENT_EXCLUDED_NOTE_TYPES. Shared with View > Change Log (ChangedView.tsx). */
export function isExcludedFromRecent(objectType: string, obj: Record<string, unknown> | undefined): boolean {
  return objectType === "note" && RECENT_EXCLUDED_NOTE_TYPES.has(String(obj?.type));
}

/** How many search hits to ask for per wanted Recently Changed row, to
 * cover the excluded note types above. Before gramps-web-api v3.23.0 it
 * also covered short pages for a user without PERM_VIEW_PRIVATE (private
 * objects dropped only *after* paginating); v3.25.0's own search index
 * filters them out in SQL before paging. */
const RECENT_OVERFETCH = 3;

/** The where_expr actually sent for `view`: just its own fixed
 * `view.baseFilter`, if it has one. Needed here because these fetches call
 * api.ts's fetchPage() directly rather than going through a ViewStore --
 * fetchPage sends exactly the where_expr it's given, with no idea that a
 * view like TOPICS_VIEW/STORY_VIEW/NOTE_VIEW carries a baseFilter of its
 * own (that combining is normally viewStore.ts's combinedFilter());
 * skipping it here silently turned "Latest topics" into "latest notes of
 * any kind". */
function combinedFilter(view: ViewConfig): string | null {
  return view.baseFilter ?? null;
}

/** The picture a Home row shows for a record: its first photo (with that
 * reference's crop), or for a Media record the file itself. */
export interface Thumb {
  handle: string;
  rect?: number[] | null;
}

const THUMBNAILABLE = (mime: unknown) =>
  typeof mime === "string" && (mime.startsWith("image/") || mime.startsWith("video/") || mime === "application/pdf");

/** `obj`'s Thumb, from its own fields (media_list, or mime for Media). */
export function thumbOf(viewKey: string, handle: string, obj: Record<string, unknown> | null | undefined): Thumb | null {
  if (!obj) return null;
  if (viewKey === "media") return THUMBNAILABLE(obj.mime) ? { handle } : null;
  const first = (Array.isArray(obj.media_list) ? obj.media_list : [])[0] as { ref?: unknown; rect?: number[] | null } | undefined;
  return typeof first?.ref === "string" && first.ref ? { handle: first.ref, rect: first.rect ?? null } : null;
}

/** "type:handle" -> Thumb for those of `refs` that have one. Only the
 * fields a Thumb needs, one request per type. Never throws: a row just
 * keeps its icon. */
export async function fetchThumbs(token: string, refs: { type: string; handle: string }[]): Promise<Map<string, Thumb>> {
  const byType = new Map<string, string[]>();
  for (const { type, handle } of refs) byType.set(type, [...new Set([...(byType.get(type) ?? []), handle])]);
  const found = new Map<string, Thumb>();
  await Promise.all([...byType].map(async ([type, handles]) => {
    const view = VIEWS.find((v) => v.key === type);
    if (!view) return;
    try {
      const keys = type === "media" ? "handle,mime" : "handle,media_list";
      const res = await apiFetch(
        `${API_BASE}${endpointBaseFor(view)}?handles=${handles.map(encodeURIComponent).join(",")}&keys=${keys}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) throw new Error(await parseErrorMessage(res));
      for (const obj of (await res.json()) as Record<string, unknown>[]) {
        const thumb = thumbOf(type, String(obj.handle), obj);
        if (thumb) found.set(`${type}:${obj.handle}`, thumb);
      }
    } catch (err) {
      console.warn("[home] thumbnails: fetch failed", err);
    }
  }));
  return found;
}

export interface RecentItem {
  viewKey: string;
  handle: string;
  grampsId: string;
  label: string;
  changeUnix: number;
  thumb: Thumb | null;
}

interface SearchHit {
  object_type: string;
  handle: string;
  object?: RawObject;
}

/** The `limit` most recently changed records across every type in
 * STAT_VIEWS, newest first -- one GET /api/search/ (query `*`, sorted by
 * `change` desc), the same call gramps-web's own Recently Changed widget
 * (GrampsjsViewRecentlyChanged.js) makes. This replaced one /query/ POST per
 * type: for a user without PERM_VIEW_PRIVATE (e.g. the Public guest) every
 * /query/ runs gramps-web-api's proxied path, deserializing that whole
 * table in Python just to return its top 10 -- ~5s of Home's load on a
 * 4.7k-person tree, versus ~0.1s for the search index, which keeps
 * `change` alongside every entry. A failed search (e.g. a server without a
 * search index) just leaves the panel empty rather than failing Home. */
export async function fetchRecentlyChanged(token: string, limit: number): Promise<RecentItem[]> {
  const viewKeys = new Set(STAT_VIEWS.map((v) => v.key));
  const params = new URLSearchParams({
    query: "*",
    sort: "-change",
    profile: "self",
    page: "1",
    pagesize: String(limit * RECENT_OVERFETCH),
  });
  // The profiles' dates and types in the UI language, as on Search all.
  const { lang } = getI18nSnapshot();
  if (lang.length <= 5) params.set("locale", lang);
  let hits: SearchHit[];
  try {
    // No nameFormatParam(): /api/search/'s query schema has no name_format
    // and gramps-web-api rejects unknown query args with a 422, which
    // emptied this panel.
    const res = await apiFetch(`${API_BASE}/api/search/?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    hits = await res.json();
  } catch (err) {
    console.warn("[home] recently changed: search failed", err);
    return [];
  }
  const wanted = (list: SearchHit[]) => list.filter((hit) => hit.object && !isExcludedFromRecent(hit.object_type, hit.object));
  // Estimated dates move everyone to the top: list people by real edits.
  try {
    if (await peopleMovedByEstimates(hits)) {
      const feed = openChangeFeed(null, limit);
      const real: SearchHit[] = [];
      for (let more = true; more && real.length < limit; ) {
        const next = await feed.next();
        real.push(...wanted(next.hits));
        more = next.more;
      }
      hits = real;
    }
  } catch (err) {
    console.warn("[home] recently changed: couldn't tell edits from estimates", err);
  }
  return hits
    .filter((hit) => viewKeys.has(hit.object_type) && hit.object)
    .filter((hit) => !isExcludedFromRecent(hit.object_type, hit.object))
    .map((hit) => {
      const obj = hit.object!;
      const build = RECENT_LABEL[hit.object_type];
      return {
        viewKey: hit.object_type,
        handle: hit.handle,
        grampsId: typeof obj.gramps_id === "string" ? obj.gramps_id : "",
        label: build ? build(obj) : String(obj.gramps_id ?? ""),
        changeUnix: Number(obj.change ?? 0),
        thumb: thumbOf(hit.object_type, hit.handle, obj),
      };
    })
    .filter((item) => item.changeUnix > 0)
    .sort((a, b) => b.changeUnix - a.changeUnix)
    .slice(0, limit);
}

export interface TopicItem {
  handle: string;
  grampsId: string;
  title: string;
  changeUnix: number;
}

/** The `limit` newest Topics -- same shape/query as fetchLatestStories
 * below, just for TOPICS_VIEW's own baseFilter (its "title" column's own
 * toDisplay already extracts TopicSpec's title out of the raw JSON, same
 * storyTitle() helper STORY_VIEW's "title" column uses -- see views.ts).
 * Simpler than the old fetchMessageBoards this replaces: a Topic already
 * carries its own title, so there's no per-row backlink GET needed to
 * resolve "what is this about" the way an untitled board message needed,
 * and no done/open state left to filter on (that concept was dropped along
 * with board messages -- see the Topics plan). Sorted by the latest
 * message, as the Discussions list is (topicOrder.ts). */
export async function fetchRecentTopics(token: string, limit: number): Promise<TopicItem[]> {
  const items = await fetchTopicsByActivity(token, combinedFilter(TOPICS_VIEW));
  return items.slice(0, limit).map((item) => ({
    handle: item.handle,
    grampsId: typeof item.gramps_id === "string" ? item.gramps_id : "",
    title: cellText(TOPICS_VIEW, item, "title"),
    changeUnix: Number(item.change ?? 0),
  }));
}

export interface StoryItem {
  handle: string;
  grampsId: string;
  title: string;
  changeUnix: number;
}

/** The `limit` newest Gramps Connect stories -- same query STORY_VIEW's own
 * table sends (its baseFilter, "tagged story", still applies -- see
 * combinedFilter above), just capped and unfiltered by search. Same shape
 * as fetchRecentTopics above, just STORY_VIEW instead of TOPICS_VIEW. */
export async function fetchLatestStories(token: string, limit: number): Promise<StoryItem[]> {
  const { page } = await fetchPage(
    STORY_VIEW, token, null, false, combinedFilter(STORY_VIEW),
    [{ column: "change", direction: "desc" }], limit
  );
  return page.items.map((item) => ({
    handle: item.handle,
    grampsId: typeof item.gramps_id === "string" ? item.gramps_id : "",
    title: cellText(STORY_VIEW, item, "title"),
    changeUnix: Number(item.change ?? 0),
  }));
}

export interface BlogPostItem {
  handle: string;
  grampsId: string;
  title: string;
  author: string;
  changeUnix: number;
}

/** The `limit` newest Blog posts -- same shape/query as fetchLatestStories
 * above, just BLOG_VIEW instead of STORY_VIEW (its own "tagged Blog"
 * baseFilter still applies -- see combinedFilter above). Ported from
 * gramps-web's own dashboard widget (GrampsjsViewRecentBlogPosts.js), which
 * ran the same "one newest tagged Source" query via a HasTag Rule. */
export async function fetchLatestBlogPosts(token: string, limit: number): Promise<BlogPostItem[]> {
  const { page } = await fetchPage(
    BLOG_VIEW, token, null, false, BLOG_PUBLISHED_FILTER,
    [{ column: "change", direction: "desc" }], limit
  );
  return page.items.map((item) => ({
    handle: item.handle,
    grampsId: typeof item.gramps_id === "string" ? item.gramps_id : "",
    title: cellText(BLOG_VIEW, item, "title"),
    author: cellText(BLOG_VIEW, item, "author"),
    changeUnix: Number(item.change ?? 0),
  }));
}

interface RawHomePerson {
  handle: string;
  gramps_id?: string;
  primary_name?: RawName;
  media_list?: unknown[];
}

/** The Home-person panel's one record, as the QueryItem shape
 * RefPickerField.tsx's personLabel() reads (handle/gramps_id/
 * primary_name) -- via a plain GET /api/people/<handle>, not api.ts's
 * fetchByHandle(). That one is a /query/ POST with a `handle == "..."`
 * where_expr, which for a user without PERM_VIEW_PRIVATE (e.g. the Public
 * guest) runs gramps-web-api's proxied query path: every Person in the tree
 * deserialized and privacy-checked in Python, ~2.5s on a 4.7k-person tree,
 * just to find one row. The GET is a direct lookup (~50ms) even through the
 * private proxy. Resolves to
 * null on 404 -- the person was deleted, or is private to this user --
 * same as fetchByHandle's empty result did. */
export async function fetchHomePerson(token: string, handle: string): Promise<QueryItem | null> {
  const res = await apiFetch(
    `${API_BASE}/api/people/${encodeURIComponent(handle)}?keys=handle,gramps_id,primary_name,media_list`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const person: RawHomePerson = await res.json();
  return { handle: person.handle, gramps_id: person.gramps_id ?? "", primary_name: person.primary_name, media_list: person.media_list ?? [] };
}

/** The Home card's family, with its parents resolved for summaryLine().
 * A direct GET for the same reason as fetchHomePerson(); null on 404. */
export async function fetchHomeFamily(token: string, handle: string): Promise<QueryItem | null> {
  const res = await apiFetch(
    `${API_BASE}/api/families/${encodeURIComponent(handle)}?extend=father_handle,mother_handle&keys=handle,gramps_id,media_list,extended`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return res.json();
}

/** Per-type row counts, keyed by STAT_VIEWS' own `key`s. Fetched fresh on
 * every call, not taken from cacheMeta's per-page-load memo: that snapshot
 * is from when the page loaded, so Statistics would go on showing counts
 * from before anything added or deleted since (by this tab or, via live
 * sync, anyone else) until a full reload. One small request per Home visit. */
export async function fetchHomeCounts(token: string): Promise<Record<string, number>> {
  return countsFromMetadata(await fetchMetadata(token));
}

/** "15 minutes ago" / "a month ago", from a `change` column's raw Unix
 * seconds. Same relative-time logic views.ts's DataTable columns use for
 * their own "Last changed" column -- re-exported here under its established
 * Home-dashboard name rather than duplicated. */
export const timeAgo = formatChange;

/** The `limit` records this user opened most recently (View > Visited's
 * list, kept in the browser -- visitedHistory.ts), newest first, with
 * `changeUnix` holding when each was *visited*. One request per record type
 * among them. Records that no longer exist are dropped from the list, as
 * the Visited page does. Never throws: Home shows an empty card instead. */
export async function fetchRecentlyVisited(token: string, limit: number): Promise<RecentItem[]> {
  const visits = getVisits().slice(0, limit);
  try {
    const found = await fetchRecords(token, visits);
    forgetVisits(visits.filter((v) => !found.has(`${v.type}:${v.handle}`)));
    return visits.flatMap((v) => {
      const obj = found.get(`${v.type}:${v.handle}`);
      return obj ? [toItem(v.type, v.handle, obj, v.at)] : [];
    });
  } catch (err) {
    console.warn("[home] recently visited: fetch failed", err);
    return [];
  }
}

/** Up to `limit` of the tree's bookmarks (bookmarks.ts), People first and
 * then each other type in the Bookmarks page's order, each in the order it
 * was added; `changeUnix` is the record's last change. Reloads the list, so
 * Home also picks up bookmarks other people added. Bookmarks whose record no
 * longer exists are skipped, not removed (the list is shared). Never throws. */
export async function fetchHomeBookmarks(token: string, limit: number): Promise<RecentItem[]> {
  try {
    await loadBookmarks(token, true);
    // A few spares, so a deleted record or two still leaves a full card.
    const wanted = BOOKMARKABLE_TYPES.flatMap((type) => getBookmarks(type).map((handle) => ({ type, handle })))
      .slice(0, limit * 2);
    const found = await fetchRecords(token, wanted);
    return wanted
      .flatMap(({ type, handle }) => {
        const obj = found.get(`${type}:${handle}`);
        return obj ? [toItem(type, handle, obj, Number(obj.change ?? 0))] : [];
      })
      .slice(0, limit);
  } catch (err) {
    console.warn("[home] bookmarks: fetch failed", err);
    return [];
  }
}

/** "type:handle" -> raw record for whichever of `refs` exist, one request
 * per type (objectsByHandle.ts). */
export async function fetchRecords(token: string, refs: { type: string; handle: string }[]): Promise<Map<string, RawObject>> {
  const byType = new Map<string, string[]>();
  for (const { type, handle } of refs) byType.set(type, [...(byType.get(type) ?? []), handle]);
  const found = new Map<string, RawObject>();
  await Promise.all([...byType].map(async ([type, handles]) => {
    for (const [handle, obj] of await fetchObjectsByHandle(token, type, handles)) found.set(`${type}:${handle}`, obj);
  }));
  return found;
}

/** The one-line label Home's cards use for a record, e.g. a person's name. */
export function recordLabel(viewKey: string, obj: RawObject): string {
  const build = RECENT_LABEL[viewKey];
  return build ? build(obj) : String(obj.gramps_id ?? "");
}

function toItem(viewKey: string, handle: string, obj: RawObject, unix: number): RecentItem {
  const build = RECENT_LABEL[viewKey];
  return {
    viewKey,
    handle,
    grampsId: typeof obj.gramps_id === "string" ? obj.gramps_id : "",
    label: build ? build(obj) : String(obj.gramps_id ?? ""),
    changeUnix: unix,
    thumb: thumbOf(viewKey, handle, obj),
  };
}
