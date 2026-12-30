// A minimal, library-free "router" -- the app's whole navigable state is
// "which view, which selected handle" (see useHistorySync.ts, the only
// place that reads/writes this), so a URL hash fragment plus the native
// hashchange event is enough; pulling in react-router for two fields would
// be a lot of ceremony this app doesn't need. Hash-based rather than a real
// path so it works with whatever static file server ships app/'s build --
// no server-side SPA-fallback routing required.
import { VIEWS } from "./store/views";

export interface HashRoute {
  viewKey: string;
  handle: string | null;
  /** Only ever set on a visual route -- see VisualSubject. */
  subject: VisualSubject | null;
  /** The tree the link was made in (gramps-web-api's tree id, the `tree`
   * claim of the session that formatted it), or null for a link without
   * one -- an older link, or one made by a session with no tree (a
   * treeless site admin; see auth.ts's getTreeId). See setRouteTreeSource. */
  treeId: string | null;
}

/** Where formatHash gets the tree to prefix every route with. A hook-up
 * rather than an import of auth.ts's getTreeId: auth.ts sits under most of
 * the store modules, several of which import this file, so App.tsx wires
 * the two together instead (and tests run with no tree at all).
 *
 * Why the tree is in the URL at all: handles are only meaningful inside one
 * tree, and a user can belong to more than one, so a link that doesn't say
 * which tree it's for can only be guessed at from whatever the reader
 * happens to be signed in to. With it, a link opened in the wrong tree can
 * say so (useHistorySync.ts's foreignTree) instead of silently showing
 * nothing, or Home. */
let routeTreeSource: () => string | null = () => null;

export function setRouteTreeSource(source: () => string | null): void {
  routeTreeSource = source;
}

/** The tree this session's routes belong to, or null (a session with no
 * tree, or not wired up). */
export function currentRouteTreeId(): string | null {
  return routeTreeSource();
}

/** True when `route` names a tree, and it isn't the one this session is
 * signed in to. A route with no tree, or a session with none, is never
 * foreign: there's nothing to compare, so it's taken as meant for here. */
export function isForeignRoute(route: HashRoute): boolean {
  const current = routeTreeSource();
  return route.treeId !== null && current !== null && route.treeId !== current;
}

/** The tree segment: "#/t/<treeId>/<route>". "t" is never a view key. */
const TREE_SEGMENT = "t";

/** The record a visual is scoped to, when it's showing one record's data
 * rather than the whole tree: "Bob Smith's events on the timeline", "this
 * family's places on the map". Written into the route rather than held in
 * component state so a scoped visual is a real page like every other one
 * here -- Back steps out of the scope, a reload keeps it, and the URL can be
 * pasted to someone else. That the route names the *subject* (and not the
 * derived list of event/place handles) is what keeps it short and keeps a
 * stale link honest: the handles are re-derived from the caches on arrival,
 * so a link still shows the truth after the subject has been edited. */
export interface VisualSubject {
  /** A VIEWS key -- one of SUBJECT_KEYS. */
  type: string;
  handle: string;
}

/** The types a visual can be scoped to. Person and Family are the ones with
 * a list of events to plot; Event and Place are single records that a visual
 * locates in context rather than filters down to (see the visuals' own
 * default-mode tables). Everything else has nothing on either axis. */
export const SUBJECT_KEYS = ["person", "family", "event", "place"] as const;

export function isSubjectKey(key: string): boolean {
  return (SUBJECT_KEYS as readonly string[]).includes(key);
}

/** "person:a5af0eb667015e355db" <-> {type, handle}. One segment rather than
 * two so a subject stays distinguishable from the plain `#/<view>/<handle>`
 * form parsed above it, and so a later multi-subject route can just
 * comma-join these without the grammar changing. A Gramps handle is
 * alphanumeric only, so the colon is unambiguous. */
function parseSubject(token: string | undefined): VisualSubject | null {
  if (!token) return null;
  const colon = token.indexOf(":");
  if (colon <= 0) return null;
  const type = token.slice(0, colon);
  const handle = token.slice(colon + 1);
  if (!handle || !isSubjectKey(type)) return null;
  return { type, handle };
}

function formatSubject(subject: VisualSubject): string {
  return `${subject.type}:${subject.handle}`;
}

/** The visual pages (View > Map, View > Timeline, View > Tree, View >
 * Search all, View > Change Log, View > Visited, View > Bookmarks), which occupy the same slot in a route as an object type's
 * key even though they aren't VIEWS entries: they have no table, no
 * selection and no store of their own, so there's nothing for a ViewConfig
 * to configure. Routed rather than held in component state so they behave
 * like every other page here -- Back steps out of one, a reload lands back
 * on it, and anything that wants to send the user to one (RelatedPanel's
 * Map/Timeline/Tree buttons) only has to set the hash. Map and Timeline
 * plot every record of two types at once by default and one record's slice
 * of it when the route carries a VisualSubject; Tree has no such default --
 * a VisualSubject (or a pick made on arrival) is what it's rooted on,
 * always. Search never takes a VisualSubject -- it's a query box over the
 * server's own full-text index (SearchView.tsx), not a plot of anything
 * already in the local cache; Change Log (ChangedView.tsx) is the same index
 * listed newest-change first, and takes none either; nor does Visited
 * (VisitedView.tsx), the records this user opened, kept in the browser,
 * or Bookmarks (BookmarksView.tsx), the tree's shared Gramps bookmarks, or
 * Trash (TrashView.tsx), the deleted records its history can bring back, or
 * Needs connecting (UnconnectedView.tsx), the ones nothing points to. */
