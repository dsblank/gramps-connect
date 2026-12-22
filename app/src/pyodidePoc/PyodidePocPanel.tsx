// See types.ts for what this PoC is for. Rendered by App.tsx below every
// real Gramps object-type list (person/family/event/place/repository/
// source/citation/media/note/tag -- see App.tsx's OBJECT_QUERY_ENDPOINTS
// check), not just one: a Gramplet is tree-wide, not scoped to whichever
// table happens to be open, so this same panel (same tabs, same state)
// just keeps showing wherever the user is -- only *which* of the fetched
// Gramplets show as tabs here changes, per `viewKey` (see the
// tabGramplets/availableGramplets split below). One Gramplet (named after
// Gramps desktop's own sidebar-widget addons) per tab. Gramplets
// themselves are real tree data -- "Gramplet"-tagged Media objects,
// fetched fresh on mount (see grampletMedia.ts) -- not a hardcoded list,
// so this panel looks the same to every client/session on the same tree.
import { OWN_ARROW_KEYS } from "../components/ownArrowKeys";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Alert, Box, Button, Group, Loader, Menu, ScrollArea, Tabs, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { CircleGlyphButton } from "../components/CircleGlyphButton";
import { FloatingWindow } from "../components/FloatingWindow";
import { dock, DOCK_MARGIN, dockOffsets, getDock, subscribeDock, undock } from "../store/bottomDock";
import { GRAMPLET_CHIP_WIDTH } from "../store/grampletWindows";
import { getWindowStack, raiseWindow, removeWindow, subscribeWindowStack, windowZIndex } from "../store/windowStack";
import { getHomePersonHandle } from "../store/homePersonPreference";
import { getViewStore } from "../store/registry";
import { subscribeTreeChange } from "../store/treeChangeBus";
import { canAuthorGramplets, effectiveAddedViews, fetchGramplets, writeLocalAddedViews } from "./grampletMedia";
import { GrampletInfoDialog } from "./GrampletInfoDialog";
import { grampletFilterExpr } from "./grampletContext";
import { grampletKind } from "./grampletManifest";
import { GrampletResultView, type RunStatus } from "./GrampletResultView";
import { OBJECT_TYPES, OBJECT_TYPE_LABELS } from "./objectEndpoints";
import type { Gramplet, GrampletOutputResponse, PyodideWorkerResponse } from "./types";
import { answerTokenRequest } from "./workerToken";
import { answerEnvRequest } from "./workerEnv";
import { grampletGrampsSettings } from "./grampletSettings";
import classes from "./PyodidePocPanel.module.css";
import { t } from "../i18n/i18n";
import { grampletName } from "./grampletText";
import { useStoreText } from "./useStoreText";
import { STORAGE_KEYS, viewGrampletPanelCollapsedKey, viewGrampletWindowGeometryKey } from "../store/storageKeys";
import { newId } from "../newId";

/** An expanded View Gramplet's floating window -- its id in the shared
 * window stack and bottom dock (store/windowStack.ts, store/bottomDock.ts).
 * One per Gramplet: each expanded tab gets its own window. */
function expandedWindowId(grampletId: string): string {
  return `view-gramplet:${grampletId}`;
}

/** A View Gramplet's latest run, as shown inline or in its window. */
interface ShownResult {
  status: RunStatus;
  response: GrampletOutputResponse | null;
}

/** One expanded View Gramplet's window, in the order they were opened (for
 * the default cascade). */
interface ExpandedEntry {
  id: string;
  minimized: boolean;
}

// Pulls in prismjs/react-simple-code-editor -- lazy for the same reason
// MenuBar.tsx's own "Add Gramplet…" import is, so a session that never
// opens this never fetches either.
const GrampletEditDialog = lazy(() =>
  import("./GrampletEditDialog").then((m) => ({ default: m.GrampletEditDialog }))
);

type ListStatus = "loading" | "ready" | "error";

// Persisted the same way DataTable's own column widths are (see
// store/columnWidths.ts) -- one localStorage number, written on drag end
// rather than per pointermove frame.
const HEIGHT_STORAGE_KEY = STORAGE_KEYS.viewGrampletPanelHeight;
const DEFAULT_HEIGHT = 220;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 600;

function clampHeight(height: number): number {
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height));
}

function readStoredHeight(): number {
  const raw = Number(localStorage.getItem(HEIGHT_STORAGE_KEY));
  return Number.isFinite(raw) && raw > 0 ? clampHeight(raw) : DEFAULT_HEIGHT;
}

// Per-view (one key per object-type list, e.g. Person vs. Family each
// remember their own), unlike `height` above which is one shared value --
// a Gramplet author working in Family doesn't want Person's "I left this
// expanded" choice to leak over. Collapsed is the default (no stored key
// yet) rather than expanded: most lists most of the time have no reason
// to show this at all, it's an opt-in tool, not a permanent fixture.
function collapsedStorageKey(viewKey: string): string {
  return viewGrampletPanelCollapsedKey(viewKey);
}

function readStoredCollapsed(viewKey: string): boolean {
  const raw = localStorage.getItem(collapsedStorageKey(viewKey));
  return raw === null ? true : raw === "1";
}

/** Whether two selections hold the same records in the same order --
 * usually the very same array, since ViewStore replaces it on change. */
function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  return a === b || (a.length === b.length && a.every((handle, i) => handle === b[i]));
}

