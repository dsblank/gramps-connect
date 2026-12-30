// One instance per ViewConfig: owns that view's local sql.js cache, its
// OPFS persistence, background page fill, and live-sync patching. Ported
// from the original Layer 2/3 spike's browser.ts (module-level viewStates
// Map + runQuery/ensureViewLoaded/applyLiveChange; since removed, see git
// history), restructured as a class exposing subscribe()/getSnapshot()
// (see ../hooks/useViewStore.ts, a useSyncExternalStore wrapper) instead
// of imperative DOM updates.
//
// Row data itself is deliberately *not* part of the reactive snapshot --
// getRows()/getRowState() are called synchronously and imperatively during
// render (a pull, not a push), same as the original's renderVisible().
import type { Database, SqlJsStatic } from "sql.js";
import { getToken } from "../auth/auth";
import { fetchByHandle, fetchPage, testGoqlSelect } from "./api";
import { notifications } from "@mantine/notifications";
import {
  appliedCustomColumns, applyColumnSettings, columnExpression, expressionDependencies, markBroken, thenByCacheKey,
} from "./columnSettings";
import { columnSort, locateSortKey, orderByFor, sortColumnFor } from "./columnSort";
import { goqlNamespaceForEndpoint } from "./goqlCompletion";
import { t } from "../i18n/i18n";
import { loadFromOpfs, saveToOpfs, clearOpfs } from "./opfs";
import { fetchServerState, isCacheStale, updateCachedCursor, writeCacheMeta } from "./cacheMeta";
import { createTableSql, insertSql, upsertSql, updateSql, toRowValues, toUpdateRowValues } from "./sql";
import { fetchTopicsByActivity, sortsByTopicActivity } from "./topicOrder";
import { defaultOrderBy, SORT_ROW_LIMIT, type ColumnConfig, type OrderBy, type ViewConfig } from "./views";
import { loadDisplaySettings, subscribeDisplaySettings } from "./displaySettings";
import type { TreeChangeNotification } from "./historyPoll";
import { getHomePersonHandle } from "./homePersonPreference";

export type RowState = "unloaded" | "loading" | "loaded";
export type ViewStatus = "idle" | "loading" | "ready" | "error";

export interface ViewSnapshot {
  loadedCount: number;
  totalCount: number;
  whereExpr: string | null;
  /** The "Filters" picker's own contribution (FilterPickerDialog.tsx),
   * AND-ed with `whereExpr`/`baseFilter` inside combinedFilter() -- kept
   * as its own field, not folded into `whereExpr`, for exactly the same
   * reason `whereExpr` is kept separate from `baseFilter`: FilterBar reads
   * `whereExpr` as "what the user typed" and must never see the picker's
   * contribution show up in there (or vice versa) as if it came from the
   * other surface. Applying/clearing one never touches the other -- see
   * setPickerFilter()/clearPickerFilter(). */
  pickerExpr: string | null;
  /** Current sort -- always populated (defaults to the view's static
   * orderBy, see ViewConfig.orderBy's doc comment), and shown in the UI
   * as such from the very first render, not just after a click. That's
   * what lets DataTable's header just read this one value: a column
   * whose two-click round trip (asc -> desc -> asc) happens to land back
   * on the view's default column+direction is showing the same,
   * correctly-labeled arrow the whole time, not silently reverting to an
   * unmarked-looking state. */
  orderBy: OrderBy;
  status: ViewStatus;
  error: string | null;
  /** Bumped on every emit(), including an in-place live-sync UPDATE that
   * leaves loadedCount/totalCount unchanged -- callers that cache windowed
   * row reads (see DataTable.tsx's useMemo) must key on this too, not just
   * loadedCount, or a same-count row patch silently never re-renders. */
  revision: number;
  /** The clicked row's index and handle, for DetailPanel -- kept here
   * (rather than as component-local state in DataTable) so a sibling
   * component can read the same selection without prop-drilling through
   * App.tsx. Cleared on a fresh runQuery() (see there) since a new
   * where_expr/sort means the old index no longer names the same row. */
  selectedIndex: number | null;
  selectedHandle: string | null;
  /** Every currently-selected handle, ordered by click order (most recently
   * clicked/ctrl+clicked last). `selectedHandle`/`selectedIndex` always
   * mirror the last element of this array (the "anchor") -- kept that way
   * so every existing single-select consumer (RelatedPanel's single mount,
   * Pyodide's get_selected() via PyodidePocPanel.tsx, useHistorySync.ts,
   * navigateToHandle) needs no changes at all. `select()` collapses this to
   * a single element; `toggleSelect()` (ctrl/cmd+click) adds or removes one
   * element without disturbing the rest. */
  selectedHandles: string[];
  /** Parallel to selectedHandles (same order, same length) -- the local
   * row index each selected handle currently occupies, for DataTable's
   * index-based highlighting/rendering (row data itself carries no handle
   * column, see getRows()'s doc comment on why -- only ViewStore's own
   * sql.js cache does). */
  selectedIndices: number[];
  /** True when the current selection is the one applied automatically
   * against a freshly loaded cache (see applyDefaultSelection) rather than
   * one the user actually clicked or navigated to. The detail panes read
   * the selection the same way either way -- this exists only so
   * useHistorySync.ts can keep a default selection *out* of the URL: a
   * default is by definition what any visit to this view already shows, so
   * mirroring it into the hash would both push a history entry the user
   * never asked for and make Back (which lands on the handle-less `#view`
   * route -- "no explicit selection") immediately bounce forward again. */
  selectionIsDefault: boolean;
  /** Bumped only when a live-sync notification's handle matches
   * selectedHandle -- unlike `revision` (bumped for any row in this
   * view), this lets a detail panel refetch when *its own* record
   * changes without also refetching every time some other, unrelated row
   * in the table is live-patched. See RelatedPanel.tsx's `revision`
   * prop, which is fed this instead of the table-wide `revision`. */
  selectedRevision: number;
  /** True while selectAll() waits for the background fill -- so a
   * Ctrl/Cmd+A on a large list that's still loading shows progress
   * (loadedCount of totalCount) instead of appearing to do nothing. */
  selectingAll: boolean;
}

/** Past this many selected handles, reconcileSelection() reads every
 * handle's position in one pass instead of two queries per handle -- see
 * indexOfSelected(). */
const SELECTION_INDEX_LOOKUP_LIMIT = 20;

/** refreshDependents(): rows fetched per request, and the most it patches
 * row by row before a plain requery is cheaper (a much-used place can be
 * on thousands of events). */
const DEPENDENT_FETCH_BATCH = 50;
const MAX_DEPENDENT_REFRESH = 500;

const EMPTY_SNAPSHOT_BASE = {
  loadedCount: 0,
  totalCount: 0,
  whereExpr: null,
  pickerExpr: null,
  status: "idle" as const,
  error: null,
  revision: 0,
  selectedIndex: null,
  selectedHandle: null,
  selectedHandles: [] as string[],
  selectingAll: false,
  selectedIndices: [] as number[],
  selectionIsDefault: false,
  selectedRevision: 0,
};

/** `value` walked down `segments` ("surname_list[0]", "surname"), or
 * undefined where a step is missing. */
function walkPath(value: unknown, segments: string[]): unknown {
  for (const segment of segments) {
    const match = /^([^[]*)((?:\[\d+\])*)$/.exec(segment);
    if (!match) return undefined;
    if (match[1]) value = (value as Record<string, unknown> | null | undefined)?.[match[1]];
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) {
      value = Array.isArray(value) ? value[Number(index[1])] : undefined;
    }
  }
  return value;
}

export class ViewStore {
  readonly view: ViewConfig;
  private getSql: () => Promise<SqlJsStatic>;
  private db: Database | null = null;
  /** While the list is filtered (whereExpr or pickerExpr), the unfiltered
   * db it showed just before -- for readers that need the whole tree
   * whatever the list shows (the Map and Timeline, charts, a Gramplet's
   * relationship chart): see the `unfiltered` option on readColumns() and
   * readRowByHandle(). Null while unfiltered (`db` is that copy then).
   * Live sync is suspended for a filtered list (useLiveSync.ts), so this
   * goes no staler than the list itself; every page a filtered query
   * fetches is copied in too (mirrorToUnfiltered), so an edit made here
   * while filtered still shows, and removeDeleted() drops rows from both.
   * Clearing the filter refetches from the server and closes it. */
  private unfilteredDb: Database | null = null;
  /** The unfiltered result's totalCount when unfilteredDb was kept. */
  private unfilteredTotal = 0;
  /** The tree's whole count for a list filtered from its very first load
   * (no unfilteredDb to read it from): one count-only query, see
   * fetchTreeTotal(). Null until it lands, or while unfiltered. */
  private fetchedTreeTotal: number | null = null;
  /** Set once fetchTreeTotal() starts, so it runs once per filtered
   * excursion (not once per render, and not again after a failure);
   * cleared with fetchedTreeTotal when the list goes back to unfiltered. */
  private treeTotalRequested = false;
  private loadedCount = 0;
  private totalCount = 0;
  private whereExpr: string | null = null;
  /** See ViewSnapshot.pickerExpr's doc comment. */
  private pickerExpr: string | null = null;
  /** The whereExpr/pickerExpr the latest filter change is moving to, set
   * the moment that change starts. whereExpr/pickerExpr above only change
   * when a query's rows land, and the changes that keep the selected row
   * (clearFilter(), clearPickerFilter(), applyWhereExpr(), ...) make a
   * server round trip before their query even starts. A second change
   * started in that gap builds on these, not on the old committed values:
   * otherwise a search typed right after clicking the Filters picker's ×
   * re-sent the old picker filter, and its query (the newer one) cancelled
   * the clear's, leaving the list filtered with the button showing none.
   * A change that finds its own target overwritten after its round trip
   * has been superseded and doesn't run its query. */
  private wantedWhereExpr: string | null = null;
  private wantedPickerExpr: string | null = null;
  /** Current sort actually sent to the server -- defaults to the view's
   * default (defaultOrderBy(): People's follows the tree's name format, see
   * onDefaultOrderChange()), changed otherwise only via setSort(). Kept
   * separate from the view's own default (the one to fall back to) so
   * each view's sort choice is independent per-instance state, same
   * treatment as whereExpr. Every key of the clicked column's sort (its
   * own, its thenBy, the default order's -- see columnSort.ts); the
   * snapshot exposes only the first, which is what the header arrow shows. */
  private orderBy: OrderBy[];
  /** The `key` of the column whose header click set `orderBy`; null while
   * it's the default order. */
  private sortColumnKey: string | null = null;
  private status: ViewStatus = "idle";
  private error: string | null = null;
  /** Bumped on every runQuery() call; a stale in-flight background fill
   * checks this and bails out rather than clobbering a newer query's state
   * once the caller has moved on to a different where_expr (or away from
   * this view entirely). */
  private queryGeneration = 0;
  private revision = 0;
  private selectedIndex: number | null = null;
  private selectedHandle: string | null = null;
  private selectedHandles: string[] = [];
  private selectedIndices: number[] = [];
  /** The index a shift+click range-selects *from* -- updated by select()
   * and toggleSelect() (a plain or ctrl/cmd+click moves it to wherever was
   * just clicked) but deliberately left untouched by selectRange() itself,
   * so repeated shift+clicks keep extending/shrinking the range from the
   * same fixed start rather than drifting to the last shift+click. */
  private rangeAnchorIndex: number | null = null;
  private selectionIsDefault = false;
  private selectedRevision = 0;
  private selectingAll = false;
  /** Whatever was selected right before the currently-active filter
   * started (captured in runQuery() on the null -> non-null whereExpr
   * transition) -- clearFilter() falls back to this when the selection it
   * would otherwise restore is only the filtered set's own auto-picked
   * default (see selectionIsDefault), not something the user actually
   * clicked while filtered. Without it, clearing a filter the user never
   * clicked into (e.g. a GOQL query that doesn't happen to include the
   * pre-filter record) lands on that unrelated default row instead of
   * back where the user started. */
  private preFilterHandle: string | null = null;
  /** See navigateToHandle()'s doc comment -- true only while it's using
   * runQuery() purely to drop whereExpr, not as a real filter change. */
  private suppressSelectionClear = false;
  /** See requeryDebounced()'s doc comment. */
  private requeryTimer: ReturnType<typeof setTimeout> | null = null;
  /** True from just before a runQuery()'s background fill starts walking
   * pages until it finishes (or errors out) -- spans past runQuery()'s own
   * returned promise, which resolves once page one is visible. See
   * requeryDebounced()'s doc comment on why this gates queuing instead of
   * superseding. */
  private backgroundFillActive = false;
  /** Set by requeryDebounced() when a trigger arrives while
   * backgroundFillActive -- consumed by settleBackgroundFill() once the
   * in-flight fill finishes. Only ever holds the latest cursor: several
   * triggers during one fill coalesce into a single follow-up requery. */
  private hasPendingRequery = false;
  private pendingRequeryCursor: number | undefined;
  /** Load only the rows someone gets to, not the whole list: Viewer mode's
   * People and Families (registry.ts), shown a page of cards at a time. Off
   * for every other list, and in Researcher mode: the table scrolls to any
   * row, so there the background fill always runs to the end. While on, the
   * list may hold just the first rows of the result for as long as it's
   * open (see holdsPart()), so anything that needs a particular record, or
   * all of them, has to ask the server: readOrFetchRow(),
   * isMissingRows(). */
  private onDemand = false;
  /** How many rows ensureRows() has asked for; the fill stops once it has
   * them. Back to 0 with each new search or sort. */
  private wantedRows = 0;
  /** Whether `db` holds the result's last row, so there's no more to load. */
  private reachedEnd = false;
  /** The order `db`'s rows were fetched in. Not `orderBy`: a new sort sets
   * that before its rows arrive, or fail to. */
  private rowsOrder: OrderBy[] = [];
  /** For a list to be saved once whole: the server's state from before its
   * first page was fetched (see runQuery()), kept while the fill is stopped
   * short. */
  private heldServerState: ReturnType<typeof fetchServerState> | null = null;
  /** A resumed fill failed, and one requery has been tried for it. */
  private resumeFailed = false;
  private totalTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: ViewSnapshot;

  constructor(view: ViewConfig, getSql: () => Promise<SqlJsStatic>) {
    this.view = view;
    this.getSql = getSql;
    this.orderBy = defaultOrderBy(view);
    this.snapshot = { ...EMPTY_SNAPSHOT_BASE, orderBy: this.orderBy[0] };
    this.lastDefaultOrder = JSON.stringify(this.orderBy);
    if (view.defaultOrderBy) subscribeDisplaySettings(() => this.onDefaultOrderChange());
  }