export const VISUAL_KEYS = ["map", "timeline", "tree", "search", "changed", "visited", "bookmarks", "trash", "unconnected"] as const;
export type VisualKey = (typeof VISUAL_KEYS)[number];

export function isVisualKey(key: string): key is VisualKey {
  return (VISUAL_KEYS as readonly string[]).includes(key);
}

/** The dashboard page (App.tsx's HomeView) -- like a visual, it takes over
 * the whole content area and has no ViewConfig/store of its own, but unlike
 * one it never carries a subject: it's a single, unscoped overview. */
export const HOME_KEY = "home";

export function isHomeKey(key: string): boolean {
  return key === HOME_KEY;
}

/** The tree's welcome article (WelcomeView.tsx), the first page a Guest sees;
 * a page like Home, naming no article: the tree has at most one. */
export const WELCOME_KEY = "welcome";

/** The Evidence Board (components/board/BoardView.tsx): a page of its own
 * like a visual, with no ViewConfig/store, but carrying the case it shows
 * instead of a subject: "#/board/<case-file Note handle>", or
 * "#/board/new-<id>" for a case not saved yet (its id keys the unsaved
 * draft kept in this browser, so a reload reopens the same board). */
export const BOARD_KEY = "board";

export function isBoardKey(key: string): boolean {
  return key === BOARD_KEY;
}

/** A not-yet-saved case's route handle, "new-<id>". */
export function isNewBoardHandle(handle: string): boolean {
  return handle.startsWith("new-");
}

/** Every route key that names a page rather than a VIEWS entry -- the ones
 * with no ViewStore to select a row in or wait on (useHistorySync.ts) and
 * no per-view load to kick off (App.tsx's ensureLoaded effect). */
export function isStorelessKey(key: string): boolean {
  return isVisualKey(key) || isHomeKey(key) || key === WELCOME_KEY || isBoardKey(key);
}

/** Whether the address names a page at all, rather than only the app or a
 * tree ("", "#/", "#/t/<treeId>"). */
export function namesPage(hash: string = window.location.hash): boolean {
  const parts = hash.slice(1).split("/").filter(Boolean);
  return parts.length > (parts[0] === TREE_SEGMENT ? 2 : 0);
}

/** Parses "#/<viewKey>", "#/<viewKey>/<handle>", "#/home", or a visual's
 * "#/<visualKey>/<type>:<handle>", each optionally behind a
 * "#/t/<treeId>" prefix (also tolerates a missing leading slash,
 * or no hash at all). An unrecognized/missing view key falls back to Home
 * rather than erroring -- a fresh load, or a stale/hand-edited URL, should
 * still land somewhere sane, and by the same rule an unparseable subject
 * degrades to the unscoped whole-tree visual rather than to no page at all.
 * A visual still has no selection to restore, so it never carries a plain
 * `handle`; neither does Home. */
export function parseHash(hash: string = window.location.hash): HashRoute {
  const body = hash.slice(1);
  let parts = body.split("/").filter(Boolean);
  let treeId: string | null = null;
  if (parts[0] === TREE_SEGMENT && parts.length > 1) {
    try {
      treeId = decodeURIComponent(parts[1]);
    } catch {
      treeId = parts[1];
    }
    parts = parts.slice(2);
  }
  const [viewKey, handle] = parts;
  if (viewKey && isVisualKey(viewKey)) {
    return { viewKey, handle: null, subject: parseSubject(handle), treeId };
  }
  if (!viewKey || isHomeKey(viewKey)) {
    return { viewKey: HOME_KEY, handle: null, subject: null, treeId };
  }
  if (viewKey === WELCOME_KEY) return { viewKey, handle: null, subject: null, treeId };
  if (isBoardKey(viewKey)) {
    // A board always names its case; a bare "#/board" starts a new one.
    return { viewKey, handle: handle || `new-${Date.now().toString(36)}`, subject: null, treeId };
  }
  if (!VIEWS.some((v) => v.key === viewKey)) {
    return { viewKey: HOME_KEY, handle: null, subject: null, treeId };
  }
  return { viewKey, handle: handle ?? null, subject: null, treeId };
}

/** Formats a route, prefixed with its tree: `route.treeId` when given
 * (null for none), otherwise this session's own (setRouteTreeSource) -- so
 * every link the app builds names the tree it was built in without any
 * caller having to know about trees. */
export function formatHash(route: Partial<HashRoute> & { viewKey: string }): string {
  const tree = route.treeId === undefined ? routeTreeSource() : route.treeId;
  const prefix = tree ? `#/${TREE_SEGMENT}/${encodeURIComponent(tree)}/` : "#/";
  if (isVisualKey(route.viewKey)) {
    return route.subject ? `${prefix}${route.viewKey}/${formatSubject(route.subject)}` : `${prefix}${route.viewKey}`;
  }
  return route.handle ? `${prefix}${route.viewKey}/${route.handle}` : `${prefix}${route.viewKey}`;
}

/** A new, unsaved case's route handle (see isNewBoardHandle). */
export function newBoardHandle(): string {
  return `new-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** The route of a new, unsaved case's board. */
export function newBoardHash(): string {
  return formatHash({ viewKey: BOARD_KEY, handle: newBoardHandle() });
}