export function PyodidePocPanel({ viewKey }: { viewKey: string }) {
  // Gates "Create new Gramplet" and each tab's own edit-pencil below --
  // see grampletMedia.ts's GRAMPLET_AUTHOR_PERMISSION doc comment for why
  // this is a higher bar than plain Media edit rights. Read once per
  // render, same as every other hasPermissions() call site in this app
  // (the JWT it reads doesn't change mid-render).
  const canAuthor = canAuthorGramplets();
  const [gramplets, setGramplets] = useState<Gramplet[]>([]);
  useStoreText(gramplets);
  const [listStatus, setListStatus] = useState<ListStatus>("loading");
  const [activeId, setActiveId] = useState<string | null>(null);
  // Each shown Gramplet's latest result, by Gramplet id -- the active tab's
  // (shown in the panel) and every expanded one's (shown in its own
  // window), which can all be different Gramplets at once. resultsRef
  // mirrors it for the long-lived worker handler and the run-effect.
  const [results, setResults] = useState<Record<string, ShownResult>>({});
  const resultsRef = useRef(results);
  resultsRef.current = results;
  function setResult(grampletId: string, result: ShownResult) {
    setResults((prev) => {
      const old = prev[grampletId];
      if (old && old.status === result.status && old.response === result.response) return prev;
      return { ...prev, [grampletId]: result };
    });
  }
  // Expanded View Gramplets, each in its own floating window. A minimized
  // one is a chip in the bottom dock -- its window (and the result portaled
  // into it) stays mounted, just hidden.
  const [expanded, setExpanded] = useState<ExpandedEntry[]>([]);
  const windowStack = useSyncExternalStore(subscribeWindowStack, getWindowStack);
  const dockOffsetMap = dockOffsets(useSyncExternalStore(subscribeDock, getDock));
  // Callback-ref state (not useRef) for the containers each result is
  // portaled into, since a plain ref wouldn't be readable during render, and
  // a window's container doesn't exist at all until that window mounts.
  const [resultInlineHost, setResultInlineHost] = useState<HTMLDivElement | null>(null);
  const [expandedHosts, setExpandedHosts] = useState<Record<string, HTMLDivElement | null>>({});
  // One stable ref callback per Gramplet id -- a new function each render
  // would make React call it with null and then the element every render,
  // and each call sets state.
  const hostRefCallbacks = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  function expandedHostRef(grampletId: string) {
    let callback = hostRefCallbacks.current.get(grampletId);
    if (!callback) {
      callback = (el) =>
        setExpandedHosts((prev) => (prev[grampletId] === el ? prev : { ...prev, [grampletId]: el }));
      hostRefCallbacks.current.set(grampletId, callback);
    }
    return callback;
  }
  const [height, setHeight] = useState<number>(readStoredHeight);
  const [collapsed, setCollapsed] = useState<boolean>(() => readStoredCollapsed(viewKey));
  const [creatingNew, setCreatingNew] = useState(false);
  const [editingHandle, setEditingHandle] = useState<string | null>(null);
  const [infoGramplet, setInfoGramplet] = useState<Gramplet | null>(null);
  // Bumped by the live-sync subscription below to force the active tab's
  // Gramplet to re-run even when `gramplets` itself hasn't changed (e.g. a
  // Person was edited, not a Gramplet). Part of the run-effect's own deps.
  const [runNonce, setRunNonce] = useState(0);
  // Bumped by the selection-subscription effect below, but only while the
  // active tab's Gramplet has listensToSelection set -- a second, separate
  // nonce from runNonce above (a different trigger: "the row selected on
  // this view changed" vs. "some tree data changed"), even though both
  // just force the run-effect to reconsider the same way.
  const [selectionNonce, setSelectionNonce] = useState(0);
  const workerRef = useRef<Worker | null>(null);
  // One cached result per Gramplet id, so switching back to an
  // already-run tab reuses it instead of re-executing -- see the
  // run-effect below for how `code`/`runNonce` decide a cache hit vs. miss.
  // Only ever holds *finished* runs (status "done"/"error") -- a run still
  // queued or executing lives in runningRef below instead, until it ends.
  const resultCacheRef = useRef<
    Map<
      string,
      {
        code: string;
        runNonce: number;
        selectedHandle: string | null;
        selectedHandles: readonly string[];
        whereExpr: string | null;
        status: RunStatus;
        response: GrampletOutputResponse | null;
      }
    >
  >(new Map());
  // One in-flight run per Gramplet id, queued or actively running (see
  // RunStatus) -- separate from resultCacheRef so re-selecting a tab whose
  // run hasn't finished yet (switch away, switch back before it's done)
  // reattaches to what's already running instead of the run-effect below
  // mistaking "not in resultCacheRef yet" for "never started" and posting
  // a duplicate RunGrampletRequest, restarting it from scratch. Entries
  // move to resultCacheRef and are deleted from here once their run ends
  // (see getWorker()'s own onmessage handler below) -- kept updated for
  // *every* in-flight Gramplet, active tab or not, so switching back to a
  // backgrounded one shows its latest progress rather than nothing.
  const runningRef = useRef<
    Map<
      string,
      {
        code: string;
        runNonce: number;
        selectedHandle: string | null;
        selectedHandles: readonly string[];
        whereExpr: string | null;
        runId: string;
        status: RunStatus;
        response: GrampletOutputResponse | null;
      }
    >
  >(new Map());
  // runId -> Gramplet id, so the one shared worker.onmessage handler below
  // (set up once, not per-run) knows which runningRef entry a given
  // PyodideWorkerResponse belongs to -- the message itself only carries
  // the runId (see PyodideWorkerResponse in types.ts), not the Gramplet id.
  const runIdToGrampletRef = useRef<Map<string, string>>(new Map());
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  // An expanded window counts as showing its result even with the panel
  // collapsed -- you can collapse the panel to give the list its room back
  // and keep Gramplets up in their windows.
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rerunTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The last selectedHandle the selection-subscription effect below has
  // seen, so it can tell a real change apart from ViewStore's subscribe()
  // firing for some *other* snapshot field (loadedCount, revision, ...) --
  // subscribe() itself carries no payload, just "something changed",
  // see viewStore.ts.
  const lastSelectedHandleRef = useRef<string | null>(null);
  // Every ticked row, for get_selection(): ticking another row re-runs a
  // listening Gramplet too.
  const lastSelectedHandlesRef = useRef<readonly string[]>([]);
  // Same idea as lastSelectedHandleRef above, but for the filter-reactivity
  // half of the effect below (Gramplet.listensToFilter, ViewStore's
  // whereExpr).
  const lastWhereExprRef = useRef<string | null>(null);

  function getWorker(): Worker {
    if (!workerRef.current) {
      const worker = new Worker(new URL("./pyodideWorker.ts", import.meta.url), { type: "module" });
      // Set up once for the worker's whole lifetime (not reassigned per
      // run, the way it used to be) -- pyodideWorker.ts serializes
      // execution but keeps running a backgrounded tab's Gramplet to
      // completion, so messages for *any* in-flight run can arrive at any
      // time, not just the currently active tab's. Routes each one via
      // runIdToGrampletRef/runningRef instead of assuming the latest
      // message belongs to whichever run was posted most recently.
      worker.onmessage = (event: MessageEvent<PyodideWorkerResponse>) => {
        const data = event.data;
        if (answerTokenRequest(worker, data)) return;
        if (answerEnvRequest(worker, data)) return;
        // st.progress()'s value for a window's minimized chip -- the bar
        // itself arrives in the "progress" output snapshot.
        if (data.type === "run-progress") return;
        // View Gramplets never change data (their runs never set
        // allowChanges), so there's never anything here to save.
        if (data.type === "commit-changes") {
          worker.postMessage({ type: "commit-result", requestId: data.requestId, ok: false, error: t("View Gramplets can't change data.") });
          return;
        }
        const gid = runIdToGrampletRef.current.get(data.runId);
        if (!gid) return; // Unknown/already-cleaned-up runId -- nothing to do.
        const entry = runningRef.current.get(gid);
        if (!entry || entry.runId !== data.runId) return; // Superseded by a newer run for this same tab.

        if (data.type === "started") {
          entry.status = "loading";
        } else if (data.type === "progress") {
          entry.status = "loading";
          entry.response = data;
        } else {
          // Terminal ("blocks" or "error") -- this run is over. Move it
          // from runningRef into the finished-results cache and stop
          // routing further messages for this runId (there shouldn't be
          // any more, but belt-and-suspenders).
          entry.status = data.type === "error" ? "error" : "done";
          entry.response = data;
          runningRef.current.delete(gid);
          runIdToGrampletRef.current.delete(data.runId);
          resultCacheRef.current.set(gid, {
            code: entry.code,
            runNonce: entry.runNonce,
            selectedHandle: entry.selectedHandle,
            selectedHandles: entry.selectedHandles,
            whereExpr: entry.whereExpr,
            status: entry.status,
            response: entry.response,
          });
        }

        // Any Gramplet, not just the active tab's -- an expanded one shows
        // its result in its own window.
        setResult(gid, { status: entry.status, response: entry.response });
      };
      workerRef.current = worker;
    }
    return workerRef.current;
  }

  // `fresh` for a reload reacting to a change (live sync, a save) -- see
  // fetchGramplets()'s doc comment.
  async function loadGramplets(fresh = false) {
    setListStatus("loading");
    try {
      // Only View Gramplets belong in this panel -- (window) Gramplets run
      // from the Gramplets menu instead (GrampletWindows.tsx).
      setGramplets((await fetchGramplets({ fresh })).filter((g) => grampletKind(g) === "view"));
      setListStatus("ready");
    } catch (err) {
      console.error("[gramplets] failed to load", err);
      setListStatus("error");
    }
  }

  useEffect(() => {
    loadGramplets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live-sync reactivity. A Gramplet is a tagged Media object, so deleting
  // or editing one anywhere -- the Media list's own delete button, another
  // tab's edit-pencil, another user entirely -- should be reflected here
  // without a manual reload: a "media" table notification refetches the
  // list (debounced 300ms, same window ViewStore.requeryDebounced uses,
  // so a burst of changes only refetches once), which is what actually
  // fixes "deleting a Gramplet doesn't drop its tab" -- tabGramplets/
  // availableGramplets above are derived straight from `gramplets`.
  //
  // Separately: which table should re-run the *active* tab's Gramplet?
  // Its Python code can read any object type, and there's no static way
  // to know which ones a given Gramplet actually touches -- so this is
  // deliberately broad rather than dependency-tracked: ANY tree change
  // re-runs it (bumping runNonce, in the run-effect's own deps below),
  // debounced longer (1s, a real Pyodide execution rather than a plain
  // refetch) and skipped while this panel is collapsed, since a rerun
  // nobody can see is wasted work. Only what's showing re-runs (the panel's
  // active tab, and each expanded window) -- background tabs and other
  // views' panels don't. A "media"
  // notification is handled by the reload above instead (which already
  // changes `gramplets`, itself in the run-effect's deps), not this path
  // too, so an edited Gramplet doesn't trigger two runs back to back.
  useEffect(() => {
    return subscribeTreeChange((notification) => {
      if (notification.table === "media") {
        if (reloadTimerRef.current) return;
        reloadTimerRef.current = setTimeout(() => {
          reloadTimerRef.current = null;
          loadGramplets(true);
        }, 300);
        return;
      }
      if ((collapsedRef.current && expandedRef.current.length === 0) || rerunTimerRef.current) return;
      rerunTimerRef.current = setTimeout(() => {
        rerunTimerRef.current = null;
        setRunNonce((n) => n + 1);
      }, 1000);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Selection/filter reactivity, opt-in per Gramplet (Gramplet.
  // listensToSelection / Gramplet.listensToFilter) -- unlike the
  // tree-change effect above (deliberately broad: any change, any
  // Gramplet), this only subscribes at all when the *active* tab's own
  // Gramplet asked for at least one of the two, so a plain tree-wide
  // summary Gramplet (most of them) pays nothing extra just because some
  // other row got clicked or the filter box was edited. Both live on the
  // same ViewStore snapshot, so one subscription covers both -- carries no
  // payload (just "something in this view's snapshot changed" --
  // loadedCount, revision, ... as well as selectedHandle/whereExpr/
  // pickerExpr), so lastSelectedHandleRef/lastWhereExprRef are what tell a
  // real change in the field this Gramplet actually asked about apart from
  // one of those unrelated snapshot updates (or a change in the *other*
  // field, when only one of the two flags is set). "The filter" -- what
  // lastWhereExprRef tracks -- is grampletFilterExpr(snap) (see its own
  // doc comment above), not the snapshot's raw whereExpr: a filter applied
  // through the "Filters" picker (a saved filter or Custom Rule) changes
  // only pickerExpr, which is just as much "the filter changing" from a
  // listening Gramplet's point of view as a FilterBar search is. Only the
  // active tab reacts, same as
  // the tree-change effect -- a backgrounded listening Gramplet just picks
  // up the latest selection/filter next time it's reactivated (its own
  // activeId-driven run, below). Expanded windows react too, each for
  // itself: the run-effect's cache check below reruns only the ones whose
  // own listened-to field changed.
  const watchedIds = [...new Set([...(activeId ? [activeId] : []), ...expanded.map((e) => e.id)])];
  const watchedKey = watchedIds.join("\n");
  useEffect(() => {
    const watched = gramplets.filter((g) => watchedIds.includes(g.id));
    const listensToSelection = watched.some((g) => g.listensToSelection);
    const listensToFilter = watched.some((g) => g.listensToFilter);
    if (!listensToSelection && !listensToFilter) return;
    const store = getViewStore(viewKey);
    const snapshot = store.getSnapshot();
    lastSelectedHandleRef.current = snapshot.selectedHandle;
    lastSelectedHandlesRef.current = snapshot.selectedHandles;
    lastWhereExprRef.current = grampletFilterExpr(snapshot);
    return store.subscribe(() => {
      const snap = store.getSnapshot();
      // runQuery() (a filter/sort change) emits twice: once synchronously
      // when it starts (status "loading", selection already cleared but
      // whereExpr/pickerExpr still the *old* committed values) and again
      // once the fetch settles (status "ready", filter now actually
      // updated). Reacting to the first would rerun this Gramplet against
      // stale data, immediately followed by a second, correct rerun -- a
      // visible "flash old data, then new data". Skipping the loading
      // snapshot means only the settled one is compared against the refs
      // below, so a single filter/selection change yields a single rerun.
      if (snap.status === "loading") return;
      const currentFilterExpr = grampletFilterExpr(snap);
      const selectionChanged =
        listensToSelection &&
        (snap.selectedHandle !== lastSelectedHandleRef.current ||
          !sameSelection(snap.selectedHandles, lastSelectedHandlesRef.current));
      const filterChanged = listensToFilter && currentFilterExpr !== lastWhereExprRef.current;
      lastSelectedHandleRef.current = snap.selectedHandle;
      lastSelectedHandlesRef.current = snap.selectedHandles;
      lastWhereExprRef.current = currentFilterExpr;
      if (selectionChanged || filterChanged) setSelectionNonce((n) => n + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, watchedKey, gramplets]);

  // Which of the fetched Gramplets show as a tab on *this* view in *this
  // browser* (effectiveAddedViews() -- this viewer's own localStorage
  // choice, see grampletMedia.ts) vs. which are eligible but not added yet
  // (`views` says this type is allowed, but it's not in the effective
  // addedViews) -- the "+ Add Gramplet" menu's own options. `views` falls
  // back to OBJECT_TYPES only for TS's sake -- fetchGramplets() already
  // normalizes every real Gramplet to have it set, see grampletMedia.ts.
  const tabGramplets = gramplets.filter((g) => effectiveAddedViews(g).includes(viewKey));
  const availableGramplets = gramplets.filter(
    (g) => (g.views ?? OBJECT_TYPES).includes(viewKey) && !effectiveAddedViews(g).includes(viewKey)
  );

  // Keeps the active tab valid across a view switch (Person -> Family
  // changes which Gramplets are tabs here at all) and after an add/remove
  // changes this view's own tab set.
  useEffect(() => {
    setActiveId((current) => (current && tabGramplets.some((g) => g.id === current) ? current : tabGramplets[0]?.id ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, gramplets]);

  // Re-reads this view's own stored collapsed state on a view switch --
  // App.tsx doesn't remount this component per view (a Gramplet is
  // tree-wide, see this file's own top comment), so the `collapsed`
  // state's initial useState() lazy-init only ever runs once, for
  // whichever view was active on mount.
  useEffect(() => {
    setCollapsed(readStoredCollapsed(viewKey));
  }, [viewKey]);

  // Each expanded window, like every other floating window, takes part in
  // the shared stacking order and bottom dock. Leaving every list view
  // (a chart, say) unmounts this panel, and the windows with it -- the
  // cleanup below gives back their places in both.
  function openExpanded(grampletId: string) {
    setExpanded((prev) =>
      prev.some((e) => e.id === grampletId)
        ? prev.map((e) => (e.id === grampletId ? { ...e, minimized: false } : e))
        : [...prev, { id: grampletId, minimized: false }]
    );
    undock(expandedWindowId(grampletId));
    raiseWindow(expandedWindowId(grampletId));
  }

  function closeExpanded(grampletId: string) {
    setExpanded((prev) => prev.filter((e) => e.id !== grampletId));
    undock(expandedWindowId(grampletId));
    removeWindow(expandedWindowId(grampletId));
  }

  function minimizeExpanded(grampletId: string, minimized: boolean) {
    setExpanded((prev) => prev.map((e) => (e.id === grampletId ? { ...e, minimized } : e)));
    if (minimized) {
      dock(expandedWindowId(grampletId), GRAMPLET_CHIP_WIDTH);
    } else {
      undock(expandedWindowId(grampletId));
      raiseWindow(expandedWindowId(grampletId));
    }
  }

  // A window whose Gramplet isn't a tab on this view (any more) closes: a
  // View Gramplet runs against its list, so switching to a list it isn't
  // added to, removing it from this one, or deleting it ends its window.
  // One that is a tab here too stays open and reruns for this list.
  const tabIdsKey = tabGramplets.map((g) => g.id).join("\n");
  useEffect(() => {
    if (listStatus !== "ready") return;
    const tabIds = new Set(tabGramplets.map((g) => g.id));
    for (const entry of expandedRef.current) {
      if (!tabIds.has(entry.id)) closeExpanded(entry.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listStatus, tabIdsKey]);

  useEffect(
    () => () => {
      for (const entry of expandedRef.current) {
        undock(expandedWindowId(entry.id));
        removeWindow(expandedWindowId(entry.id));
      }
    },
    []
  );

  // Local-only now (F9) -- no permission needed, no tree write, and no
  // `gramplet.handle` guard either (this browser's own tab layout isn't
  // tied to the Media object's existence the way saving its manifest was).
  // setGramplets() with a new array (same contents) is just to force a
  // re-render -- tabGramplets/availableGramplets above read
  // effectiveAddedViews() fresh on every render, they just have no other
  // way to know a plain localStorage write happened.
  function removeFromView(gramplet: Gramplet) {
    writeLocalAddedViews(gramplet.id, effectiveAddedViews(gramplet).filter((v) => v !== viewKey));
    setGramplets((prev) => [...prev]);
  }

  function addToView(gramplet: Gramplet) {
    writeLocalAddedViews(gramplet.id, [...effectiveAddedViews(gramplet), viewKey]);
    setGramplets((prev) => [...prev]);
    setActiveId(gramplet.id);
  }

  // Shared by "Create new Gramplet" (in the same menu as "+ Add
  // Gramplet") and each tab's own edit-pencil: either way, a refetch picks
  // up the save, and selecting it as the active tab makes the result
  // immediately visible. Doesn't touch this view's own tab layout --
  // handleNewGrampletSaved below does that for the "new" case, and editing
  // an existing tab shouldn't move it in or out of anyone's view at all.
  async function handleGrampletDialogSaved(gramplet: Gramplet) {
    await loadGramplets(true);
    setActiveId(gramplet.id);
  }

  // "Create new Gramplet"'s own onSaved -- unlike an edit, a brand new
  // Gramplet should show up as a tab right back where it was created
  // (matching what `newGramplet(defaultViewKey)`'s in-memory addedViews
  // used to do server-side, before F9 made addedViews local-only and
  // stopped writing it to the tree at all -- see grampletMedia.ts's
  // uploadGramplet()). `gramplet.addedViews` here is that same in-memory
  // value GrampletEditDialog's handleSave() computed and handed back, just
  // never persisted -- seeding *this browser's* localStorage with it is
  // this view's replacement for what used to be a shared tree write.
  async function handleNewGrampletSaved(gramplet: Gramplet) {
    if (gramplet.addedViews?.length) writeLocalAddedViews(gramplet.id, gramplet.addedViews);
    await handleGrampletDialogSaved(gramplet);
  }

  // Runs the selected tab's gramplet -- on mount (the initially-active
  // tab), again whenever `gramplets` itself changes (e.g. a live-sync
  // reload picked up an edited Gramplet), again whenever `runNonce` is
  // bumped (the live-sync subscription above, for a tree change to
  // something other than a Gramplet itself), again whenever `viewKey`
  // changes (the same Gramplet id can be a tab on more than one view --
  // its selectedType/selectedHandle below differ per view even when
  // nothing else does), and again whenever `selectionNonce` is bumped
  // (the selection/filter-subscription effect above, only for a Gramplet
  // with listensToSelection and/or listensToFilter set). Three cases,
  // checked in order:
  //  1. resultCacheRef already has a *finished* result for this exact
  //     code/runNonce (and, only for whichever of selectedHandle/whereExpr
  //     this Gramplet actually listens to) -- reuse it, no re-run. A
  //     Gramplet's code is typically a one-shot query, not something that
  //     needs re-executing just because the user looked away and back --
  //     and a non-listening Gramplet's cache stays valid across a
  //     selection/filter change it never asked to know about, same as it
  //     always has.
  //  2. runningRef already has this exact code/runNonce/selectedHandle/
  //     whereExpr *in flight* (queued or actively running, from an earlier
  //     selection of this same tab that hasn't finished yet) -- reattach
  //     to it (show whatever it's at right now) rather than posting a
  //     second, redundant RunGrampletRequest that would restart it from
  //     scratch.
  //  3. Neither -- genuinely new, so post a RunGrampletRequest (carrying
  //     the view's *current* selectedType/selectedHandle, read fresh here
  //     regardless of whether this particular run was triggered BY a
  //     selection change) and record it in runningRef. getWorker()'s own
  //     onmessage handler (set up once, not here) tracks it from here on,
  //     whether or not this tab stays selected until it finishes.
  // Nothing runs while the panel is collapsed, except Gramplets up in their
  // own expanded windows -- a result nobody can see
  // isn't worth booting Pyodide for (a first run downloads ~12MB of
  // wasm/stdlib, plus any packages the Gramplet imports), the same
  // reasoning the tree-change rerun above already skips collapsed panels
  // by. `collapsed` is in the deps, so expanding the panel runs (or
  // reattaches to/reuses) the active tab right then via the usual cases.
  // The check itself reads the stored per-view value, not `collapsed`:
  // on a view switch, `collapsed` is only re-read for the new view by the
  // effect above, so for that one commit it still holds the *previous*
  // view's value (toggleCollapsed() writes both together, so the stored
  // value is never behind the state). Each shown Gramplet (the active tab,
  // and every expanded one) goes through the three cases on its own.
  const expandedKey = expanded.map((e) => e.id).join("\n");
  useEffect(() => {
    const shownIds = new Set(expanded.map((e) => e.id));
    if (activeId && !readStoredCollapsed(viewKey)) shownIds.add(activeId);
    const viewSnapshot = getViewStore(viewKey).getSnapshot();
    const selectedHandle = viewSnapshot.selectedHandle;
    const selectedHandles = viewSnapshot.selectedHandles;
    const selectedType = selectedHandle !== null ? viewKey : null;
    const whereExpr = grampletFilterExpr(viewSnapshot);

    for (const gramplet of gramplets) {
      if (!shownIds.has(gramplet.id)) continue;
      const cacheKey = gramplet.id;
      const listensToSelection = gramplet.listensToSelection ?? false;
      const listensToFilter = gramplet.listensToFilter ?? false;

      const cached = resultCacheRef.current.get(cacheKey);
      if (
        cached &&
        cached.code === gramplet.code &&
        cached.runNonce === runNonce &&
        (!listensToSelection ||
          (cached.selectedHandle === selectedHandle && sameSelection(cached.selectedHandles, selectedHandles))) &&
        (!listensToFilter || cached.whereExpr === whereExpr)
      ) {
        setResult(cacheKey, { status: cached.status, response: cached.response });
        continue;
      }

      const inFlight = runningRef.current.get(cacheKey);
      if (
        inFlight &&
        inFlight.code === gramplet.code &&
        inFlight.runNonce === runNonce &&
        (!listensToSelection ||
          (inFlight.selectedHandle === selectedHandle && sameSelection(inFlight.selectedHandles, selectedHandles))) &&
        (!listensToFilter || inFlight.whereExpr === whereExpr)
      ) {
        setResult(cacheKey, { status: inFlight.status, response: inFlight.response });
        continue;
      }

      // Keeps showing this Gramplet's previous result while it reruns (a
      // selection/filter change, or a live tree-change bump via runNonce),
      // same reasoning as runWidgetEvent below: GrampletResultView keeps
      // rendering the previous blocks through "queued"/"loading" so it
      // updates in place instead of flickering out to placeholder text and
      // back. Results are kept per Gramplet, so this is never another
      // Gramplet's output. The runningRef entry is seeded with it too: the
      // "started" ack that arrives once the worker picks this run up only
      // updates `entry.status`, and the onmessage handler then shows
      // `entry.response` -- seeding it with null would wipe the previous
      // blocks at that moment.
      const priorResponse = resultsRef.current[cacheKey]?.response ?? null;

      const runId = newId();
      setResult(cacheKey, { status: "queued", response: priorResponse });
      runIdToGrampletRef.current.set(runId, cacheKey);
      runningRef.current.set(cacheKey, {
        code: gramplet.code,
        runNonce,
        selectedHandle,
        selectedHandles,
        whereExpr,
        runId,
        status: "queued",
        response: priorResponse,
      });
      getWorker().postMessage({
        type: "run-gramplet",
        code: gramplet.code,
        zip: gramplet.zip,
        zipChecksum: gramplet.zipChecksum,
        runId,
        grampletId: gramplet.id,
        selectedType,
        selectedHandle,
        selectionHandles: selectedHandles,
        whereExpr,
        filterType: viewKey,
        homePersonHandle: getHomePersonHandle(),
        grampsSettings: grampletGrampsSettings(),
        inLawPattern: t("{0}'s {1}"),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, gramplets, runNonce, selectionNonce, viewKey, collapsed, expandedKey]);

  // A click on an st.*-widget in the active tab's own rendered output (see
  // GrampletResultView's onWidgetEvent prop / stBootstrap.ts's st.button())
  // -- posts a fresh RunGrampletRequest the same way the effect above does,
  // registered into runningRef/runIdToGrampletRef so getWorker()'s one
  // shared onmessage handler (below) drives it through queued/loading/done
  // exactly like any other run, including caching the finished result into
  // resultCacheRef. Unlike the effect, this always posts a genuinely new
  // run -- a widget click is itself the reason to rerun, so there's no
  // cache lookup to short-circuit here.
  function runWidgetEvent(grampletId: string, key: string, value: unknown) {
    const gramplet = gramplets.find((g) => g.id === grampletId);
    if (!gramplet) return;
    const cacheKey = gramplet.id;
    const runId = newId();
    // Read fresh, same as the run-effect above -- a widget click always
    // carries whatever's currently selected/filtered, regardless of
    // listensToSelection/listensToFilter (those flags only govern whether
    // a selection/filter change *by itself* triggers a rerun, not what a
    // rerun for some other reason sees).
    const viewSnapshot = getViewStore(viewKey).getSnapshot();
    const selectedHandle = viewSnapshot.selectedHandle;
    const selectedType = selectedHandle !== null ? viewKey : null;
    const whereExpr = grampletFilterExpr(viewSnapshot);
    // Keeps the previous response -- GrampletResultView.tsx keeps rendering
    // its blocks through "queued"/"loading" so a widget rerun updates in
    // place (the clicked button/input stays on screen) instead of
    // flickering out to placeholder text and back.
    const response = resultsRef.current[cacheKey]?.response ?? null;
    setResult(cacheKey, { status: "queued", response });
    runIdToGrampletRef.current.set(runId, cacheKey);
    runningRef.current.set(cacheKey, {
      code: gramplet.code,
      runNonce,
      selectedHandle,
      selectedHandles: viewSnapshot.selectedHandles,
      whereExpr,
      runId,
      status: "queued",
      // Same reasoning as the run-effect's own priorResponse above: seeded
      // with what's already on screen, so the "started" ack doesn't wipe it
      // before the terminal response arrives.
      response,
    });
    getWorker().postMessage({
      type: "run-gramplet",
      code: gramplet.code,
      zip: gramplet.zip,
      zipChecksum: gramplet.zipChecksum,
      runId,
      grampletId: gramplet.id,
      selectedType,
      selectedHandle,
      selectionHandles: viewSnapshot.selectedHandles,
      whereExpr,
      filterType: viewKey,
      homePersonHandle: getHomePersonHandle(),
      grampsSettings: grampletGrampsSettings(),
      inLawPattern: t("{0}'s {1}"),
      widgetEvent: { key, value },
    });
  }

  // Divider sits above the panel and drags its height -- same pointer-
  // capture drag pattern as DataTable's column resizer (startResize
  // there), just along Y instead of X: dragging up (clientY decreasing)
  // grows the panel since it's anchored to the bottom of the flex column.
  function startResize(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height;
    let finalHeight = startHeight;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);

    function onMove(ev: PointerEvent) {
      finalHeight = clampHeight(startHeight + (startY - ev.clientY));
      setHeight(finalHeight);
    }
    function onUp(ev: PointerEvent) {
      handle.releasePointerCapture(ev.pointerId);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      localStorage.setItem(HEIGHT_STORAGE_KEY, String(finalHeight));
    }
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
  }

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(collapsedStorageKey(viewKey), next ? "1" : "0");
      return next;
    });
  }

  const typeLabel = OBJECT_TYPE_LABELS[viewKey] ?? viewKey;
  const activeExpanded = expanded.some((e) => e.id === activeId);
  // Where each shown Gramplet's result goes: its own window if expanded,
  // the panel if it's the active tab.
  const resultTargets: { id: string; host: HTMLDivElement }[] = [];
  for (const entry of expanded) {
    const host = expandedHosts[entry.id] ?? (entry.id === activeId ? resultInlineHost : null);
    if (host) resultTargets.push({ id: entry.id, host });
  }
  if (activeId && !activeExpanded && resultInlineHost) resultTargets.push({ id: activeId, host: resultInlineHost });

  return (
    <Box {...OWN_ARROW_KEYS} style={{ flex: "0 0 auto", display: "flex", flexDirection: "column" }}>
      {/* Drag handle, same pattern as DataTable's resizeHandle -- only
          meaningful (and only shown) while there's a panel below it to
          resize. */}
      {!collapsed && (
        <div
          onPointerDown={startResize}
          style={{
            height: 6,
            flexShrink: 0,
            cursor: "row-resize",
            borderTop: "1px solid var(--mantine-color-default-border)",
            background: "var(--mantine-color-body)",
          }}
        />
      )}
      {/* Collapsible header, same UnstyledButton + plain-text-triangle
          convention as AsideSplit.tsx's "Reference detail" strip. */}
      <UnstyledButton
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        style={{
          flexShrink: 0,
          textAlign: "left",
          padding: "6px var(--mantine-spacing-md)",
          borderTop: collapsed ? "1px solid var(--mantine-color-default-border)" : undefined,
          borderBottom: !collapsed ? "1px solid var(--mantine-color-default-border)" : undefined,
          background: "var(--mantine-color-default-hover)",
        }}
      >
        <Group gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed">
            {collapsed ? "▴" : "▾"}
          </Text>
          <Text size="xs" c="dimmed" fw={600}>
            {t("View Gramplets")}
          </Text>
        </Group>
      </UnstyledButton>
      {!collapsed && (
        <Box
          style={{
            height,
            flexShrink: 0,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {listStatus === "loading" && (
            <Group px="sm" pt="xs" gap="xs">
              <Loader size="xs" />
              <Text size="xs" c="dimmed">
                {t("Loading View Gramplets…")}
              </Text>
            </Group>
          )}
          {listStatus === "error" && (
            <Box px="sm" pt="xs">
              <Alert color="red" title={t("Couldn't load View Gramplets")}>
                {t("Check the console for details.")}
              </Alert>
            </Box>
          )}
          {listStatus === "ready" && (
            <>
              <Tabs value={activeId} onChange={setActiveId} style={{ flexShrink: 0 }}>
                <Group justify="space-between" wrap="nowrap" pr="sm" gap="xs">
                  <Tabs.List px="sm" style={{ flex: 1, minWidth: 0, overflowX: "auto", flexWrap: "nowrap" }}>
                    {tabGramplets.map((gramplet) => (
                      <Tabs.Tab
                        key={gramplet.id}
                        value={gramplet.id}
                        className={classes.tab}
                        style={{ paddingInlineStart: 0 }}
                        rightSection={
                          <Group gap={2} wrap="nowrap" className={classes.tabActions}>
                            {/* component="span" -- this Group sits inside
                                Tabs.Tab's own rightSection, and Tabs.Tab
                                itself renders as a real <button role="tab">;
                                CircleGlyphButton's default <button> would
                                otherwise nest inside it, invalid HTML (see
                                its own doc comment on this prop). */}
                            <CircleGlyphButton
                              component="span"
                              glyph="?"
                              label={t("Help")}
                              size={14}
                              onClick={(e) => {
                                e.stopPropagation();
                                setInfoGramplet(gramplet);
                              }}
                            />
                            {canAuthor && (
                              <CircleGlyphButton
                                component="span"
                                glyph="✏️"
                                label={t("Edit {name}").replace("{name}", grampletName(gramplet))}
                                size={14}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingHandle(gramplet.handle ?? null);
                                }}
                              />
                            )}
                            <CircleGlyphButton
                              component="span"
                              glyph="−"
                              label={t("Remove from view")}
                              size={14}
                              onClick={(e) => {
                                e.stopPropagation();
                                removeFromView(gramplet);
                              }}
                            />
                          </Group>
                        }
                      >
                        {grampletName(gramplet)}
                      </Tabs.Tab>
                    ))}
                  </Tabs.List>
                  {/* Here in the tab row, not floating over the result,
                      where it covered the Gramplet's own controls (the
                      bibliography's Copy button, say). */}
                  {!activeExpanded && activeId && (
                    <CircleGlyphButton glyph="⤢" label={t("Expand")} onClick={() => openExpanded(activeId)} />
                  )}
                  <Menu position="bottom-end" withinPortal>
                    <Menu.Target>
                      <CircleGlyphButton glyph="+" label={t("Add a View Gramplet")} onClick={() => {}} />
                    </Menu.Target>
                    <Menu.Dropdown>
                      {canAuthor && (
                        <Menu.Item onClick={() => setCreatingNew(true)}>{t("Create new View Gramplet")}</Menu.Item>
                      )}
                      {availableGramplets.length > 0 && (
                        <>
                          <Menu.Divider />
                          <ScrollArea.Autosize mah={300} type="auto">
                            {availableGramplets.map((gramplet) => (
                              <Tooltip
                                key={gramplet.id}
                                label={gramplet.description}
                                disabled={!gramplet.description}
                                position="right"
                                openDelay={300}
                                multiline
                                w={260}
                                withArrow
                              >
                                <Menu.Item onClick={() => addToView(gramplet)} style={{ maxWidth: 320 }}>
                                  <Text size="sm">{grampletName(gramplet)}</Text>
                                </Menu.Item>
                              </Tooltip>
                            ))}
                          </ScrollArea.Autosize>
                        </>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                </Group>
              </Tabs>
              <Box
                p="sm"
                pos="relative"
                style={{ flex: 1, minHeight: 0, overflow: "auto" }}
              >
                {tabGramplets.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    {gramplets.length === 0
                      ? t("No View Gramplets on this tree yet -- use + above to create one.")
                      : `No View Gramplets added to ${typeLabel} yet -- use + above to add one.`}
                  </Text>
                ) : (
                  <>
                    {activeExpanded && activeId && (
                      <Group gap="xs" wrap="nowrap">
                        <Text size="xs" c="dimmed">
                          {t("Shown in its own window.")}
                        </Text>
                        <Button size="compact-xs" variant="default" onClick={() => closeExpanded(activeId)}>
                          {t("Show here")}
                        </Button>
                      </Group>
                    )}
                    {/* The active tab's result mounts here (see the
                        createPortal() calls below) -- kept as a plain empty
                        div rather than rendering <GrampletResultView>
                        directly so each Gramplet has exactly one, portaled
                        into either this div or its own window's div. */}
                    <div ref={setResultInlineHost} />
                  </>
                )}
              </Box>
            </>
          )}
        </Box>
      )}
      {creatingNew && (
        <Suspense fallback={null}>
          <GrampletEditDialog
            target={{ kind: "new", defaultViewKey: viewKey }}
            onClose={() => setCreatingNew(false)}
            onSaved={handleNewGrampletSaved}
          />
        </Suspense>
      )}
      {infoGramplet && <GrampletInfoDialog gramplet={infoGramplet} opened onClose={() => setInfoGramplet(null)} />}
      {editingHandle && (
        <Suspense fallback={null}>
          <GrampletEditDialog
            target={{ kind: "edit", handle: editingHandle }}
            onClose={() => setEditingHandle(null)}
            onSaved={handleGrampletDialogSaved}
          />
        </Suspense>
      )}
      {/* Each expanded result, in the same kind of floating window as a
          (window) Gramplet: drag, resize, maximize, or minimize it to a chip
          in the bottom dock. Not Mantine's <Modal> -- that unmounts its
          content whenever closed, and the window has to stay mounted while
          minimized so the result portaled into it is still there. */}
      {expanded.map((entry, i) => {
        const windowId = expandedWindowId(entry.id);
        const expandedGramplet = tabGramplets.find((g) => g.id === entry.id);
        return createPortal(
          <FloatingWindow
            storageKey={viewGrampletWindowGeometryKey(entry.id)}
            bodyClassName="gramplet-fit-area"
            title={expandedGramplet ? grampletName(expandedGramplet) : t("View Gramplets")}
            headerButtons={
              expandedGramplet && (
                <CircleGlyphButton glyph="?" label={t("Help")} onClick={() => setInfoGramplet(expandedGramplet)} size={18} />
              )
            }
            zIndex={windowZIndex(windowStack, windowId)}
            minimized={entry.minimized}
            chipRight={dockOffsetMap.get(windowId) ?? DOCK_MARGIN}
            chipWidth={GRAMPLET_CHIP_WIDTH}
            cascadeIndex={i}
            defaultWidth={Math.min(900, Math.round(window.innerWidth * 0.7))}
            defaultHeight={Math.min(700, Math.round(window.innerHeight * 0.7))}
            onFocus={() => raiseWindow(windowId)}
            onMinimize={(minimized) => minimizeExpanded(entry.id, minimized)}
            onClose={() => closeExpanded(entry.id)}
          >
            <div ref={expandedHostRef(entry.id)} />
          </FloatingWindow>,
          // Not document.body -- React (since v17) scopes its synthetic
          // event delegation to the DOM node createRoot() was given
          // (main.tsx: document.getElementById("root")), so a portal under
          // document.body would never see React's own onClick (found live:
          // ObjectCellButton's table-row click silently didn't fire).
          // Portaling into #root keeps the window inside React's
          // delegation scope while escaping this panel's own clipped
          // container.
          document.getElementById("root") ?? document.body,
          windowId,
        );
      })}
      {/* One <GrampletResultView> per shown Gramplet, keyed by its id,
          portaled into its window's div when expanded and into the panel's
          div when it's the active tab. While a just-expanded window's div
          hasn't committed its ref yet (one render), the active tab falls
          back to the panel's div, which stays mounted (just empty) the
          whole time, so its result never drops out for a frame -- found
          live as a flash of the "Running…" placeholder. */}
      {resultTargets.map(({ id, host }) =>
        createPortal(
          <GrampletResultView
            status={results[id]?.status ?? "loading"}
            response={results[id]?.response ?? null}
            onWidgetEvent={(key, value) => runWidgetEvent(id, key, value)}
          />,
          host,
          `result:${id}`,
        ),
      )}
    </Box>
  );
}