  /** JSON of the default order as of the last check -- see
   * onDefaultOrderChange(). */
  private lastDefaultOrder: string;

  /** Back to the view's default order. */
  private resetOrder(): void {
    this.orderBy = defaultOrderBy(this.view);
    this.sortColumnKey = null;
  }

  private isDefaultOrder(): boolean {
    return JSON.stringify(this.orderBy) === JSON.stringify(defaultOrderBy(this.view));
  }

  /** Display settings changed (loaded, or saved in Preferences): if that
   * moved a settings-driven default sort (People's name format) and the
   * user is still on the old default -- not a column they clicked -- re-sort
   * by the new one, keeping the selection. */
  private onDefaultOrderChange(): void {
    const next = defaultOrderBy(this.view);
    const nextJson = JSON.stringify(next);
    if (nextJson === this.lastDefaultOrder) return;
    const wasDefault = JSON.stringify(this.orderBy) === this.lastDefaultOrder;
    this.lastDefaultOrder = nextJson;
    if (!wasDefault) return;
    this.orderBy = next;
    if (this.db) {
      this.runQueryPreservingSelection(undefined).catch((err) => {
        console.error(`[${this.view.label}] re-sort after a name format change failed`, err);
      });
    } else {
      this.emit();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ViewSnapshot => this.snapshot;

  private emit() {
    this.revision += 1;
    this.snapshot = {
      loadedCount: this.loadedCount,
      totalCount: this.totalCount,
      whereExpr: this.whereExpr,
      pickerExpr: this.pickerExpr,
      orderBy: this.orderBy[0],
      status: this.status,
      error: this.error,
      revision: this.revision,
      selectedIndex: this.selectedIndex,
      selectedHandle: this.selectedHandle,
      selectedHandles: this.selectedHandles,
      selectedIndices: this.selectedIndices,
      selectionIsDefault: this.selectionIsDefault,
      selectedRevision: this.selectedRevision,
      selectingAll: this.selectingAll,
    };
    for (const listener of this.listeners) listener();
  }

  /** See `onDemand`. Turned off (Researcher mode), a list that stopped short
   * loads the rest. */
  setLoadOnDemand(on: boolean): void {
    if (on === this.onDemand) return;
    this.onDemand = on;
    this.resumeIfWanted();
    this.emit();
  }

  loadsOnDemand(): boolean {
    return this.onDemand;
  }

  /** Asks for the first `count` rows, on a list that loads on demand; every
   * other list is loading all of them anyway. Safe to call on each render. */
  ensureRows(count: number): void {
    if (!this.onDemand) return;
    this.wantedRows = Math.max(this.wantedRows, count);
    this.resumeIfWanted();
  }

  /** Whether an `unfiltered` read here may lack records the tree has because
   * this list loads on demand. */
  isMissingRows(): boolean {
    return this.onDemand && (!this.reachedEnd || this.whereExpr !== null || this.pickerExpr !== null);
  }

  /** On demand, and stopped (or still) short of the whole result. */
  private holdsPart(): boolean {
    return this.onDemand && this.db !== null && !this.reachedEnd;
  }

  private wantsRowsPast(count: number): boolean {
    return !this.onDemand || count < this.wantedRows;
  }

  private countRows(db: Database): number {
    return Number(db.exec(`SELECT COUNT(*) FROM ${this.view.key};`)[0]?.values[0]?.[0] ?? 0);
  }

  /** Starts the stopped fill again if more rows are wanted. Not while a
   * query's first page is on its way: its own fill reads `wantedRows`. */
  private resumeIfWanted(): void {
    if (!this.db || this.reachedEnd || this.backgroundFillActive || this.status === "loading") return;
    if (this.wantsRowsPast(this.loadedCount)) void this.resumeFill();
  }

  /** Goes on where a stopped fill left off. Starts after the last row
   * cached *now*, not after the last one fetched: live sync keeps the
   * cached rows the first N of the server's order while the fill is
   * stopped, and may have moved or deleted the one it stopped at. */
  private async resumeFill(): Promise<void> {
    const db = this.db;
    if (!db) return;
    const generation = this.queryGeneration;
    this.backgroundFillActive = true;
    let lastEmitAt = 0;
    try {
      while (!this.reachedEnd && this.wantsRowsPast(this.loadedCount)) {
        const last = db.exec(`SELECT handle FROM ${this.view.key} ORDER BY rowid DESC LIMIT 1;`)[0]?.values[0]?.[0];
        const { page } = await fetchPage(
          this.view, await getToken(), (last as string | undefined) ?? null, false,
          this.combinedFilter(this.whereExpr, this.pickerExpr), this.rowsOrder,
        );
        // Superseded: that query owns backgroundFillActive now, and has
        // closed `db` or will.
        if (generation !== this.queryGeneration) return;
        const before = this.countRows(db);
        // Replacing, as live sync may have added one of these meanwhile.
        const stmt = db.prepare(upsertSql(this.view));
        try {
          this.insertPage(db, stmt, page.items);
        } finally {
          stmt.free();
        }
        this.mirrorToUnfiltered(page.items);
        this.loadedCount = this.countRows(db);
        this.totalCount = Math.max(this.totalCount, this.loadedCount);
        this.resumeFailed = false;
        // A record selected from further down than was loaded may have its
        // row now, a place or two from where the server last counted it.
        if (this.selectedHandles.length === 1) {
          const index = this.getIndexForHandle(this.selectedHandles[0]);
          if (index !== null) {
            this.selectedIndex = index;
            this.selectedIndices = [index];
          }
        }
        if (page.next_after === null) {
          this.reachedEnd = true;
          this.totalCount = this.loadedCount;
        } else if (this.loadedCount <= before) {
          break; // nothing new: asking again would get the same page
        }
        const now = Date.now();
        if (this.reachedEnd || !this.wantsRowsPast(this.loadedCount) || now - lastEmitAt >= 150) {
          lastEmitAt = now;
          this.emit();
        }
      }
      const held = this.heldServerState;
      if (this.reachedEnd && held) {
        this.heldServerState = null;
        const server = await held;
        if (generation !== this.queryGeneration) return;
        if (server) {
          writeCacheMeta(db, this.view, server, this.loadedCount);
          await saveToOpfs(this.view.opfsFilename, db.export());
        }
      }
    } catch (err) {
      console.error(`[${this.view.label}] loading more rows failed`, err);
      // The row it continues after may be gone from the server, unknown to
      // someone without live sync (Guests): fetch the list afresh, once.
      if (generation === this.queryGeneration && !this.resumeFailed) {
        this.resumeFailed = true;
        this.hasPendingRequery = true;
      }
    }
    if (generation === this.queryGeneration) this.settleBackgroundFill();
  }

  /** Counts the list again on the server, shortly: with only part of it
   * here, a live change to a record that isn't doesn't say whether the list
   * got longer or shorter. */
  private refreshTotalSoon(): void {
    if (this.totalTimer) return;
    this.totalTimer = setTimeout(() => {
      this.totalTimer = null;
      const generation = this.queryGeneration;
      void (async () => {
        const { totalCount } = await fetchPage(
          this.view, await getToken(), null, true, this.combinedFilter(this.whereExpr, this.pickerExpr),
          defaultOrderBy(this.view), 1, [],
        );
        if (totalCount === null || generation !== this.queryGeneration || !this.holdsPart()) return;
        this.totalCount = Math.max(totalCount, this.loadedCount);
        this.emit();
      })().catch((err) => console.error(`[${this.view.label}] recounting failed`, err));
    }, 100);
  }

  getRowState(index: number): RowState {
    if (!this.db) return "unloaded";
    return index < this.loadedCount ? "loaded" : "loading";
  }

  /** Records which row DataTable's click handler landed on, for DetailPanel
   * to pick up via the snapshot. Looks the handle up with the same
   * order/direction as getRows() so it names the same row the user
   * actually clicked, not whatever happens to be at that offset under the
   * default order. */
  select(index: number): void {
    if (!this.db) return;
    this.selectedIndex = index;
    this.selectedHandle = this.getHandleAt(index);
    this.selectedHandles = this.selectedHandle !== null ? [this.selectedHandle] : [];
    this.selectedIndices = this.selectedHandle !== null ? [index] : [];
    this.rangeAnchorIndex = index;
    this.selectionIsDefault = false;
    this.emit();
  }

  /** Ctrl/cmd+click: adds `index`'s row to the selection, or removes it if
   * already selected -- unlike select(), never collapses the rest of the
   * selection. The just-toggled-on handle becomes the new anchor
   * (selectedHandle/selectedIndex); toggling off the anchor falls back to
   * whatever's now last in the array (or "nothing selected" if that empties
   * it) rather than re-picking a default -- a deliberate deselect shouldn't
   * silently reselect row 0. */
  toggleSelect(index: number): void {
    if (!this.db) return;
    const handle = this.getHandleAt(index);
    if (handle === null) return;
    const pos = this.selectedHandles.indexOf(handle);
    if (pos !== -1) {
      this.selectedHandles = this.selectedHandles.filter((_, i) => i !== pos);
      this.selectedIndices = this.selectedIndices.filter((_, i) => i !== pos);
    } else {
      this.selectedHandles = [...this.selectedHandles, handle];
      this.selectedIndices = [...this.selectedIndices, index];
    }
    this.selectedHandle = this.selectedHandles[this.selectedHandles.length - 1] ?? null;
    this.selectedIndex = this.selectedIndices[this.selectedIndices.length - 1] ?? null;
    this.rangeAnchorIndex = index;
    this.selectionIsDefault = false;
    this.emit();
  }

  /** Shift+click: replaces the selection with the contiguous range between
   * `rangeAnchorIndex` (wherever the last plain or ctrl/cmd+click landed --
   * see its own doc comment) and `index`, inclusive of both ends, same as
   * a file browser's shift+click. Any length: the whole range is read from
   * the local cache in one query, never fetched. A clicked row is always
   * already loaded, and the background fill loads from the top down, so
   * every row between anchor and click is too; the bail when the range
   * comes back short is only defensive (a range reaching past what's
   * loaded can't be resolved, so the selection is left as it was). */
  selectRange(index: number): void {
    if (!this.db) return;
    const anchor = this.rangeAnchorIndex ?? index;
    const lo = Math.min(anchor, index);
    const hi = Math.max(anchor, index);
    const handles = this.getHandlesInRange(lo, hi - lo + 1);
    if (handles.length !== hi - lo + 1) {
      // On a list that loads on demand the anchor can be a record from
      // further down than what's loaded (a link): start from this one.
      if (this.holdsPart()) this.select(index);
      return;
    }
    this.selectedHandles = handles;
    this.selectedIndices = handles.map((_, i) => lo + i);
    // The just-clicked endpoint, not necessarily the last array element
    // (that's only true when extending downward) -- see this method's own
    // doc comment on rangeAnchorIndex staying put across repeated
    // shift+clicks, which the anchor-vs-index direction can flip.
    this.selectedHandle = handles[index - lo];
    this.selectedIndex = index;
    this.selectionIsDefault = false;
    this.emit();
  }

  /** Ctrl/Cmd+A: selects every row of the current result -- everything the
   * list's search/filter shows, waiting for the background fill to load
   * the rest first. The anchor (selectedHandle/selectedIndex) stays on the
   * row that was already selected, so the detail pane and the URL don't
   * jump; with nothing selected it becomes the first row. Bails if the
   * query changes while waiting (a new search or sort means a different
   * "all"). */
  async selectAll(): Promise<void> {
    const generation = this.queryGeneration;
    if (this.backgroundFillActive || this.holdsPart()) {
      this.selectingAll = true;
      this.emit();
    }
    try {
      await this.whenFullyLoaded();
    } finally {
      if (this.selectingAll) {
        this.selectingAll = false;
        this.emit();
      }
    }
    // Still short: loading the rest failed, and part of the list isn't "all".
    if (!this.db || generation !== this.queryGeneration || this.holdsPart()) return;
    const handles = this.getHandlesInRange(0, this.loadedCount);
    if (handles.length === 0) return;
    this.selectedHandles = handles;
    this.selectedIndices = handles.map((_, i) => i);
    if (this.selectedIndex === null || this.selectedHandle === null) {
      this.selectedIndex = 0;
      this.selectedHandle = handles[0];
      this.rangeAnchorIndex = 0;
    }
    this.selectionIsDefault = false;
    this.emit();
  }

  /** Replaces the selection with `rows` (local row index and handle, as
   * already read from this cache), in the order given; the last one becomes
   * the anchor. For a layout that isn't the list's own row order -- the
   * Media list's folders mode (MediaFolders.tsx), whose shift+click and
   * Ctrl/Cmd+A cover the open folder's files, not a run of list rows.
   * Leaves the list's own shift+click anchor alone. */
  selectRows(rows: { index: number; handle: string }[]): void {
    if (!this.db || rows.length === 0) return;
    this.selectedHandles = rows.map((row) => row.handle);
    this.selectedIndices = rows.map((row) => row.index);
    const anchor = rows[rows.length - 1];
    this.selectedHandle = anchor.handle;
    this.selectedIndex = anchor.index;
    this.selectionIsDefault = false;
    this.emit();
  }

  /** `count` handles from local index `start` on, in display order -- one
   * query for any range length. LIMIT/OFFSET over `ORDER BY rowid`, same as
   * getHandleAt(), not `rowid BETWEEN`: rowids keep display order but not
   * necessarily contiguity. */
  private getHandlesInRange(start: number, count: number): string[] {
    if (!this.db || count <= 0) return [];
    const res = this.db.exec(
      `SELECT handle FROM ${this.view.key} ORDER BY rowid LIMIT ? OFFSET ?;`,
      [count, start]
    );
    return (res[0]?.values ?? []).map((row) => row[0] as string);
  }

  /** Bumps selectedRevision (the same signal applyLiveChange() sends a
   * live-synced edit of the selected row) without touching any cached row
   * data -- for a write that goes straight to the server via some other
   * path (useMediaDrop.ts attaching a dropped file directly to the viewed
   * record, bypassing the edit-dialog/draftStack flow entirely), so
   * RelatedPanel's own revision-keyed effect refetches this record's detail
   * immediately instead of waiting up to one live-sync poll interval.
   * No-op if `handle` isn't the current selection. */
  touchSelected(handle: string): void {
    if (handle !== this.selectedHandle) return;
    this.selectedRevision += 1;
    this.emit();
  }

  /** Selects the first row whenever nothing is selected against a loaded
   * cache, so the detail panes always have a record to show. An empty
   * right-hand pane is a dead half of the window, and the first row is
   * both the cheapest thing to show and the one the user would most
   * likely have clicked on arriving anyway. Called from every point a
   * selection can go null with rows present: a finished query (fresh
   * load, filter change, sort change), a live delete of the selected row
   * (reconcileSelection), and history navigation to a handle-less route
   * (clearSelection).
   *
   * Sets fields only, never emits -- every caller is already emitting in
   * the same pass for its own reasons. The result is flagged as a
   * *default* selection (see ViewSnapshot.selectionIsDefault) so it stays
   * out of the URL; only a real click or navigation puts a handle there. */
  private applyDefaultSelection(): void {
    if (!this.db || this.selectedIndex !== null || this.totalCount === 0) return;
    const handle = this.getHandleAt(0);
    if (handle === null) return; // totalCount > 0 but page one hasn't landed yet
    this.selectedIndex = 0;
    this.selectedHandle = handle;
    this.selectedHandles = [handle];
    this.selectedIndices = [0];
    this.rangeAnchorIndex = 0;
    this.selectionIsDefault = true;
  }

  /** Drops an *explicit* selection -- used when history navigation (see
   * useHistorySync.ts) lands on a view-only URL (no handle segment).
   * Falls back to the default selection rather than to nothing at all:
   * a handle-less route means "whatever this view shows by default", and
   * that's now the first row, not a blank detail pane. Already being on
   * the default is therefore a no-op, not a reason to re-emit -- Back to a
   * view-only route would otherwise churn a snapshot on every press. */
  clearSelection(): void {
    if (this.selectionIsDefault) return;
    if (this.selectedIndex === null && this.selectedHandle === null) return;
    this.resetToDefaultSelection();
    this.emit();
  }

  /** Drops whatever's currently selected and falls back to the default
   * (row 0, if the cache has one) -- clearSelection()'s own "nothing
   * survived" tail. Sets fields only, never emits -- same convention as
   * applyDefaultSelection(), which this calls. */
  private resetToDefaultSelection(): void {
    this.selectedIndex = null;
    this.selectedHandle = null;
    this.selectedHandles = [];
    this.selectedIndices = [];
    this.rangeAnchorIndex = null;
    this.selectionIsDefault = false;
    this.applyDefaultSelection();
  }

  /** Selects an (index, handle) pair the caller already knows to be
   * correct -- unlike select(), doesn't re-derive the handle from the
   * local cache at that index. Used by navigateToHandle(), which computes
   * both authoritatively via a server round trip; the local cache may not
   * have reached that far yet (see its own doc comment). */
  private selectAt(index: number, handle: string): void {
    this.selectedIndex = index;
    this.selectedHandle = handle;
    this.selectedHandles = [handle];
    this.selectedIndices = [index];
    this.rangeAnchorIndex = index;
    this.selectionIsDefault = false;
    this.emit();
  }

  /** Jumps to `handle`'s row -- e.g. a person link in PersonDetail's
   * parents/family sections -- regardless of whether the local cache has
   * loaded that far yet. Drops any active filter first (both `whereExpr`
   * and the "Filters" picker's `pickerExpr`, by default -- see the options
   * below): a linked record isn't guaranteed to match either one (and the
   * point of following a link is to see that record, not to have it
   * silently fail to appear). Returns false if the handle doesn't resolve
   * to a row at all (a dangling reference), true once selection has moved
   * to it.
   *
   * `dropWhereExpr`/`dropPickerFilter` (both default `true`, i.e. drop
   * both) let clearFilter()/clearPickerFilter() reuse this same
   * find-and-reselect logic while dropping only *their own* side --
   * clearing the typed search box must never also silently drop an active
   * picker filter, or vice versa. */
  async navigateToHandle(
    handle: string,
    options?: { dropWhereExpr?: boolean; dropPickerFilter?: boolean },
  ): Promise<boolean> {
    const dropWhereExpr = options?.dropWhereExpr ?? true;
    const dropPickerFilter = options?.dropPickerFilter ?? true;
    const isFiltered =
      (dropWhereExpr && (this.whereExpr !== null || this.wantedWhereExpr !== null)) ||
      (dropPickerFilter && (this.pickerExpr !== null || this.wantedPickerExpr !== null));
    if (!isFiltered) {
      return this.reselectIfStillVisible(handle);
    }
    // The side being dropped is wanted null from now on; the side being
    // kept is whatever it's on its way to (see wantedWhereExpr).
    if (dropWhereExpr) this.wantedWhereExpr = null;
    if (dropPickerFilter) this.wantedPickerExpr = null;
    const targetWhereExpr = this.wantedWhereExpr;
    const targetPickerExpr = this.wantedPickerExpr;
    // Resolved *before* dropping the filter(s), against these explicit
    // target values rather than `this.whereExpr`/`this.pickerExpr` (still
    // the pre-drop ones at this point) -- a pure, side-effect-free server
    // round trip. Threading the result into runQuery() as pendingSelection
    // lets it land atomically inside swapIn(), the same instant the
    // dropped-filter rows become the visible ones: resolving it only
    // *after* awaiting runQuery() (as this used to) left a real gap where
    // runQuery()'s own page-one swap already emitted -- with
    // suppressSelectionClear keeping the *old* selectedIndex/selectedHandle
    // untouched through it, now paired against the newly-dropped-filter
    // rows they don't actually describe. DataTable highlights purely by
    // index, so that gap could show a completely unrelated row as
    // "selected" until this resolved a moment later -- exactly the
    // reoccurring "wrong row highlighted" bug, just moved one level down
    // (see [[project_selection_preserving_search_sort_fix]]).
    const index = await this.findGlobalIndex(handle, targetWhereExpr, targetPickerExpr);
    // A newer change set a filter on a side this one drops: it's been
    // superseded, and that change's own query shows its result.
    if ((dropWhereExpr && this.wantedWhereExpr !== null) || (dropPickerFilter && this.wantedPickerExpr !== null)) {
      return true;
    }
    const pickerOption = dropPickerFilter ? { pickerExpr: null } : {};
    const whereArg = dropWhereExpr ? null : undefined; // undefined: keep whatever it's on its way to
    if (index === null) {
      // Doesn't resolve even once the filter(s) are dropped (deleted, or a
      // dangling reference) -- the drop itself still has to happen, just
      // with the ordinary wipe-and-default-select every other "selection
      // didn't survive" case gets.
      await this.runQuery(whereArg, false, pickerOption);
      return false;
    }
    if (this.wantedWhereExpr !== targetWhereExpr || this.wantedPickerExpr !== targetPickerExpr) {
      // A kept side changed during the round trip, so `index` was worked
      // out for rows this query won't show: default selection instead.
      await this.runQuery(whereArg, false, pickerOption);
      return true;
    }
    this.suppressSelectionClear = true;
    try {
      await this.runQuery(whereArg, false, { ...pickerOption, pendingSelection: { index, handle } });
    } finally {
      this.suppressSelectionClear = false;
    }
    return true;
  }

  /** Re-selects `handle` at its authoritative current position if it still
   * matches whatever's currently filtering the view (server round trip via
   * findGlobalIndex()), leaving the existing selection untouched and
   * reporting false otherwise -- navigateToHandle()'s fast path when
   * there's no filter to drop first, so no query (and no risk of an
   * in-between frame) is involved at all. */
  private async reselectIfStillVisible(handle: string): Promise<boolean> {
    const index = await this.findGlobalIndex(handle);
    if (index === null) return false;
    this.selectAt(index, handle);
    return true;
  }

  /** Clears the active filter while keeping the current selection pointed
   * at the same record, if it still exists in the unfiltered results --
   * used by FilterBar.tsx whenever a search collapses back to "no filter"
   * (the clear button, Enter on an emptied/too-short box, or the
   * plain-text/GOQL toggle), where landing back on an empty search box
   * isn't a reason to also jump the detail pane to a different row.
   * Delegates to navigateToHandle() for the actual re-selection -- it
   * already does exactly this (drop whereExpr, then resolve the handle's
   * authoritative position server-side) -- and falls back to the ordinary
   * runQuery()-driven default selection when nothing was selected, or the
   * selected record no longer resolves (e.g. deleted while the box was
   * being cleared).
   *
   * Prefers preFilterHandle over the current selectedHandle whenever the
   * current selection is still just the filtered set's own auto-picked
   * default (selectionIsDefault) rather than something the user actually
   * clicked while filtered -- otherwise clearing a filter the user never
   * clicked into (typical for a quick look, or a GOQL query that doesn't
   * happen to include the pre-filter record) would "restore" that
   * unrelated default row instead of back where the user started. An
   * explicit click while filtered always wins, though: that's a real
   * choice, not something to override. */
  async clearFilter(): Promise<void> {
    if (this.whereExpr === null && this.wantedWhereExpr === null) return; // nothing active or on its way to clear
    const handle = this.selectionIsDefault ? (this.preFilterHandle ?? this.selectedHandle) : this.selectedHandle;
    this.preFilterHandle = null;
    // dropPickerFilter: false -- clearing the typed search box must leave
    // an active "Filters" picker selection exactly as it was; see
    // navigateToHandle's own doc comment.
    if (handle === null) {
      await this.runQuery(null, false);
    } else {
      await this.navigateToHandle(handle, { dropPickerFilter: false });
    }
  }

  /** FilterBar.tsx's single entry point for submitting the typed search box
   * -- an empty/cleared box goes through clearFilter() (see its own doc
   * comment on why that's not just "run with whereExpr null"), anything
   * else through runQueryPreservingSelection() so that a search which still
   * covers the record currently selected doesn't yank the view away to
   * result 0 just because it's a "new" query. */
  applyWhereExpr(whereExpr: string | null): Promise<void> {
    return whereExpr === null ? this.clearFilter() : this.runQueryPreservingSelection(whereExpr);
  }

  /** The "Filters" picker's counterpart to clearFilter() -- same
   * position-preserving reselect, but drops only `pickerExpr`, leaving
   * `whereExpr` (FilterBar's own box) untouched. See
   * ViewSnapshot.pickerExpr's doc comment on why the two stay independent. */
  async clearPickerFilter(): Promise<void> {
    if (this.pickerExpr === null && this.wantedPickerExpr === null) return; // nothing active or on its way to clear
    const handle = this.selectionIsDefault ? (this.preFilterHandle ?? this.selectedHandle) : this.selectedHandle;
    this.preFilterHandle = null;
    if (handle === null) {
      await this.setPickerFilter(null);
    } else {
      await this.navigateToHandle(handle, { dropWhereExpr: false });
    }
  }

  /** The exact 0-based row index `handle` occupies under the view's
   * current sort, straight from the server -- a single count-only query
   * for "rows that sort before this one" (X-Total-Count *is* that count).
   * Deliberately not computed by ranking within the local cache: that only
   * knows about whatever the background fill has reached so far (see
   * runQuery), which for a target near the end of a still-filling dataset
   * would rank it far too early.
   *
   * `whereExpr`/`pickerExpr` default to the currently active ones -- the
   * right thing for every post-hoc caller (reselectIfStillVisible(),
   * applyLiveChange()), which look a handle up under whatever's filtering
   * the view *right now*. navigateToHandle()/runQueryPreservingSelection()
   * instead pass the *target* values explicitly, to resolve a handle's
   * position under a filter/sort that hasn't been applied yet -- see their
   * own doc comments on why that has to happen before, not after, the
   * query that applies it. */
  private async findGlobalIndex(
    handle: string,
    whereExpr: string | null = this.whereExpr,
    pickerExpr: string | null = this.pickerExpr,
  ): Promise<number | null> {
    const token = await getToken();
    await this.enforceSortLimit(token, whereExpr, pickerExpr);
    const item = await fetchByHandle(this.view, token, handle);
    if (!item) return null;
    // fetchByHandle() above ignores whatever's currently filtering the view
    // (it's a plain "does this record exist at all" lookup) -- confirm it
    // still matches baseFilter/pickerExpr/whereExpr before trusting
    // globalRankOfItem()'s "rows before this one" count below, which only
    // means what it says for a row actually inside the filtered set. A
    // filtered-out record can still return some count against the active
    // filter (it just happens to sort somewhere among the rows that do
    // match), which would otherwise silently reselect whatever row lands at
    // that position instead of recognizing the record dropped out of view.
    const activeFilter = this.combinedFilter(whereExpr, pickerExpr);
    if (sortsByTopicActivity(this.view, this.orderBy)) {
      const items = await fetchTopicsByActivity(token, activeFilter, this.orderBy[0].direction);
      const index = items.findIndex((i) => i.handle === handle);
      return index === -1 ? null : index;
    }
    if (activeFilter) {
      const { totalCount } = await fetchPage(
        this.view, token, null, true, `(${activeFilter}) and (handle == "${handle}")`, this.orderBy, 1,
      );
      if (!totalCount) return null;
    }
    return this.globalRankOfItem(item, token, whereExpr, pickerExpr);
  }

  /** Whether the current sort reads a value through a link or another
   * record (`birth.date.sortval`, `count(events, ...)`), so an edit to a
   * linked record can change a row's position. */
  private sortReadsLinks(): boolean {
    const namespace = goqlNamespaceForEndpoint(this.view.endpoint);
    if (!namespace) return false;
    return this.orderBy.some((o) => {
      const { links, untracked } = expressionDependencies(namespace, o.column);
      return links.length > 0 || untracked;
    });
  }

  /** The column the current sort is by, when it only sorts small lists
   * (columnSort.ts's `limited`). */
  private limitedSortColumn(): ColumnConfig | undefined {
    if (this.sortColumnKey === null) return undefined;
    const column = this.view.columns.find((c) => c.key === this.sortColumnKey);
    return column && columnSort(this.view, column)?.limited ? column : undefined;
  }

  /** If the current sort is by a column that only sorts small lists (a
   * date, a custom column) and the list under `whereExpr`/`pickerExpr` has
   * more than SORT_ROW_LIMIT rows, falls back to the default order, with a notice --
   * before any query sorts that many rows by it. One cheap count query,
   * only while such a sort is active. True when the order changed. */
  private async enforceSortLimit(token: string, whereExpr: string | null, pickerExpr: string | null): Promise<boolean> {
    const limited = this.limitedSortColumn();
    if (!limited) return false;
    const { totalCount } = await fetchPage(
      this.view, token, null, true, this.combinedFilter(whereExpr, pickerExpr), defaultOrderBy(this.view), 1, [],
    );
    if ((totalCount ?? 0) <= SORT_ROW_LIMIT) return false;
    this.resetOrder();
    notifications.show({
      color: "blue",
      title: `${t("Back to the usual order")}`,
      message: t("This list has too many rows to sort by {column}. Search or filter it to fewer first.").replace(
        "{column}", limited.label,
      ),
    });
    this.emit();
    return true;
  }

  /** The 0-based rank `item` occupies among every row on the server under
   * the view's current sort (X-Total-Count of a "rows that sort before
   * this one" count-only query *is* that rank) -- the authoritative
   * position applyLiveChange() places a live-synced row at locally.
   * Deliberately never computed by comparing column values in SQLite
   * itself: this app's local cache and the server (Postgres) use
   * different collations, which can disagree on ties *and* on relative
   * order once non-ASCII text is involved (found live: "Gainesville, TX"
   * sorting differently from "Gainesville, GA" once Greek-lettered titles
   * were interleaved) -- only the server's own comparison is trustworthy
   * for real placement, not just an index lookup. Takes an already-fetched
   * item (rather than a handle) so applyLiveChange() -- which has already
   * called fetchByHandle() to get the row's fresh post-edit data -- isn't
   * forced into a second, redundant fetch just to re-derive it. */
  private async globalRankOfItem(
    item: Record<string, unknown> & { handle: string },
    token: string,
    whereExpr: string | null = this.whereExpr,
    pickerExpr: string | null = this.pickerExpr,
  ): Promise<number> {
    // The full sort key "before" is decided on: every configured order_by
    // column (a clicked column, its thenBy and the default order -- several,
    // not just one) plus the server's own trailing tiebreak -- the same
    // effective_order_by that always appends `OrderBy("handle", "asc")",
    // *always* ascending regardless of any other key's own direction.
    const keys: OrderBy[] = [...this.orderBy, { column: "handle", direction: "asc" }];
    // where_expr is parsed as a Python expression (see
    // gramps-object-query-language's query_lang.py) -- JSON's string
    // escaping is a safe subset of Python's, so JSON.stringify doubles as
    // a correct, injection-safe Python string literal here.
    const locate = (column: string) => locateSortKey(this.view, column);
    const columnFor = (column: string) => locate(column)?.cached;
    const literalFor = (column: string, value: unknown) => {
      const sqlType = columnFor(column)?.sqlType;
      if (sqlType === "INTEGER" || typeof value === "number") return String(value);
      if (typeof value === "boolean") return value ? "True" : "False";
      return JSON.stringify(String(value ?? ""));
    };
    // A value read from inside a record (a person with no birth, an event
    // with no place, a list's custom column) can be missing, which GOQL
    // sorts as the smallest value -- "before" and "tied" have to say so.
    // Flat columns are never missing.
    const nullable = (column: string) => {
      const cached = columnFor(column);
      return cached !== undefined && typeof cached.select === "object";
    };
    const tie = (column: string) => {
      const value = valueFor(column);
      return nullable(column) && (value === null || value === undefined)
        ? `${column} is None`
        : `${column} == ${literalFor(column, value)}`;
    };
    // Null: nothing sorts strictly before a missing value (ascending), so
    // that clause is left out.
    const before = (key: OrderBy): string | null => {
      const value = valueFor(key.column);
      const cmp = key.direction === "desc" ? ">" : "<";
      if (!nullable(key.column)) return `${key.column} ${cmp} ${literalFor(key.column, value)}`;
      if (value === null || value === undefined) return key.direction === "desc" ? `${key.column} is not None` : null;
      const strictly = `${key.column} ${cmp} ${literalFor(key.column, value)}`;
      return key.direction === "desc" ? strictly : `(${key.column} is None or ${strictly})`;
    };
    const valueFor = (column: string) => {
      if (column === "handle") return item.handle;
      const found = locate(column);
      if (found) return walkPath(item[found.cached.key], found.rest);
      // A path no column caches on its own (People's name-format keys,
      // e.g. "primary_name.nick"): walk it inside the column that selects
      // its first segment whole -- `primary_name`'s JSON here.
      const [first, ...rest] = column.split(".");
      return rest.reduce<unknown>((value, segment) => (value as Record<string, unknown> | null | undefined)?.[segment], item[first]);
    };
    // Standard multi-key "before" decomposition: item is before a row if,
    // for some key index i, they're tied on every earlier key and item is
    // strictly before on key i. Bug this replaced: comparing only the
    // first column (with the tiebreak wrongly reusing its direction, see
    // git history) silently mis-ranked ties -- e.g. two people sharing a
    // surname -- landing selectAt() on a different row than the one
    // actually selected. item's own row (equal on every key, itself
    // included) never matches any clause, so this correctly excludes it.
    // handle (the last key) is never missing, so at least one clause stays.
    const clauses = keys.flatMap((key, i) => {
      const strictly = before(key);
      return strictly === null ? [] : [[...keys.slice(0, i).map((k) => tie(k.column)), strictly].join(" and ")];
    });
    const beforeExpr = clauses.map((c) => `(${c})`).join(" or ");
    // ANDed with the *actual* currently active filter (baseFilter,
    // pickerExpr, and whereExpr, whichever of those are set right now --
    // see combinedFilter()) -- without it, ranking runs against every row
    // of the underlying table instead of just the subset actually being
    // shown. Bug this fixed: combinedFilter(beforeExpr) alone (passing
    // beforeExpr as if it were the *whereExpr* argument) only ever
    // combined baseFilter with it, silently dropping whatever the real
    // whereExpr/pickerExpr were -- harmless while navigateToHandle always
    // dropped both before ranking, but wrong the moment one of
    // clearFilter()/clearPickerFilter() started asking it to keep the
    // *other* one active (found live: clearing the "Filters" picker while
    // a FilterBar search was still active landed selectedIndex on some
    // unrelated row far outside the still-filtered result set).
    const activeFilter = this.combinedFilter(whereExpr, pickerExpr);
    const rankExpr = activeFilter ? `(${activeFilter}) and (${beforeExpr})` : beforeExpr;
    const { totalCount } = await fetchPage(this.view, token, null, true, rankExpr, this.orderBy, 1);
    return totalCount ?? 0;
  }

  private getHandleAt(index: number): string | null {
    if (!this.db) return null;
    const res = this.db.exec(
      `SELECT handle FROM ${this.view.key} ORDER BY rowid LIMIT 1 OFFSET ?;`,
      [index]
    );
    return (res[0]?.values[0]?.[0] as string | undefined) ?? null;
  }

  /** The Gramps ID of a cached row, by handle. Handles are what selection
   * is tracked by, but Gramps' report options identify records by Gramps
   * ID, so ReportDialog.tsx goes through here to pre-fill a report's
   * subject from whatever the user has selected. Null when this view has
   * no gramps_id column, hasn't loaded, or doesn't have that row cached --
   * all of which the caller treats the same way: no pre-fill. */
  grampsIdForHandle(handle: string): string | null {
    if (!this.db) return null;
    if (!this.view.columns.some((column) => column.key === "gramps_id")) return null;
    const res = this.db.exec(
      `SELECT gramps_id FROM ${this.view.key} WHERE handle = ?;`,
      [handle]
    );
    return (res[0]?.values[0]?.[0] as string | undefined) ?? null;
  }

  /** Windowed read against the local cache, mirroring the original
   * renderVisible()'s single LIMIT/OFFSET query per scroll frame -- one
   * query for the whole visible range rather than one per row. Returns raw
   * column values in view.columns order, then the row's handle; callers
   * apply each column's toDisplay themselves.
   *
   * Reads back by `rowid` (SQLite's own implicit, insertion-order column)
   * rather than re-sorting by the order column, on purpose -- a fresh
   * `ORDER BY <textColumn>` here would re-derive an ordering using
   * SQLite's own (binary) collation, which doesn't necessarily agree with
   * the server's (Postgres, locale-aware) collation for the same column.
   * Two systems independently sorting the same text can disagree on ties
   * *and* on relative order once non-ASCII values are mixed in with ASCII
   * ones (found live: a `where` filter landing on the correct server-
   * computed row *index*, per findGlobalIndex(), but the row actually
   * rendered at that local offset was a different, similarly-named record
   * -- e.g. selecting "Gainesville, TX" highlighted "Gainesville, GA"
   * instead, because the two collations had drifted apart by that point
   * in the alphabet once titles with Greek characters were interleaved).
   * `rowid` sidesteps the whole problem: insertPage() below already writes
   * rows in exactly the order the server's own keyset-paginated query
   * returned them (that's what pagination *is*), asc or desc alike, so
   * reading them back by rowid reproduces the server's order exactly, with
   * no local re-sort -- and no collation to keep in sync -- at all.
   *
   * A live-synced INSERT or UPDATE doesn't just patch a row's data in
   * place, then: applyLiveChange() also asks the server for that row's
   * authoritative rank (globalRankOfItem() -- same server-collation
   * reasoning as above, since comparing the new value locally would
   * reintroduce exactly the drift this rowid scheme exists to avoid) and
   * moves it (repositionRow()) to that exact local slot, so a
   * sort-affecting edit is reflected correctly immediately, not just
   * "eventually, on the next full reload". selectedIndex is kept in sync
   * with whatever moves by reconcileSelection(), for the same reason. */
  getRows(startIndex: number, count: number): unknown[][] {
    if (!this.db) return [];
    // `handle` rides along after the columns (so view.columns indexes are
    // unchanged) for toDisplay's row accessor -- see DataTable.tsx.
    const res = this.db.exec(
      `SELECT ${this.view.columns.map((c) => c.key).join(", ")}, handle FROM ${this.view.key} ` +
      `ORDER BY rowid LIMIT ? OFFSET ?;`,
      [count, startIndex]
    );
    return res[0]?.values ?? [];
  }

  /** Whole-table read of just the named columns, for a consumer that needs
   * every cached row at once rather than a scroll window -- the Map and
   * Timeline (see store/visualData.ts), which plot the entire tree and so
   * have no viewport to page against.
   *
   * Deliberately *not* a general "run any SQL here" escape hatch: the
   * column names are spliced into the statement, so they're checked against
   * this view's own ColumnConfig keys first (`handle` too, which every
   * cache table has as its primary key but which isn't a ColumnConfig).
   * Unknown names throw rather than being dropped -- a caller asking for a
   * column this view doesn't cache has a bug, and silently returning short
   * rows would surface as undefined values far from the cause.
   *
   * Row *order* is the same server-derived rowid order as getRows(), which
   * neither caller depends on (both sort by their own axis -- coordinate,
   * date), but keeps the two reads consistent. Returns only what's cached:
   * against a partially filled view this is the loaded prefix, not the
   * whole tree -- callers watch loadedCount to know. */
  readColumns(columnKeys: string[], { unfiltered = false }: { unfiltered?: boolean } = {}): unknown[][] {
    const db = this.readDb(unfiltered);
    if (!db) return [];
    this.assertCachedColumns(columnKeys);
    const res = db.exec(
      `SELECT ${columnKeys.join(", ")} FROM ${this.view.key} ORDER BY rowid;`
    );
    return res[0]?.values ?? [];
  }

  /** One row's worth of the named columns, by handle, or null if this view
   * has no such row cached (not loaded yet, or only a prefix of the tree
   * filled so far -- callers can't tell those apart and mostly shouldn't
   * care; both mean "can't answer from here").
   *
   * The single-row counterpart to readColumns, for a caller that wants one
   * known record rather than the whole table -- visualScope.ts, resolving a
   * routed subject to its events. Scanning readColumns' whole-table result
   * for one handle would work and be O(rows); `handle` is the table's
   * PRIMARY KEY (see sql.ts's createTableSql), so this is an index lookup
   * instead. Same column-name guard, for the same reason: the names are
   * spliced into the statement. */
  readRowByHandle(handle: string, columnKeys: string[], { unfiltered = false }: { unfiltered?: boolean } = {}): unknown[] | null {
    const db = this.readDb(unfiltered);
    if (!db) return null;
    this.assertCachedColumns(columnKeys);
    const res = db.exec(
      `SELECT ${columnKeys.join(", ")} FROM ${this.view.key} WHERE handle = ?;`,
      [handle]
    );
    return res[0]?.values[0] ?? null;
  }

  /** One record's columns, in the cache's stored form: from the cache (the
   * whole tree's copy, whatever the list is filtered to), else from the
   * server, since a list still filling, or loading on demand, may not have
   * it. Null only when the record doesn't exist. */
  async readOrFetchRow(handle: string, columnKeys: string[]): Promise<unknown[] | null> {
    await this.ensureLoaded();
    const row = this.readRowByHandle(handle, columnKeys, { unfiltered: true });
    if (row) return row;
    const item = await fetchByHandle(this.view, await getToken(), handle);
    if (!item) return null;
    return columnKeys.map((key) => {
      const column = this.view.columns.find((c) => c.key === key);
      return column?.toSql ? column.toSql(item[key], item) : item[key] ?? null;
    });
  }

  /** Cached rows for `handles`, keyed by handle, each as `{ column key:
   * value, handle }` -- the same shape a /query/ result item has, so
   * labels built for query results (RefPickerField.tsx's
   * pickerResultLabel()) work on it unchanged. One query for the whole
   * batch. A handle with no cached row is just absent from the map. */
  readItemsByHandles(handles: string[]): Map<string, Record<string, unknown> & { handle: string }> {
    const items = new Map<string, Record<string, unknown> & { handle: string }>();
    if (!this.db || handles.length === 0) return items;
    const keys = this.view.columns.map((c) => c.key);
    const res = this.db.exec(
      `SELECT ${keys.join(", ")}, handle FROM ${this.view.key} WHERE handle IN (${handles.map(() => "?").join(", ")});`,
      handles
    );
    for (const row of res[0]?.values ?? []) {
      const handle = row[keys.length] as string;
      items.set(handle, { ...Object.fromEntries(keys.map((key, i) => [key, row[i]])), handle });
    }
    return items;
  }

  /** Rows cached and in total for the whole tree, filtered list or not --
   * what an `unfiltered` reader should report (the Map's "N of M places"),
   * not the filtered list's own loadedCount/totalCount. */
  unfilteredCounts(): { loaded: number; total: number } {
    if (!this.unfilteredDb) return { loaded: this.loadedCount, total: this.totalCount };
    const loaded = Number(this.unfilteredDb.exec(`SELECT COUNT(*) FROM ${this.view.key};`)[0]?.values[0]?.[0] ?? 0);
    return { loaded, total: Math.max(loaded, this.unfilteredTotal) };
  }

  /** How many of this list's records the whole tree has, filtered list or
   * not -- the status bar's "showing x / TOTAL". Null only while a list
   * filtered from its first load is still waiting on fetchTreeTotal(). */
  wholeTreeTotal(): number | null {
    if (this.whereExpr === null && this.pickerExpr === null) return this.totalCount;
    if (this.unfilteredDb) return this.unfilteredCounts().total;
    if (this.fetchedTreeTotal === null) void this.fetchTreeTotal();
    return this.fetchedTreeTotal;
  }

  /** The X-Total-Count of the view with only its baseFilter (no search,
   * no picker filter) -- a limit-1, no-columns query, so the server only
   * counts. */
  private async fetchTreeTotal(): Promise<void> {
    if (this.treeTotalRequested) return;
    this.treeTotalRequested = true;
    try {
      const { totalCount } = await fetchPage(
        this.view, await getToken(), null, true, this.combinedFilter(null, null), defaultOrderBy(this.view), 1, [],
      );
      // Cleared (or a whole-tree copy kept) while this was in flight:
      // wholeTreeTotal() no longer reads it.
      if (totalCount !== null) {
        this.fetchedTreeTotal = totalCount;
        this.emit();
      }
    } catch {
      // Leave the total off; the status bar shows just "showing x".
    }
  }

  /** Whether an `unfiltered` read sees the whole tree's rows (possibly only
   * a prefix of them so far -- see unfilteredCounts): always while the list
   * is unfiltered, and while filtered only if a whole-tree copy was kept
   * when the filter started (not when the list was filtered from the very
   * first load). */
  hasWholeTreeRows(): boolean {
    return (this.whereExpr === null && this.pickerExpr === null) || this.unfilteredDb !== null;
  }

  /** The db a reader asked for: the list's own rows, or with `unfiltered`
   * the whole tree's even while the list is filtered (unfilteredDb). */
  private readDb(unfiltered: boolean): Database | null {
    return unfiltered ? this.unfilteredDb ?? this.db : this.db;
  }

  /** Shared guard for the whole-row readers above: the column names are
   * spliced into SQL, so they're checked against this view's own
   * ColumnConfig keys (plus `handle`, the primary key, which isn't one).
   * Unknown names throw rather than being dropped -- a caller asking for a
   * column this view doesn't cache has a bug, and silently returning short
   * rows would surface as undefined values far from the cause. */
  private assertCachedColumns(columnKeys: string[]): void {
    const known = new Set(["handle", ...this.view.columns.map((c) => c.key)]);
    const unknown = columnKeys.filter((key) => !known.has(key));
    if (unknown.length > 0) {
      throw new Error(`[${this.view.key}] not cached columns: ${unknown.join(", ")}`);
    }
  }

  /** Loads this view's cache if it hasn't been loaded yet this session
   * (OPFS, falling back to a fresh fetch); a no-op if already loaded --
   * the caller just reads the current snapshot/rows. A call while a load
   * is already under way waits for that one instead of starting another:
   * a second runQuery() would supersede the first, and a caller that runs
   * again on every emit (an effect keyed on `revision`, like
   * RelationshipChart's usePeople) then restarted the load forever, each
   * abandoned first page held in memory until sql.js ran out. */
  ensureLoaded(): Promise<void> {
    if (this.db) return Promise.resolve();
    if (!this.loading) {
      this.loading = this.load().finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  /** The ensureLoaded() in flight, if any. */
  private loading: Promise<void> | null = null;

  private async load(): Promise<void> {
    if (this.db) return;
    // This tree's custom columns (columnSettings.ts) are part of the cache's
    // shape, so they're added before the cache is checked or built.
    applyColumnSettings(this.view);
    // A settings-driven default order (People's name format) has to be
    // known before the cache is checked or built: the cache is stamped
    // with the order its rows are in (cacheMeta.ts's schemaSignature).
    // A failed settings load leaves the defaults, as everywhere else.
    if (this.view.defaultOrderBy) {
      await loadDisplaySettings().catch(() => {});
      if (this.db) return;
      this.onDefaultOrderChange();
    }

    const cached = await loadFromOpfs(this.view.opfsFilename);
    if (cached) {
      try {
        const SQL = await this.getSql();
        const db = new SQL.Database(cached);
        // A cache from before a *table* change would otherwise throw deep
        // inside getRows(), uncaught -- treat any mismatch as "not cached"
        // and fall through to a fresh fetch.
        db.exec(`SELECT ${this.view.columns.map((c) => c.key).join(", ")} FROM ${this.view.key} LIMIT 1;`);
        // Opening cleanly only proves the shape is right, not that the rows
        // still are: the server may have moved on (or be a different server
        // entirely) since this file was written. See cacheMeta.ts.
        const staleness = await isCacheStale(db, this.view);
        if (staleness.stale) {
          db.close();
          throw new Error("stale cache");
        }
        // Nothing touched this view's own table, but the tree-wide cursor
        // moved on regardless -- re-stamp so the next reload's fast path
        // (a plain cursor comparison) settles it without walking the same
        // already-cleared transaction range again. Not on the critical
        // path: the cache is already known good, so this can happen after
        // the view is visible.
        const advanceTo = staleness.advanceCursorTo;
        const advanceCursor = () => {
          if (advanceTo === undefined || this.db !== db) return;
          updateCachedCursor(db, advanceTo);
          saveToOpfs(this.view.opfsFilename, db.export()).catch((err) => {
            console.error(`[${this.view.label}] cursor-advance persist failed`, err);
          });
        };
        // Records this view copies data from changed since (an Event's
        // place renamed): refresh the rows pointing at them first, and only
        // then advance the cursor -- or a reload before they land would
        // trust the old copies for good. A refresh that turned into a
        // requery persists itself.
        const dependents = staleness.dependents;
        if (!dependents) advanceCursor();
        this.db = db;
        this.totalCount = this.loadedCount = Number(db.exec(`SELECT COUNT(*) FROM ${this.view.key};`)[0].values[0][0]);
        this.reachedEnd = true; // only whole lists are saved
        this.whereExpr = this.wantedWhereExpr = null;
        this.pickerExpr = this.wantedPickerExpr = null;
        this.resetOrder();
        this.status = "ready";
        this.applyDefaultSelection();
        this.emit();
        this.preferHomePersonDefault();
        if (dependents) {
          void (async () => {
            let requeried = false;
            for (const [table, handles] of Object.entries(dependents)) {
              requeried = (await this.refreshDependents(table, handles, advanceTo)) === "requery" || requeried;
            }
            if (!requeried) advanceCursor();
          })().catch((err) => console.error(`[${this.view.label}] refreshing copied rows failed`, err));
        }
        return;
      } catch {
        await clearOpfs(this.view.opfsFilename);
      }
    }
    // Establishing the view for the first time this session, under its
    // default order/no filter -- never a reason to invalidate a selection,
    // unlike runQuery()'s other callers (see suppressSelectionClear's other
    // use in navigateToHandle()). Matters when this view hasn't been
    // activated yet and useHistorySync's applyHash() is jumping straight to
    // a row in it (e.g. a person link's Event line): its navigateToHandle()
    // call and App.tsx's ensureLoaded() effect both fire off the activeKey
    // change, and without this guard, whichever finishes first (usually
    // navigateToHandle, a couple of lightweight queries vs. a first-page
    // fetch) gets its selection wiped by the other moments later.
    this.suppressSelectionClear = true;
    try {
      await this.runQuery(null, true);
    } finally {
      this.suppressSelectionClear = false;
    }
    this.preferHomePersonDefault();
  }

  /** On the People view's first load this session, moves the default
   * selection from row 0 to the home person (homePersonPreference.ts), if
   * one is set and the user hasn't already picked something -- including a
   * handle arriving via the URL, which navigateToHandle() applies
   * concurrently and which always wins. Stays flagged as a *default*
   * selection, so it's kept out of the URL just like row 0 would be (see
   * applyDefaultSelection()). Fire-and-forget: the table is already
   * showing by now, and row 0 is a fine fallback if this fails. */
  private preferHomePersonDefault(): void {
    if (this.view.key !== "person") return;
    const home = getHomePersonHandle();
    if (!home || !this.selectionIsDefault || this.selectedHandle === home) return;
    this.findGlobalIndex(home).then((index) => {
      // Re-checked after the round trip: a click, a URL jump, or a filter
      // in the meantime all mean the user has moved on.
      if (index === null || !this.selectionIsDefault || this.whereExpr !== null || this.pickerExpr !== null) return;
      this.selectedIndex = index;
      this.selectedHandle = home;
      this.selectedHandles = [home];
      this.selectedIndices = [index];
      this.rangeAnchorIndex = index;
      this.emit();
    }).catch((err) => {
      console.error(`[${this.view.label}] home person default selection failed`, err);
    });
  }

  /** The where_expr actually sent to the server: `whereExpr` (the
   * user-editable part FilterBar drives, always null for a view with
   * `baseFilter` set -- see ViewConfig.searchable), the "Filters" picker's
   * `pickerExpr`, and the view's own fixed `baseFilter` (if any), all
   * AND-ed together. Kept separate from `this.whereExpr`/`this.pickerExpr`
   * (which stay exactly what the user typed/picked, or null) so the
   * snapshot FilterBar/FilterPickerDialog read never shows the hidden
   * fixed filter -- or each other's contribution -- as if it were its own
   * input. */
  /** `pickerExpr` defaults to the already-committed `this.pickerExpr` --
   * right for every caller outside runQuery() itself (e.g.
   * globalRankOfItem(), which always runs after any in-flight runQuery()
   * has already swapped in). runQuery() passes its own pending
   * `newPickerExpr` explicitly instead, the same way it already passes its
   * own pending `whereExpr` as this method's first argument rather than
   * reading `this.whereExpr` -- neither field is actually committed
   * (`this.whereExpr`/`this.pickerExpr`) until swapIn(). */
  private combinedFilter(whereExpr: string | null, pickerExpr: string | null = this.pickerExpr): string | null {
    const parts = [this.view.baseFilter ?? null, pickerExpr, whereExpr].filter(
      (part): part is string => !!part,
    );
    return parts.length === 0 ? null : parts.map((part) => `(${part})`).join(" and ");
  }

  /** Fetches a fresh (optionally where_expr-filtered) copy of this view's
   * object list from scratch. Page one sets the total count and makes the
   * cache queryable; everything past page one fills in detached, in the
   * background. Only an unfiltered result persists to OPFS -- a filtered
   * result isn't "the dataset", so it shouldn't overwrite that cache.
   *
   * `preserveDisplayUntilCaughtUp`, set only by requeryDebounced(): a
   * live-sync full requery of an already-scrolled view (more than one page
   * loaded) would otherwise swap in a brand-new, page-one-only db the
   * moment page one lands -- loadedCount visibly drops back to one page's
   * worth (DataTable renders every row past it as a loading placeholder)
   * until the background fill claws its way back up, seconds later. Bug:
   * looked like the whole table "clearing" every time anything on the
   * live-synced table changed anywhere in the tree. With this set, the old
   * db/loadedCount keep serving reads until the new fetch has loaded at
   * least as many rows as were already showing (or finishes entirely),
   * then swaps in atomically -- same eventual data, no visible dip. */
  async runQuery(
    whereExprArg: string | null | undefined,
    persist: boolean,
    options?: {
      preserveDisplayUntilCaughtUp?: boolean;
      pickerExpr?: string | null;
      // An (index, handle) already known -- via a server round trip run
      // *before* this call -- to be where `handle` lands under this exact
      // query. Applied inside swapIn(), atomically with the new rows
      // becoming the visible ones, instead of the ordinary
      // applyDefaultSelection() -- see navigateToHandle()'s and
      // runQueryPreservingSelection()'s own doc comments on why
      // resolving and applying this only *after* runQuery() returned used
      // to leave a real gap (suppressSelectionClear keeping the *old*
      // selectedIndex/selectedHandle intact through the new rows' own
      // swap-in emit) where DataTable's purely-index-based highlight could
      // point at a completely unrelated row until the async resolution
      // caught up a moment later.
      pendingSelection?: { index: number; handle: string };
    }
  ): Promise<void> {
    // `whereExprArg` undefined (requeries, re-sorts, picker changes) and
    // `pickerExpr` absent entirely (the overwhelming majority of calls --
    // FilterBar submitting a search, setSort(), startRequery()) mean
    // "leave it as it is"; present (even as `null`, from
    // setPickerFilter()/clearFilter()/navigateToHandle()) means "this is
    // the new value" -- a plain `options?.pickerExpr ?? ...` would wrongly
    // fall back for an explicit `null` too. "As it is" is the value it's
    // on its way to, not the committed one: see wantedWhereExpr. Resolved
    // before the first await, so a change started after this call can't
    // be undone by it.
    const whereExpr = whereExprArg === undefined ? this.wantedWhereExpr : whereExprArg;
    const newPickerExpr = options && "pickerExpr" in options ? options.pickerExpr ?? null : this.wantedPickerExpr;
    this.wantedWhereExpr = whereExpr;
    this.wantedPickerExpr = newPickerExpr;
    // A sort the list has outgrown (see enforceSortLimit()) goes back to
    // the default order first. A selection position worked out for the
    // old order no longer applies, so it's dropped for the default one.
    if (this.limitedSortColumn()) {
      if (await this.enforceSortLimit(await getToken(), whereExpr, newPickerExpr) && options?.pendingSelection) {
        const { pendingSelection: _dropped, ...rest } = options;
        options = rest;
        this.selectedIndex = null;
        this.selectedHandle = null;
        this.selectedHandles = [];
        this.selectedIndices = [];
      }
    }
    const preserve = options?.preserveDisplayUntilCaughtUp ?? false;
    const previousLoadedCount = this.loadedCount;
    const myGeneration = ++this.queryGeneration;
    if (!preserve) this.wantedRows = 0;
    // Captured once per call, not read fresh off `this.orderBy` later --
    // a setSort() during this query's background fill bumps
    // queryGeneration and starts its own runQuery, so this one's own
    // fetchPage calls should keep using the orderBy it started with
    // rather than picking up the newer one mid-flight.
    const orderBy = this.orderBy;
    // Kicked off (not awaited) before the first page is even requested, so
    // it costs no latency and, more importantly, describes the server as it
    // was *before* this fetch -- see writeCacheMeta()'s doc comment on why
    // capturing it after the fill would mark a cache as current with
    // changes it doesn't actually contain. Failure resolves to null rather
    // than rejecting: this is only needed on the persist path below.
    const serverStateAtStart = persist ? fetchServerState().catch(() => null) : null;
    this.status = "loading";
    this.error = null;
    // A new where_expr or sort invalidates the old index/handle pairing
    // (see ViewSnapshot.selectedIndex's doc comment) -- same "reset rather
    // than carry stale state forward" treatment runQuery already gives
    // loadedCount/totalCount. Skipped when navigateToHandle() is only using
    // this call to drop whereExpr on its way to re-selecting -- see its own
    // doc comment on suppressSelectionClear.
    if (!this.suppressSelectionClear) {
      // Only on the transition from fully unfiltered (neither whereExpr
      // nor pickerExpr active) into *some* filter being active, not on
      // every refinement of an already-active one, and not when only the
      // other side changes while this side stays put -- clearFilter()/
      // clearPickerFilter() should each undo the whole filtering
      // excursion back to where it started, not just the last query typed
      // or picked during it.
      const wasUnfiltered = this.whereExpr === null && this.pickerExpr === null;
      const willBeFiltered = whereExpr !== null || newPickerExpr !== null;
      if (wasUnfiltered && willBeFiltered) {
        this.preFilterHandle = this.selectedHandle;
      }
      this.selectedIndex = null;
      this.selectedHandle = null;
      this.selectedHandles = [];
      this.selectedIndices = [];
      this.rangeAnchorIndex = null;
      this.selectionIsDefault = false;
    }
    this.emit();

    let token: string;
    try {
      token = await getToken();
    } catch (err: any) {
      if (myGeneration !== this.queryGeneration) return;
      this.status = "error";
      this.error = err.message ?? String(err);
      this.emit();
      this.settleSupersededFill();
      throw err;
    }

    const SQL = await this.getSql();
    const newDb = new SQL.Database();
    newDb.run(createTableSql(this.view));
    const stmt = newDb.prepare(insertSql(this.view));

    let after: string | null = null;
    let first: Awaited<ReturnType<typeof fetchPage>>;
    try {
      const filter = this.combinedFilter(whereExpr, newPickerExpr);
      if (sortsByTopicActivity(this.view, orderBy)) {
        // The whole list as one page (see topicOrder.ts).
        const items = await fetchTopicsByActivity(token, filter, orderBy[0].direction);
        first = { page: { items, next_after: null }, totalCount: items.length };
      } else {
        first = await fetchPage(this.view, token, after, true, filter, orderBy);
      }
    } catch (err: any) {
      stmt.free();
      newDb.close();
      if (myGeneration !== this.queryGeneration) return;
      // A custom column the server rejects shouldn't take the whole list
      // down: set it aside and try again without it.
      if (await this.setAsideBrokenColumns(token)) {
        if (myGeneration !== this.queryGeneration) return;
        return this.runQuery(whereExpr, persist, options);
      }
      this.status = "error";
      this.error = err.message ?? String(err);
      this.emit();
      this.settleSupersededFill();
      throw err;
    }
    if (myGeneration !== this.queryGeneration) {
      stmt.free();
      newDb.close(); // superseded before ever becoming this.db -- nothing else will free it
      return; // superseded by a newer query while this was in flight
    }

    const newTotalCount = first.totalCount ?? 0;
    const newIsUnfiltered = whereExpr === null && newPickerExpr === null;
    this.insertPage(newDb, stmt, first.page.items);
    let loadedSoFar = first.page.items.length;
    after = first.page.next_after;
    let swapped = false;

    // Swaps the new db/counts in as the visible ones -- immediately after
    // page one for every ordinary call (preserve is false), or, when
    // preserving, only once loadedSoFar has caught back up to what was
    // already showing (see this method's own doc comment).
    const swapIn = () => {
      swapped = true;
      // sql.js Database instances hold native memory in the shared wasm
      // heap that only .close() releases -- JS GC never reclaims it. Left
      // unclosed, each requery (search/sort change, live-sync
      // requeryDebounced) leaks the outgoing db's entire cache forever,
      // eventually exhausting the wasm heap and surfacing as an unrelated
      // "memory access out of bounds" from some later, innocent exec().
      const previousDb = this.db;
      const wasUnfiltered = this.whereExpr === null && this.pickerExpr === null;
      this.db = newDb;
      if (newIsUnfiltered) {
        this.unfilteredDb?.close();
        this.unfilteredDb = null;
        this.fetchedTreeTotal = null;
        this.treeTotalRequested = false;
        previousDb?.close();
      } else if (wasUnfiltered && previousDb && !this.unfilteredDb) {
        // Filtering starts: keep the whole-tree copy (see unfilteredDb).
        // If its background fill was still walking, that fill stops here
        // and the copy stays the prefix it had reached.
        this.unfilteredDb = previousDb;
        this.unfilteredTotal = this.totalCount;
      } else {
        previousDb?.close();
      }
      this.totalCount = newTotalCount;
      this.whereExpr = whereExpr;
      this.pickerExpr = newPickerExpr;
      this.loadedCount = loadedSoFar;
      this.reachedEnd = after === null;
      this.rowsOrder = orderBy;
      this.heldServerState = null;
      this.status = "ready";
      if (options?.pendingSelection) {
        // Already known correct for these exact new rows (see this
        // option's own doc comment) -- apply it directly rather than
        // through applyDefaultSelection(), which only ever picks row 0.
        const { index, handle } = options.pendingSelection;
        this.selectedIndex = index;
        this.selectedHandle = handle;
        this.selectedHandles = [handle];
        this.selectedIndices = [index];
        this.rangeAnchorIndex = index;
        this.selectionIsDefault = false;
      } else {
        // Page one is what makes a default selection possible at all (it's
        // the first moment there's a row 0 to name) -- a no-op when
        // something is already selected, which covers both
        // suppressSelectionClear callers without a pendingSelection: a
        // requeryDebounced() live-sync reload preserving one across the
        // reload.
        this.applyDefaultSelection();
      }
    };

    // Before the emit below: a listener asking for more rows (ensureRows())
    // must find this fill, not start another.
    this.backgroundFillActive = true;
    if (!preserve || loadedSoFar >= previousLoadedCount || after === null) {
      swapIn();
      this.emit();
    }
    if (!newIsUnfiltered) this.mirrorToUnfiltered(first.page.items);

    // Throttles the emit() below to at most once every 150ms while pages
    // keep landing back-to-back (a local, already-cached fetchPage() can
    // resolve near-instantly, one page after another) -- every subscriber
    // (DataTable, FilterBar, a listening Gramplet's panel, ...) re-renders
    // on each one, and a large result set's worth of those in a tight loop
    // was visible live as a paint stall/flicker on anything static-looking
    // nearby (a Gramplet's own output, in particular, since nothing about
    // it was actually changing during this span -- see PyodidePocPanel.tsx's
    // selection/filter-subscription effect's own doc comment on why a
    // Gramplet itself only reacts once per real filter change; this was a
    // separate, unrelated render storm from the same background fill any
    // filter change kicks off). The very last page's emit is never
    // throttled -- final loadedCount/totalCount still land immediately.
    let lastFillEmitAt = 0;
    (async () => {
      while (after !== null) {
        // On demand, and there's enough for now: stop here, unsaved, until
        // resumeFill(). Counted from the rows themselves, which live sync
        // may have added to or removed from while this was walking.
        if (swapped && !this.wantsRowsPast(loadedSoFar)) {
          stmt.free();
          this.loadedCount = this.countRows(newDb);
          this.heldServerState = serverStateAtStart as typeof this.heldServerState;
          this.emit();
          this.settleBackgroundFill();
          return;
        }
        const { page } = await fetchPage(this.view, await getToken(), after, false, this.combinedFilter(whereExpr, newPickerExpr), orderBy);
        if (myGeneration !== this.queryGeneration) {
          stmt.free();
          // If swapIn() already ran, newDb is the live this.db and the
          // query that superseded this one will close it (as the
          // "previous" db) when its own swapIn() runs. Otherwise nothing
          // else references newDb -- close it here or it leaks.
          if (!swapped) newDb.close();
          // Leaves backgroundFillActive as-is: the query that superseded
          // this one already owns it (set true at the top of its own
          // runQuery() before this one could ever observe it going false).
          return;
        }
        this.insertPage(newDb, stmt, page.items);
        if (!newIsUnfiltered) this.mirrorToUnfiltered(page.items);
        loadedSoFar += page.items.length;
        after = page.next_after;
        if (swapped) {
          this.loadedCount = loadedSoFar;
          this.reachedEnd = after === null;
        } else if (loadedSoFar >= previousLoadedCount || after === null) {
          swapIn();
        } else {
          continue; // still catching up -- nothing new to show yet
        }
        const now = Date.now();
        if (after === null || now - lastFillEmitAt >= 150) {
          lastFillEmitAt = now;
          this.emit();
        }
      }
      stmt.free();

      if (persist && myGeneration === this.queryGeneration) {
        const server = await serverStateAtStart;
        // Nothing to stamp it with means nothing could ever validate it --
        // ensureLoaded() would discard it unread on the next load, so don't
        // spend the export/write at all.
        if (server) {
          writeCacheMeta(newDb, this.view, server, this.loadedCount);
          await saveToOpfs(this.view.opfsFilename, newDb.export());
        }
      }
      if (myGeneration === this.queryGeneration) this.settleBackgroundFill();
    })().catch((err) => {
      // Background-fill failure only gets logged -- by this point the
      // caller (runQuery's own awaiters) has already moved on.
      console.error(`[${this.view.label}] background fill error`, err);
      if (myGeneration === this.queryGeneration) this.settleBackgroundFill();
    });
  }

  /** Runs `runQuery`, keeping the current selection on the same record if
   * it still matches the resulting filter/sort, falling back to the new
   * result set's own default (row 0) only when it doesn't (filtered out,
   * or deleted) -- the general form of the "stay on this record" treatment
   * clearFilter()/navigateToHandle() already give a filter *clear*, applied
   * to every other way the row set changes under the user: a new search
   * term, a "Filters" picker change, a sort-column click. Without this,
   * each of those unconditionally landed on whatever row 0 became in the
   * new results (runQuery()'s own unconditional selection wipe, further up
   * -- right for "this is a new dataset with nothing selected yet" in the
   * general case, wrong when the caller already knows which record it
   * wants to keep looking at).
   *
   * Resolves the record's position under the *target* filter/sort before
   * calling runQuery(), the same "before, not after" ordering
   * navigateToHandle() uses and for the same reason (see its own doc
   * comment): resolving afterward left a gap, between runQuery()'s own
   * page-one swap and this method's own follow-up reselect, where
   * DataTable's index-based highlight showed whatever row the *old*
   * selectedIndex now landed on among the *new* rows -- some unrelated
   * record, not the one actually selected. */
  private async runQueryPreservingSelection(
    whereExprArg: string | null | undefined,
    { persist = false, ...options }: { pickerExpr?: string | null; persist?: boolean } = {},
  ): Promise<void> {
    // undefined / an absent pickerExpr: keep that side as it is, or as
    // it's on its way to (see wantedWhereExpr).
    const setsPicker = "pickerExpr" in options;
    if (whereExprArg !== undefined) this.wantedWhereExpr = whereExprArg;
    if (setsPicker) this.wantedPickerExpr = options.pickerExpr ?? null;
    const whereExpr = this.wantedWhereExpr;
    const pickerExpr = this.wantedPickerExpr;
    const handle = this.selectedHandle;
    if (handle === null) {
      await this.runQuery(whereExprArg, persist, options);
      return;
    }
    const index = await this.findGlobalIndex(handle, whereExpr, pickerExpr);
    // Superseded by a newer change to the side this one sets: let that
    // one's query stand.
    if ((whereExprArg !== undefined && this.wantedWhereExpr !== whereExprArg) ||
        (setsPicker && this.wantedPickerExpr !== (options.pickerExpr ?? null))) {
      return;
    }
    if (index !== null && (this.wantedWhereExpr !== whereExpr || this.wantedPickerExpr !== pickerExpr)) {
      // The other side changed during the round trip, so `index` was
      // worked out for rows this query won't show: default selection.
      await this.runQuery(whereExprArg, persist, options);
      return;
    }
    if (index === null) {
      // No longer matches -- the ordinary wipe-and-default-select every
      // other new dataset gets is exactly right here too.
      await this.runQuery(whereExprArg, persist, options);
      return;
    }
    this.suppressSelectionClear = true;
    try {
      await this.runQuery(whereExprArg, persist, { ...options, pendingSelection: { index, handle } });
    } finally {
      this.suppressSelectionClear = false;
    }
  }

  /** Applies (or refines) the "Filters" picker's own contribution --
   * AND-ed with `whereExpr`/`baseFilter` inside combinedFilter(), and
   * fully independent of both (see ViewSnapshot.pickerExpr's doc
   * comment): re-issues the *current* `whereExpr` unchanged, alongside
   * the new `pickerExpr`, through the same runQuery() machinery every
   * other filter change already goes through. Use clearPickerFilter()
   * instead of `setPickerFilter(null)` directly to also get its
   * position-preserving reselect (the same "stay on this record" treatment
   * clearFilter() gives the typed search box). */
  setPickerFilter(expr: string | null): Promise<void> {
    return this.runQueryPreservingSelection(undefined, { pickerExpr: expr });
  }

  /** Clears backgroundFillActive and, if a requeryDebounced() trigger
   * arrived while this fill was walking, runs the queued follow-up now --
   * see requeryDebounced()'s doc comment. */
  private settleBackgroundFill(): void {
    this.backgroundFillActive = false;
    if (this.hasPendingRequery) {
      this.hasPendingRequery = false;
      const cursor = this.pendingRequeryCursor;
      this.pendingRequeryCursor = undefined;
      this.startRequery(cursor);
    }
    const waiters = this.fillSettledWaiters;
    this.fillSettledWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** A fill that a newer query stopped leaves backgroundFillActive to that
   * query. When that one fails before it has a fill of its own, nothing else
   * would clear it, and every later requeryDebounced() would wait for good. */
  private settleSupersededFill(): void {
    if (this.backgroundFillActive) this.settleBackgroundFill();
  }

  /** whenFullyLoaded()'s callers, waiting on the fill in flight. */
  private fillSettledWaiters: (() => void)[] = [];

  /** Resolves once every row of this view's current result is in the
   * local cache: ensureLoaded(), then the background fill that loads
   * everything past the first page, if one is still walking. ensureLoaded()
   * alone only promises that first page -- enough for a list, which shows
   * the rest as it arrives, but not for a caller that looks up particular
   * records (a story's events, say) and would otherwise find a large
   * tree's later rows missing in a fresh session. A fill that fails still
   * settles, so this never hangs; the caller just reads what loaded.
   * The "current result" is filtered when the user has filtered this
   * view's list. */
  async whenFullyLoaded(): Promise<void> {
    await this.ensureLoaded();
    this.ensureRows(Infinity);
    while (this.backgroundFillActive) {
      await new Promise<void>((resolve) => this.fillSettledWaiters.push(resolve));
    }
  }

  /** Sorts by `column` (a plain-column ColumnConfig.select value -- see
   * ViewConfig.orderBy's doc comment on why json_path columns can never
   * reach here), toggling asc/desc on a repeat click of the same column
   * -- including the view's own default column, which starts out already
   * "asc" (see ViewSnapshot.orderBy's doc comment on why the header shows
   * that from the first render rather than hiding it: the arrow stays
   * accurate through the whole asc -> desc -> asc round trip, so landing
   * back on the default's column+direction reads as "still ascending",
   * not as a mystery revert). Re-runs the current where_expr from scratch
   * against the new order (keyset pagination is order-dependent, so this
   * can't just re-sort already-loaded rows -- same "reset and refill"
   * path a filter change already takes, not a new one, and for the same
   * reason: DataTable's virtualizer keys off loadedCount/totalCount
   * either way, so this transition is exactly as jitter-free as applying
   * a filter already is). `wanted` sets the direction outright, for the
   * cards' "Sort by", where the column and its direction are two controls. */
  setSort(column: string, wanted?: OrderBy["direction"]): Promise<void> {
    const current = this.orderBy[0];
    const direction: OrderBy["direction"] =
      wanted ?? (current?.column === column && current.direction === "asc" ? "desc" : "asc");
    // Every key of the column's sort -- its own (People's Name: the name
    // format's parts), its thenBy, then the default order as tiebreak --
    // at the clicked direction, so reversing "Surname" also reverses the
    // given-name tiebreak rather than leaving ties in a fixed order while
    // everything else flips.
    const target = sortColumnFor(this.view, column);
    const sort = target && columnSort(this.view, target);
    this.orderBy = sort ? orderByFor(sort, direction) : [{ column, direction }];
    this.sortColumnKey = target?.key ?? null;
    return this.runQueryPreservingSelection(undefined);
  }

  /** Live-sync reaction for a view with a fixed `baseFilter` (see
   * useLiveSync.ts): a full requery rather than applyLiveChange()'s
   * incremental patch, since a thin notification can't tell whether the
   * changed row still matches `baseFilter` (same reasoning as the ordinary
   * whereExpr!==null guard, just permanent instead of only while the user
   * has typed a filter). Debounced (short, fixed delay) so a burst of
   * notifications for the same underlying table within one poll tick --
   * several Media rows changing together -- collapses into a single
   * requery instead of one per row.
   *
   * Suppresses runQuery()'s usual selection clear and reconciles it against
   * the freshly reloaded cache instead (same "handle survives, index gets
   * re-derived" treatment applyLiveChange() gives a selected row) -- a
   * baseFilter view is exactly the case where an unrelated live change is
   * expected to arrive *while* a row is open (Messages: someone else
   * adding a note shouldn't silently close the one you're reading).
   *
   * `cursor`, when given, is stamped via persistLiveState() the same way a
   * granular applyLiveChange() patch already is (discussion #4, F2's known
   * gap): without this, a baseFilter view's live-synced cache was never
   * written back to OPFS at all, so every cold reload paid a full refetch
   * regardless of how current the tab actually was. Only useLiveSync.ts's
   * own live-sync-triggered calls have one to give -- every other caller
   * here (after this tab's own delete/compose/drop-media/etc. write) has
   * no live-sync cursor to stamp and just omits it, which simply skips the
   * persist (no regression: none of those call sites persisted before
   * this either). If this call is dropped by the
   * `if (this.requeryTimer) return` guard below (a burst of triggers
   * within the debounce window), so is its `cursor` -- safe to lose: it
   * just means whatever cursor the run that *does* fire was called with
   * gets used, which is never wrong, only possibly a little behind
   * (self-corrects the next isCacheStale() walk, same tolerance the rest
   * of this cache design already leans on). */
  requeryDebounced(cursor?: number): void {
    if (this.requeryTimer) return; // already scheduled
    this.requeryTimer = setTimeout(() => {
      this.requeryTimer = null;
      // A previous requery's background fill is still walking pages --
      // starting a new runQuery() here would bump queryGeneration and abort
      // it at its next page boundary (see queryGeneration's doc comment).
      // Under a sustained burst of writes (more than REQUERY_THRESHOLD
      // changes to one table every poll tick -- e.g. a sync script) that
      // abort-and-restart would repeat forever: the fill would never reach
      // the last page, loadedCount would never catch totalCount, and the
      // persist branch (only reached on a clean finish) would never run
      // (discussion #4, F3's sustained-write follow-up). Queue this trigger
      // instead -- settleBackgroundFill() runs it once the current fill
      // finishes -- so the walk is only ever a full cycle behind the latest
      // write, never restarted mid-flight. Several triggers that arrive
      // before the fill finishes coalesce into this one follow-up cursor.
      if (this.backgroundFillActive) {
        this.hasPendingRequery = true;
        this.pendingRequeryCursor = cursor;
        return;
      }
      this.startRequery(cursor);
    }, 300);
  }

  private startRequery(cursor?: number): void {
    this.suppressSelectionClear = true;
    this.runQuery(undefined, false, { preserveDisplayUntilCaughtUp: true })
      .then(() => {
        this.reconcileSelection();
        if (cursor !== undefined) this.persistLiveState(cursor);
      })
      .catch((err) => {
        console.error(`[${this.view.label}] live-sync requery failed`, err);
      })
      .finally(() => {
        this.suppressSelectionClear = false;
        this.emit();
      });
  }

  /** The Columns dialog saved: re-applies this tree's column settings
   * (columnSettings.ts) to the view, and when that changed what's cached
   * -- a custom column added, removed or given a new expression --
   * refetches the list, keeping the selection. Until the new rows arrive
   * the current ones stay, with the new columns blank. Order, visibility
   * and titles alone change nothing here (DataTable redraws). */
  async applyColumnChange(): Promise<void> {
    const changed = applyColumnSettings(this.view);
    // Sorted by a custom column that's gone, or now sorts by other keys
    // (its expression changed): back to the default order.
    const sortedBy = this.sortColumnKey === null ? undefined : this.view.columns.find((c) => c.key === this.sortColumnKey);
    const sort = sortedBy && columnSort(this.view, sortedBy);
    const sortGone =
      this.sortColumnKey !== null && (!sort || sort.keys.join("\n") !== this.orderBy.map((o) => o.column).join("\n"));
    if (sortGone) this.resetOrder();
    if (!changed) {
      if (sortGone && this.db) await this.runQueryPreservingSelection(undefined);
      return;
    }
    // An in-flight fill would insert rows of the old shape: stop it.
    this.queryGeneration += 1;
    await clearOpfs(this.view.opfsFilename);
    if (!this.db) return;
    for (const db of [this.db, this.unfilteredDb]) if (db) this.addMissingColumns(db);
    this.emit();
    // Saved for the next load only as that load would build it: the whole
    // list, in the default order (the cache is stamped with that order).
    const persist = this.wantedWhereExpr === null && this.wantedPickerExpr === null && this.isDefaultOrder();
    await this.runQueryPreservingSelection(undefined, { persist });
  }

  /** ALTER TABLE ADD COLUMN for every view column `db` lacks -- so reads
   * and live patches keep working on the rows already shown while a
   * column change refetches. Columns no longer in the view just stay. */
  private addMissingColumns(db: Database): void {
    const res = db.exec(`PRAGMA table_info(${this.view.key});`);
    const existing = new Set((res[0]?.values ?? []).map((row) => row[1] as string));
    for (const column of this.view.columns) {
      if (!existing.has(column.key)) db.run(`ALTER TABLE ${this.view.key} ADD COLUMN ${column.key} ${column.sqlType};`);
    }
  }

  /** After a failed query: tries each custom column's expression on its
   * own and sets aside those the server rejects (columnSettings.ts's
   * markBroken), so the rest of the list still loads -- an expression saved
   * on one tree can fail on another, or on a different server. True when
   * any was set aside (the caller retries). */
  private async setAsideBrokenColumns(token: string): Promise<boolean> {
    const custom = appliedCustomColumns(this.view);
    let any = false;
    // Each custom column's own expression, then any "then by" expression
    // cached on its own (columnSettings.ts's thenByCacheKey()), which sets
    // aside the column it belongs to -- or, for a built-in column, just
    // the "then by" this browser gave it.
    const thenBy = this.view.columns.filter((c) => c.hidden && /^goql_.*_t$/.test(c.key));
    const owner = (column: ColumnConfig) =>
      column.hidden ? this.view.columns.find((c) => !c.hidden && thenByCacheKey(c.key) === column.key) : column;
    for (const column of [...custom, ...thenBy]) {
      if (typeof column.select !== "object" || !("goql" in column.select)) continue;
      const own = owner(column);
      if (!own) continue;
      const message = await testGoqlSelect(this.view, token, column.select.goql).catch(() => null);
      if (message) {
        markBroken(this.view.key, own.key, message);
        notifications.show({
          color: "orange",
          title: own.literalLabel
            ? `${t("Column left out")}: ${own.label}`
            : `${t("Then sort by left out")}: ${t(own.label)}`,
          message: `${message} ${t("Fix it with the list's Columns button.")}`,
        });
        any = true;
      }
    }
    if (any) applyColumnSettings(this.view);
    return any;
  }

  /** Copies a filtered query's rows into unfilteredDb (see there), fresh
   * from the server, replacing the older copy of each. */
  private mirrorToUnfiltered(items: Parameters<typeof toRowValues>[1][]): void {
    const db = this.unfilteredDb;
    if (!db || items.length === 0) return;
    const stmt = db.prepare(upsertSql(this.view));
    try {
      this.insertPage(db, stmt, items);
    } finally {
      stmt.free();
    }
  }

  private insertPage(db: Database, stmt: ReturnType<Database["prepare"]>, items: Parameters<typeof toRowValues>[1][]) {
    db.run("BEGIN TRANSACTION;");
    for (const item of items) {
      stmt.run(toRowValues(this.view, item));
    }
    db.run("COMMIT;");
  }

  /** applyLiveChange()'s counterpart while the list holds a typed search's
   * results (useLiveSync.ts routes here then). The whole-tree copy kept
   * aside while filtered (unfilteredDb) is patched -- it's what the Map,
   * charts and placeIndex.ts's automatic titles read, so skipping it left
   * an edited place's old name showing there until the search was cleared.
   * The visible results are only refreshed in place: a row already shown
   * gets its new values, but nothing is added or re-sorted, since whether
   * an edited record still matches the search is the search's business
   * (re-running it, or clearing it, settles that). */
  async applyLiveChangesFiltered(notifications: TreeChangeNotification[]): Promise<void> {
    if (!this.db || notifications.length === 0) return;
    this.removeDeleted(notifications.filter((n) => n.op === "DELETE").map((n) => n.handle));
    const changed = notifications.filter((n) => n.op !== "DELETE").map((n) => n.handle);
    const token = await getToken();
    for (let i = 0; i < changed.length; i += DEPENDENT_FETCH_BATCH) {
      const batch = changed.slice(i, i + DEPENDENT_FETCH_BATCH);
      const expr = batch.map((h) => `handle == ${JSON.stringify(h)}`).join(" or ");
      const { page } = await fetchPage(this.view, token, null, false, expr, undefined, batch.length);
      this.mirrorToUnfiltered(page.items);
      this.updateCachedRows(page.items, { unfiltered: false });
    }
    if (this.selectedHandle !== null && changed.includes(this.selectedHandle)) this.selectedRevision += 1;
    this.emit();
  }

  /** Re-fetches the cached rows that copy data out of records of `table`
   * (ViewConfig.dependsOn) after those records changed -- e.g. Events'
   * place title after a Place edit, which only records a Place change, so
   * nothing else would ever refresh the Event rows. Rows are found locally
   * through the dependency's `via` column and updated where they are, in
   * the list and the whole-tree copy kept aside while it's searched. Not
   * re-sorted: a list sorted by a copied column (Events by Place) keeps a
   * renamed place's rows where they were until its next requery. With no
   * `via` column, or more matching rows than are worth patching, the list
   * is requeried instead -- reported as "requery", since that finishes (and
   * persists itself) later, so the caller mustn't persist the old rows as
   * current in the meantime. */
  async refreshDependents(table: string, handles: string[], cursor?: number): Promise<"patched" | "requery" | "none"> {
    const deps = this.view.dependsOn?.filter((d) => d.table === table) ?? [];
    if (deps.length === 0 || !this.db || handles.length === 0) return "none";
    if (deps.some((d) => !d.via)) {
      this.requeryDebounced(cursor);
      return "requery";
    }
    const rows = [...new Set(deps.flatMap((d) => this.dependentRowHandles(d.via!, handles)))];
    if (rows.length === 0) return "none";
    // Sorted by a value read through a link (Birth's date, a custom
    // column's): the patched rows may belong somewhere else now, so the
    // list is refetched in order instead. Such a sort only runs on lists of
    // at most SORT_ROW_LIMIT rows, so that's a few pages.
    if (this.sortReadsLinks()) {
      this.requeryDebounced(cursor);
      return "requery";
    }
    if (rows.length > MAX_DEPENDENT_REFRESH) {
      this.requeryDebounced(cursor);
      return "requery";
    }
    const token = await getToken();
    for (let i = 0; i < rows.length; i += DEPENDENT_FETCH_BATCH) {
      const batch = rows.slice(i, i + DEPENDENT_FETCH_BATCH);
      const expr = batch.map((h) => `handle == ${JSON.stringify(h)}`).join(" or ");
      const { page } = await fetchPage(this.view, token, null, false, expr, undefined, batch.length);
      this.updateCachedRows(page.items);
    }
    if (this.selectedHandle !== null && rows.includes(this.selectedHandle)) this.selectedRevision += 1;
    this.emit();
    return "patched";
  }

  /** Handles of cached rows (list and whole-tree copy) whose `via` column
   * names any of `handles` -- a single handle, or a comma-separated list
   * (views.ts's toHandles/toRefHandles), matched the same way. */
  private dependentRowHandles(via: string, handles: string[]): string[] {
    if (!this.view.columns.some((c) => c.key === via)) throw new Error(`${this.view.key}: no cached column ${via}`);
    const found = new Set<string>();
    for (const db of [this.db, this.unfilteredDb]) {
      if (!db) continue;
      for (let i = 0; i < handles.length; i += 200) {
        const chunk = handles.slice(i, i + 200);
        const where = chunk.map(() => `(',' || IFNULL(${via}, '') || ',') LIKE ?`).join(" OR ");
        const res = db.exec(`SELECT handle FROM ${this.view.key} WHERE ${where};`, chunk.map((h) => `%,${h},%`));
        for (const [handle] of res[0]?.values ?? []) found.add(handle as string);
      }
    }
    return [...found];
  }

  /** Writes fresh values into rows already cached -- never adds one. Both
   * the list and the whole-tree copy unless `unfiltered: false`. */
  private updateCachedRows(items: Parameters<typeof toRowValues>[1][], { unfiltered = true } = {}): void {
    for (const db of unfiltered ? [this.db, this.unfilteredDb] : [this.db]) {
      if (!db || items.length === 0) continue;
      const stmt = db.prepare(updateSql(this.view));
      try {
        for (const item of items) stmt.run(toUpdateRowValues(this.view, item));
      } finally {
        stmt.free();
      }
    }
  }

  /** Patches this view's already-loaded, unfiltered cache in place for one
   * live-sync notification. Call only after useLiveSync.ts's own
   * table/whereExpr guard has passed -- this method only guards on cache
   * readiness. A DELETE removes the row locally; INSERT/UPDATE both refetch
   * the row fresh from the server (the notification itself carries no
   * data), place it (INSERT a genuinely new row, or UPDATE an existing one
   * in place -- see updateSql()'s doc comment on why UPDATE, not upsert),
   * then reposition it to its authoritative server rank (globalRankOfItem()
   * / repositionRow()) so local sort order is correct immediately, not
   * just once the row happens to get reloaded.
   *
   * A rank that falls outside the currently-loaded prefix (only possible
   * while runQuery()'s background fill is still in flight -- it always
   * finishes loading every row shortly after the view opens) means this
   * row doesn't belong in the local cache at all right now: it's evicted
   * (existing row) or simply not inserted (new row) rather than rendered
   * at a wrong position, and background fill picks it up correctly, in
   * its right place, once it reaches that far. */
  async applyLiveChange(notification: TreeChangeNotification): Promise<void> {
    if (!this.db) return;

    const existed = (this.db.exec(`SELECT 1 FROM ${this.view.key} WHERE handle = ?;`, [notification.handle])[0]?.values.length ?? 0) > 0;

    if (notification.op === "DELETE") {
      if (!existed) {
        if (this.holdsPart()) this.forgetFarRows([notification.handle]);
        return;
      }
      this.db.run(`DELETE FROM ${this.view.key} WHERE handle = ?;`, [notification.handle]);
      this.loadedCount -= 1;
      this.totalCount -= 1;
    } else {
      const token = await getToken();
      const item = await fetchByHandle(this.view, token, notification.handle);
      if (!item) return; // deleted again before the refetch landed
      const rank = await this.globalRankOfItem(item, token);
      // Selected, but further down than what's loaded: reconcileSelection()
      // below keeps it, at this position.
      if (this.holdsPart() && rank >= this.loadedCount) {
        this.selectedIndices = this.selectedIndices.map((old, i) => (this.selectedHandles[i] === notification.handle ? rank : old));
      }

      if (existed) {
        if (rank < this.loadedCount) {
          const stmt = this.db.prepare(updateSql(this.view));
          stmt.run(toUpdateRowValues(this.view, item));
          stmt.free();
          this.repositionRow(notification.handle, rank);
        } else {
          // The edit moved this row's true rank past what's currently
          // loaded -- evict it. totalCount is unaffected (an edit, not
          // an add/remove).
          this.db.run(`DELETE FROM ${this.view.key} WHERE handle = ?;`, [notification.handle]);
          this.loadedCount -= 1;
        }
      } else if (rank <= this.loadedCount) {
        const stmt = this.db.prepare(insertSql(this.view));
        stmt.run(toRowValues(this.view, item));
        stmt.free();
        this.repositionRow(notification.handle, rank);
        this.loadedCount += 1;
        this.countAdded();
      } else {
        // Belongs further down than what's loaded so far -- same
        // reasoning as the eviction branch above, minus the eviction (it
        // was never inserted locally to begin with). totalCount still
        // grows: the row is real, just not locally cached yet.
        this.countAdded();
      }
    }

    if (notification.handle === this.selectedHandle) {
      this.selectedRevision += 1;
    }
    this.reconcileSelection();
    this.emit();
  }

  /** A live change named a record that isn't cached. With the whole list
   * loaded that makes it a new one; with part of it, it may as well be one
   * further down that was edited. */
  private countAdded(): void {
    if (this.holdsPart()) {
      this.totalCount = Math.max(this.totalCount, this.loadedCount);
      this.refreshTotalSoon();
    } else {
      this.totalCount += 1;
    }
  }

  /** Deleted records that may be further down than what's loaded: recounts
   * the list, and drops the selection from any of them (which
   * reconcileSelection() can't tell from one that just isn't loaded). */
  private forgetFarRows(handles: string[]): void {
    this.refreshTotalSoon();
    const gone = new Set(handles);
    if (!this.selectedHandles.some((h) => gone.has(h))) return;
    const kept = this.selectedHandles.map((h, i) => ({ h, i: this.selectedIndices[i] })).filter(({ h }) => !gone.has(h));
    this.selectedHandles = kept.map(({ h }) => h);
    this.selectedIndices = kept.map(({ i }) => i);
    this.reconcileSelection();
    this.emit();
  }

  /** Drops rows this tab itself just deleted on the server (the bulk
   * Delete) from the local cache right away -- applyLiveChange()'s DELETE
   * branch for a whole batch, without waiting for live sync or a requery.
   * Then reconciles the selection, so it falls back to the first row that
   * still exists. Without this, the selection fell back to row 0 of the
   * not-yet-refreshed cache -- often one of the rows just deleted -- and
   * the detail pane fetched it and showed a 404 until the requery landed,
   * which after a large delete meant the whole refill (see runQuery()'s
   * preserveDisplayUntilCaughtUp). Callers still requeryDebounced() after,
   * to pick up whatever else the delete changed. */
  removeDeleted(handles: string[]): void {
    if (!this.db || handles.length === 0) return;
    if (this.unfilteredDb) {
      const db = this.unfilteredDb;
      const del = db.prepare(`DELETE FROM ${this.view.key} WHERE handle = ?;`);
      for (const handle of handles) del.run([handle]);
      del.free();
    }
    let removed = 0;
    this.db.run("BEGIN TRANSACTION;");
    const stmt = this.db.prepare(`DELETE FROM ${this.view.key} WHERE handle = ?;`);
    for (const handle of handles) {
      stmt.run([handle]);
      removed += this.db.getRowsModified();
    }
    stmt.free();
    this.db.run("COMMIT;");
    if (this.holdsPart() && removed < handles.length) this.forgetFarRows(handles);
    if (removed === 0) return;
    this.loadedCount -= removed;
    this.totalCount -= removed;
    this.reconcileSelection();
    this.emit();
  }

  private persistLiveTimer: ReturnType<typeof setTimeout> | null = null;

  /** Debounced OPFS write-back after applyLiveChange() has patched this
   * view's cache -- without this, a tab that's been open and perfectly
   * live-synced all session still has its OPFS file stamped with whatever
   * cursor its last cold load captured, so isCacheStale() sees the tree
   * cursor has moved on every later reload and pays a refetch regardless of
   * how current the cache actually is (see cacheMeta.ts's tableTouchedSince
   * doc comment). `cursor` is the live-sync poll's own position
   * (historyPoll.ts's afterId) -- not fetchServerState()'s, which is
   * memoized once per page load and would go stale the moment any real time
   * passes in a long-running tab. Skipped for a filtered view -- either
   * `whereExpr` or the "Filters" picker's `pickerExpr` -- same "only the
   * unfiltered dataset persists" rule runQuery()'s persist branch follows,
   * since a filtered result (by either one) isn't "the cache". Debounced
   * (short, fixed delay) so a burst of same-tick patches writes OPFS once,
   * not once per row. */
  persistLiveState(cursor: number): void {
    // Also skipped under a sort the user clicked: the cache is stamped as
    // being in the default order (schemaSignature), so rows in any other
    // order would reload silently mis-sorted.
    // And while only part of the list is here: it would load as the whole.
    if (!this.db || this.whereExpr !== null || this.pickerExpr !== null || !this.isDefaultOrder() || this.holdsPart()) return;
    if (this.persistLiveTimer) clearTimeout(this.persistLiveTimer);
    this.persistLiveTimer = setTimeout(() => {
      this.persistLiveTimer = null;
      if (!this.db || this.whereExpr !== null || this.pickerExpr !== null || this.holdsPart()) return;
      updateCachedCursor(this.db, cursor);
      saveToOpfs(this.view.opfsFilename, this.db.export()).catch((err) => {
        console.error(`[${this.view.label}] live-sync persist failed`, err);
      });
    }, 1000);
  }

  /** Moves `handle`'s row to local index `targetIndex`, preserving every
   * other row's relative order -- the only way to place a row correctly
   * without re-sorting locally by column value (see getRows()'s doc
   * comment on why that's unsafe: SQLite's collation can disagree with
   * the server's). Renumbers rowids via a disjoint negative staging range
   * first, rather than assigning straight to final values one row at a
   * time: rowid acts as a de-facto unique key here, so writing a row's
   * final value while another row still holds it would collide mid-loop. */
  private repositionRow(handle: string, targetIndex: number): void {
    if (!this.db) return;
    const res = this.db.exec(`SELECT handle FROM ${this.view.key} ORDER BY rowid;`);
    const handles = (res[0]?.values ?? []).map((row) => row[0] as string);
    const rest = handles.filter((h) => h !== handle);
    const index = Math.max(0, Math.min(targetIndex, rest.length));
    rest.splice(index, 0, handle);

    this.db.run("BEGIN TRANSACTION;");
    const toStaging = this.db.prepare(`UPDATE ${this.view.key} SET rowid = ? WHERE handle = ?;`);
    rest.forEach((h, i) => toStaging.run([-(i + 1), h]));
    toStaging.free();
    const toFinal = this.db.prepare(`UPDATE ${this.view.key} SET rowid = ? WHERE rowid = ?;`);
    rest.forEach((_, i) => toFinal.run([i, -(i + 1)]));
    toFinal.free();
    this.db.run("COMMIT;");
  }

  /** The local 0-based index `handle` currently occupies, or null if it's
   * not in the cache at all -- the reverse of getHandleAt(), ranked the
   * same way ("how many rows sort before this one" by rowid), so it stays
   * correct not just when `handle`'s own rowid has moved but also when an
   * unrelated row's INSERT/DELETE/reposition has shifted everything after
   * it by one. */
  /** reconcileSelection()'s per-handle index lookup. Two queries per
   * handle (getIndexForHandle()) is fine for a few selected rows but not
   * for thousands, re-run on every live change -- past a handful, one pass
   * reading every handle in display order (`selectedPositions`, built
   * lazily and dropped once the reconcile is done) answers them all. */
  private indexOfSelected(handle: string): number | null {
    if (this.selectedHandles.length <= SELECTION_INDEX_LOOKUP_LIMIT) return this.getIndexForHandle(handle);
    if (!this.selectedPositions) {
      const res = this.db?.exec(`SELECT handle FROM ${this.view.key} ORDER BY rowid;`);
      this.selectedPositions = new Map((res?.[0]?.values ?? []).map((row, i) => [row[0] as string, i]));
    }
    return this.selectedPositions.get(handle) ?? null;
  }

  private selectedPositions: Map<string, number> | null = null;

  private getIndexForHandle(handle: string): number | null {
    if (!this.db) return null;
    const rowidRes = this.db.exec(`SELECT rowid FROM ${this.view.key} WHERE handle = ?;`, [handle]);
    const rowid = rowidRes[0]?.values[0]?.[0];
    if (rowid === undefined) return null;
    const countRes = this.db.exec(`SELECT COUNT(*) FROM ${this.view.key} WHERE rowid < ?;`, [rowid]);
    return Number(countRes[0]?.values[0]?.[0] ?? 0);
  }

  /** Re-derives selectedIndex from selectedHandle against the current
   * cache -- call after every local mutation that could have moved rows
   * around (an edit repositioning itself via repositionRow(), an
   * unrelated row's INSERT/DELETE/reposition shifting everyone after it,
   * ...). DataTable.tsx highlights/scrolls/arrow-navigates by
   * selectedIndex alone, so a stale one left over from before a live-sync
   * patch can silently point at a different row than the one actually
   * selected. Drops the selection to "none" if the handle no longer
   * exists in the cache at all -- e.g. the selected row itself was just
   * live-deleted, or its own edit moved it beyond what's currently loaded
   * (applyLiveChange()'s eviction branch) -- except on a list that loads on
   * demand, where a selected record further down than what's loaded is
   * ordinary (a link to someone late in the alphabet) and stays. */
  private reconcileSelection(): void {
    // Re-derive every selected handle's index (dropping any that no longer
    // exist in the cache at all -- e.g. live-deleted) rather than only the
    // anchor's, since an unrelated row's INSERT/DELETE/reposition can shift
    // every other selected row's position too.
    const partial = this.holdsPart();
    const survivors = this.selectedHandles
      .map((h, n) => {
        const i = this.indexOfSelected(h);
        const old = this.selectedIndices[n];
        return { h, i: i === null && partial && old >= this.loadedCount ? old : i };
      })
      .filter((e): e is { h: string; i: number } => e.i !== null);
    this.selectedPositions = null;
    this.selectedHandles = survivors.map((e) => e.h);
    this.selectedIndices = survivors.map((e) => e.i);
    const anchorVanished = this.selectedHandle !== null && !this.selectedHandles.includes(this.selectedHandle);
    this.selectedHandle = this.selectedHandles[this.selectedHandles.length - 1] ?? null;
    this.selectedIndex = this.selectedIndices[this.selectedIndices.length - 1] ?? null;
    if (anchorVanished) this.selectionIsDefault = false;
    // Losing the selected row to a live delete/eviction leaves the detail
    // panes with nothing to show -- fall back to the view's default rather
    // than blanking them (see applyDefaultSelection).
    this.applyDefaultSelection();
  }
}
