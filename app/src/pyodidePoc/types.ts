// Throwaway proof-of-concept: can a Pyodide (CPython-in-WASM) worker run
// Python snippets against Gramps data with no DOM/network access of its
// own, only whatever the main thread hands it? See the "app store for
// Gramps Connect addons" conversation this came out of. Gramplets
// themselves are real tree data (grampletMedia.ts), created via MenuBar's
// "Add Gramplet…" or PyodidePocPanel's own "Create new Gramplet" -- no
// more hardcoded seed list. Everything under src/pyodidePoc/ is meant to
// be easy to find and delete once the question is answered.
//
// A Gramplet's Python code decides at runtime what data it needs, via
// several async builtins pyodideWorker.ts installs before running it:
//   - `filter(object_type, where=None, what=None, order=None, limit=50)` --
//     calls gramps-web-api's existing fast `/query/` endpoint directly
//     from the worker (its own fetch(), no round trip through the main
//     thread) and returns each result as Gramps's own `DataDict`
//     (`gramps.gen.lib.json_utils`) of just the requested fields --
//     cheap, this is the same structured-query machinery ViewStore/
//     DataTable already use, just installing the minimal gramps wheel on
//     first use (if not already) to make `DataDict` importable -- no real
//     object reconstruction happens here.
//   - `get_object(object_type, handle)` -- a full object fetch,
//     reconstructed into a real `gramps.gen.lib` object (installing the
//     minimal wheel on first use). Deliberately a separate, explicitly
//     named call: expensive (a real network round trip plus object
//     reconstruction), and a Gramplet has to ask for it on purpose rather
//     than get it by default just from iterating people.
//   - `get_raw_object(object_type, handle)` -- also a full object fetch
//     (same network cost as `get_object`), but returned as a `DataDict`
//     instead of an eagerly-reconstructed real object. Since (unlike
//     `filter`'s partial results) this is a genuine whole-object shape,
//     `DataDict`'s own fallback works too: a raw field is `.attr`-
//     accessible for free, but reaching for a real method or computed
//     attribute (e.g. `.get_primary_name()`) lazily builds the real
//     object on that first access and delegates to it.
//   - `people`/`families`/`events`/`places`/`repositories`/`sources`/
//     `citations`/`media`/`notes`/`tags` -- one convenience function per
//     object type, each one `filter(object_type, where, order, limit)`
//     request asking for every field Gramps stores for the type, so each
//     match comes back whole and exactly as stored -- the same data Gramps
//     desktop's `db._iter_raw_<type>_data()` yields -- or, given `what`,
//     just those fields, like `filter()` itself, e.g.:
//       `for person in people("gender == 1"): print(person.primary_name.first_name)`
//   - `db` -- a single instance of pyodideWorker.ts's `Db` class, named
//     and shaped after Gramps desktop's own `DbReadBase`
//     (gramps/gen/db/generic.py): `db.get_person_from_handle(handle)`
//     wraps `get_object("person", handle)`, `db.get_raw_person_data(handle)`
//     wraps `get_raw_object("person", handle)` -- and likewise for all 10
//     object types. Purely a familiar-naming convenience over the same
//     two calls above; no local cache, no relationship traversal (that's
//     not cheap even on Gramps desktop's own `SimpleAccess` -- it's just
//     that desktop's `DbReadBase` is already a fully-loaded local
//     database, so its lookups are free in a way this worker's network
//     fetches never can be).
//
// `DataDict` (and its list counterpart `DataList`) is Gramps's own dict
// subclass (`gramps.gen.lib.json_utils`) that adds `.attr` access --
// recursively, for nested dicts/lists too -- on top of plain `[]`
// access, which still works exactly as it always has.
//
// Two more (synchronous) builtins -- `set_column_titles(*names)`/
// `row(*values)`, named and shaped after Gramps desktop's own GrampyScript
// addon -- let a Gramplet build a table instead of a plain string: call
// `set_column_titles(...)` once (optional -- if skipped, columns are
// auto-named "Column 1", "Column 2", ...) and `row(...)` per row, and the
// result renders as a real GUI
// table (GrampletResultView.tsx) instead of a Code block, if any rows were
// ever appended -- see pyodideWorker.ts's `_build_table()`. A `row()`
// argument can be a primary object itself (whatever `get_object()`/
// `get_raw_object()`/`filter()` handed back) rather than a hand-picked
// field -- e.g. `row(person, event)` -- and renders as clickable link text
// (a default description, ported from Gramps desktop's own
// SimpleAccess.describe()) with a popup to open that record or place it on
// the Map/Timeline/Tree, exactly like the app's own reference panels do.
// See `ObjectCell` below and pyodideWorker.ts's `_describe_object`/`_cell`.
//
// A Gramplet author never has to write `await` before any of the async
// builtins above, despite all being real async functions -- pyodideWorker.ts
// runs every Gramplet's code through autoAwait.ts's AST transform, which
// inserts it automatically wherever it's missing (and leaves it alone wherever it's
// already there, so writing it by hand still works fine too).

/** One tab in the panel -- named "Gramplet" after Gramps desktop's own
 * sidebar-widget addons, since that's the closest existing concept this
 * is prototyping a web/Python equivalent of. */
import type { RelationshipPath } from "../store/relationshipPath";
import type { GrampletGrampsSettings } from "./grampletSettings";

/** Which kind of Gramplet a manifest is (Gramplet.kind below). "view" is a
 * View Gramplet: a tab in the panel under an object-type list, re-run
 * automatically. "window" is what the UI calls plain "Gramplet": run from
 * the Gramplets menu, in its own window (asking for any input with its own
 * st.* widgets, like any other Gramplet). See
 * GRAMPLETS_PLAN.md. "window" is internal only -- never shown to users. */
export type GrampletKind = "view" | "window";

export interface Gramplet {
  id: string;
  /** View Gramplet or (window) Gramplet -- missing means "view", which is
   * every Gramplet saved before this field existed. Read through
   * grampletManifest.ts's grampletKind(), not directly. */
  kind?: GrampletKind;
  /** A short grouping tag ("chart", "utility", ...) -- the Gramplets
   * menu's submenu. Copied from the Store entry's own `category` on
   * install/update; free text, and optional (a hand-written Gramplet
   * without one lands under "Other"). */
  category?: string;
  /** Short name, shown as the Gramplet's own tab label in
   * PyodidePocPanel.tsx (and mirrored into the underlying Media object's
   * `desc`, so it's what identifies it in the Media list too). Enforced
   * unique across the tree by GrampletEditDialog.tsx. Kept short on
   * purpose -- a tab has very little room; what the Gramplet actually
   * *does* belongs in `description` below. */
  label: string;
  /** A sentence saying what this Gramplet shows -- what the "+ Add
   * Gramplet" menu (PyodidePocPanel.tsx) shows under each name, so
   * someone picking one to add has more to go on than a two-word tab
   * label. Optional (undefined for anything saved before this field
   * existed, and for an author who just doesn't write one) -- the menu
   * simply shows the name alone in that case. Never used as the tab
   * label itself. */
  description?: string;
  /** Python source run in the worker via runPythonAsync (so it can
   * `await filter(...)`/`await get_object(...)`) -- see this file's
   * top comment. */
  code: string;
  /** Set when the Gramplet's Media file is a zip (gramplet.json + gramplet.py
   * + other modules): the zip's bytes, put on sys.path by the worker so
   * `code` can import its other modules. Not saved back into a manifest. */
  zip?: Uint8Array;
  /** Who wrote the code, from its Store entry; kept so an installed
   * Gramplet still says who wrote it. */
  author?: string;
  /** For a Store Gramplet carrying code from another repository: which
   * repository and exact commit its files came from. */
  source?: GrampletSource;
  /** A page explaining how to use it (desktop Gramps' help_url), from its
   * Store entry; linked from the Gramplet's help (GrampletInfoDialog). */
  help?: string;
  /** How to use it and how to read what it shows, as Markdown: a Store
   * entry's README.md (build-gramplet-catalog.mjs puts it into the entry's
   * gramplet.json), or typed on the editor's Settings tab. Shown by the
   * (?) button every Gramplet has (GrampletInfoDialog). */
  readme?: string;
  /** `readme` in other languages, by language code ("de", "zh_CN"): a
   * Store entry's README.<lang>.md files. GrampletInfoDialog shows the
   * app's language, falling back to `readme`. */
  readmeTranslations?: Record<string, string>;
  /** The name and description in other languages, from the Store entry it
   * was installed from (grampletText.ts). */
  translations?: GrampletTranslations;
  /** The zip's Media checksum: names its copy in the worker, so changed
   * content gets a new path and is imported fresh. */
  zipChecksum?: string;
  /** Object-type view keys (objectEndpoints.ts's OBJECT_QUERY_ENDPOINTS)
   * this Gramplet declares it can run on -- edited via a checkbox group in
   * GrampletEditDialog. Normalized to "every type" by
   * grampletMedia.ts's fetchGramplets() when missing, so a manifest saved
   * before this field existed (the 3 seed examples) keeps behaving exactly
   * as it already did rather than suddenly becoming unselectable anywhere. */
  views?: string[];
  /** Subset of `views` this Gramplet is currently shown as a tab on --
   * toggled per-list via the (+)/(-) glyphs in PyodidePocPanel.tsx, not
   * the full edit dialog. Same "missing means every type" normalization
   * as `views`. */
  addedViews?: string[];
  /** Whether this Gramplet should automatically re-run when the *selected*
   * record on whichever view it's currently a tab of changes (a different
   * row clicked, or arriving via a link) -- off (undefined/false) by
   * default, since most Gramplets are tree-wide summaries with no reason
   * to care what's selected. Edited via a toggle in GrampletEditDialog,
   * next to `views`. Read by PyodidePocPanel.tsx (only for the active
   * tab -- a backgrounded listening Gramplet just picks up the latest
   * selection next time it's reactivated, same as every other rerun
   * trigger here). See RunGrampletRequest's own selectedType/
   * selectedHandle for what a listening Gramplet's code actually reads. */
  listensToSelection?: boolean;
  /** Whether this Gramplet should automatically re-run when the *filter*
   * currently applied on whichever view it's a tab of changes -- either
   * FilterBar's own typed search box (ViewStore's `whereExpr`) or the
   * "Filters" picker's saved filter/Custom Rule (ViewStore's `pickerExpr`),
   * combined by PyodidePocPanel.tsx's `grampletFilterExpr()` since either
   * one changing is "the filter changed" from a Gramplet's point of view --
   * off (undefined/false) by default, same reasoning as `listensToSelection`
   * just above: most Gramplets don't care what's filtered in the list
   * they happen to be a tab on. Edited via a toggle in GrampletEditDialog,
   * right next to `listensToSelection`. Read by PyodidePocPanel.tsx (only
   * for the active tab, same as `listensToSelection`). See
   * RunGrampletRequest's own `whereExpr` for what a listening Gramplet's
   * code actually reads (via `get_filter()`). */
  listensToFilter?: boolean;
  /** "Allow data changes" (GrampletEditDialog's checkbox, see
   * GRAMPLET_WRITES_PLAN.md): lets this Gramplet's code change and delete
   * records (changesBootstrap.ts). Only ever true on a (window) Gramplet --
   * a View Gramplet never changes data, whatever its manifest says (it's
   * never passed as RunGrampletRequest.allowChanges for one). Missing means
   * off. */
  allowChanges?: boolean;
  /** The catalog entry's own `id` (CatalogEntry.id below) this Gramplet was
   * installed from, if it was installed from the Gramplet Store rather
   * than hand-authored via "Create new Gramplet" -- undefined for the
   * latter. Written once by grampletStore.ts's installFromCatalog() and
   * never touched again by ordinary code-edit saves
   * (saveGrampletManifest() passes whatever `sourceId` the caller's
   * in-memory Gramplet already has straight through), so it stays
   * accurate even after a viewer customizes the installed copy's code.
   * Unlike `handle`, this IS part of the stored manifest -- it travels
   * with the tree/XML export, same as the rest of the Gramplet. */
  sourceId?: string;
  /** The catalog entry's `version` string at the moment this Gramplet was
   * last installed or updated from it -- compared against the *current*
   * catalog entry's own `version` (grampletStore.ts's `hasCatalogUpdate()`)
   * to decide whether to show "Update available". Meaningless without
   * `sourceId`; always set together with it. */
  sourceVersion?: string;
  /** A cheap, non-cryptographic checksum (grampletStore.ts's `hashCode()`)
   * of `code` as it stood immediately after the last install/update from
   * the catalog -- compared against a fresh hash of the *current* `code`
   * (grampletStore.ts's `wasEditedSinceInstall()`) to tell whether a
   * viewer has hand-edited an installed Gramplet since, so Update can warn
   * before silently overwriting their changes rather than assuming an
   * installed copy is always still pristine. Meaningless without
   * `sourceId`. */
  sourceCodeHash?: string;
  /** The underlying "Gramplet"-tagged Media object's handle -- NOT part of
   * the stored JSON manifest itself (undefined for a brand new, not-yet-
   * uploaded Gramplet); attached by grampletMedia.ts's fetchGramplets()/
   * fetchGrampletManifest() after fetching, so a caller (PyodidePocPanel's
   * addedViews toggles) knows which Media object to PUT back to.
   * saveGrampletManifest() strips it back out before writing. */
  handle?: string;
}

/** One entry in the Gramplet Store's catalog (gramplet-store/catalog.json,
 * built by app/scripts/build-gramplet-catalog.mjs from gramplet-store/
 * <id>/manifest.json + gramplet.py -- see that directory's own README for the
 * source format) -- fetched by grampletStore.ts's fetchCatalog() over
 * plain, unauthenticated fetch() (public static content, unlike every
 * other request this app makes). Shaped closely after `Gramplet` above
 * (`installFromCatalog()` builds one directly from an entry: `name` ->
 * `label`, `code`/`description`/`views`/`listensToSelection`/
 * `listensToFilter` carried straight through) but a distinct type -- a
 * catalog entry is never itself a tree object, and carries a few fields
 * (`version`, `author`, `category`, `iconUrl`) a Gramplet manifest has no
 * use for. */
/** A repository and the exact commit some of a Gramplet's files came from. */
export interface GrampletSource {
  from: string;
  commit: string;
}

/** A Store entry's name and description in other languages, by language
 * code ("de", "zh_CN"), plus the English ones as "en" (grampletText.ts). */
export type GrampletTranslations = Record<string, { name?: string; description?: string }>;

export interface CatalogEntry {
  /** Stable across versions -- becomes an installed Gramplet's own
   * `sourceId`. Must match the catalog's own gramplet-store/source/<id>/ folder
   * name (enforced at build time by build-gramplet-catalog.mjs). */
  id: string;
  /** Becomes an installed Gramplet's `label`. */
  name: string;
  description: string;
  /** Plain semver, e.g. "1.0.0" -- compared against an installed
   * Gramplet's own `sourceVersion` to decide whether an update is
   * available (grampletStore.ts's `hasCatalogUpdate()`). */
  version: string;
  /** When the entry first appeared in the Store, "YYYY-MM-DD". Missing in
   * listings built before it was added. */
  added?: string;
  author: string;
  /** A short grouping tag ("example", "detail", "utility", "chart", ...)
   * -- free text, not a closed enum; the Store UI groups/filters by
   * whatever values actually show up in the catalog. */
  category: string;
  /** Same shape and meaning as `Gramplet.views` -- omitted means "every
   * object type". */
  views?: string[];
  listensToSelection?: boolean;
  listensToFilter?: boolean;
  /** Same meaning as the matching Gramplet fields. */
  kind?: GrampletKind;
  allowChanges?: boolean;
  /** Relative to the catalog's own base URL (e.g. "icons/hello-table.png"),
   * not an absolute URL -- resolved against `fetchCatalog()`'s own
   * `catalogUrl` by whichever component renders it. Undefined when the
   * entry has no icon. */
  iconUrl?: string;
  /** A picture of it at work, relative to the listing: small for its Store
   * card, full for the view a click opens. */
  screenshot?: { small: string; full: string };
  /** The Gramplet's Python source -- becomes an installed Gramplet's own
   * `code` verbatim. */
  /** Only in the old catalog.json (with the code inside), which older
   * Gramps Connect versions read; the listing has `url` / `sha256` instead. */
  code?: string;
  /** The entry's zip, relative to the listing, and its SHA-256 (hex). */
  url?: string;
  sha256?: string;
  /** Its help (README.md and README.<lang>.md) as they are now, relative to
   * the listing; the zip's copy is from when its version was published. */
  readmeUrl?: string;
  /** Where its other files come from, when they're kept in another
   * repository (pinned to a commit). */
  source?: GrampletSource;
  license?: string;
  homepage?: string;
  /** The oldest Gramps Connect version it works with, e.g. "1.16". */
  requires?: string;
  /** A page explaining how to use it (desktop Gramps' help_url). */
  help?: string;
  translations?: GrampletTranslations;
}

export interface RunGrampletRequest {
  type: "run-gramplet";
  code: string;
  /** Gramplet.zip / zipChecksum, when the Gramplet is a zip. */
  zip?: Uint8Array;
  zipChecksum?: string;
  /** Generated fresh by the caller (PyodidePocPanel.tsx/GrampletEditDialog.
   * tsx) for every request, e.g. a switched-to tab's own run -- echoed back
   * on every PyodideWorkerResponse for this run (see below) so the caller
   * can tell a stale run's messages apart from the current one's and
   * ignore them, and so pyodideWorker.ts can serialize execution (one
   * Gramplet actually running Python at a time in the shared worker/
   * interpreter -- BOOTSTRAP_PY's globals aren't per-run, so two running
   * concurrently would corrupt each other's row()/print()/html() output)
   * without silently dropping a request made while a previous one (e.g. a
   * `time.sleep()` loop) was still in flight -- it just queues, replacing
   * any earlier still-queued request, and runs once the current one ends. */
  runId: string;
  /** The Gramplet's own stable id (Gramplet.id above), unlike `runId` which
   * changes every request -- not consumed yet (this PoC's st.button() only
   * needs `widgetEvent` below), but both call sites already have it at
   * hand, and a later widget needing state to persist across separate
   * reruns (a counter, a typed-in string) will key its store by this. */
  grampletId: string;
  /** Set only when this run was triggered by a click on a previously
   * rendered `st.*` widget (see GrampletResultView.tsx's delegated
   * click listener) rather than a fresh Execute/tab-switch run -- `key`
   * matches the `data-gramplet-key` the widget rendered itself with.
   * pyodideWorker.ts's runOne() feeds this into `_st_event_key`/
   * `_st_event_value` before running the code, so e.g. st.button() can
   * tell "was I the one just clicked" apart from every other run. */
  widgetEvent?: { key: string; value: unknown };
  /** The type ("person", "family", ...) and handle of whichever record is
   * currently selected on the view this Gramplet is running under (see
   * ViewStore's own `selectedHandle`, the same value that drives the
   * app's own Related Panel) -- null/null when nothing is selected yet
   * (e.g. an empty list) or when there's no view context at all (a
   * Gramplet window with no list open behind it). The Gramplet editor
   * sends whatever its "Run on list" line picked (GrampletTestContext.tsx)
   * instead. Required (not optional) so every call site
   * has to decide explicitly rather than leaving it undefined by
   * accident. Read by the Gramplet's own `get_selected()` (see
   * pyodideWorker.ts's BOOTSTRAP_PY) on every run -- whether or not the
   * Gramplet actually asked to be *re-run* when selection changes
   * (Gramplet.listensToSelection): a non-listening Gramplet still sees
   * whatever was selected at the time it ran for some other reason. */
  selectedType: string | null;
  selectedHandle: string | null;
  /** Every ticked record on that view (ViewStore's `selectedHandles`), for
   * the Gramplet's `get_selection()` and `Env.SELECTION` in its searches.
   * Left out, it's just `selectedHandle`, or none. */
  selectionHandles?: string[];
  /** The where_expr string currently applied on the view this Gramplet is
   * running under -- ViewStore's `whereExpr` (FilterBar's own search box)
   * ANDed with `pickerExpr` (the "Filters" picker's saved filter/Custom
   * Rule) by PyodidePocPanel.tsx's `grampletFilterExpr()`, whichever of the
   * two are actually active, or null when neither is or when there's no
   * view context at all (same as selectedType/selectedHandle above). Read by the Gramplet's own
   * `get_filter()` (see pyodideWorker.ts's BOOTSTRAP_PY) on every run --
   * whether or not the Gramplet asked to be *re-run* when the filter
   * changes (Gramplet.listensToFilter): a non-listening Gramplet still
   * sees whatever filter was applied at the time it ran for some other
   * reason, same as selectedType/selectedHandle. */
  whereExpr: string | null;
  /** Which object type `whereExpr` is a filter *on* ("person", ...) -- the
   * list it came from. Lets get_filter("person") return None rather than,
   * say, a Families filter that would fail as a person query: a View
   * Gramplet always knows its list, but a (window) Gramplet runs against
   * whichever list happens to be open. Omitted/null with no filter. */
  filterType?: string | null;
  /** The handle of the user's Home person, read from
   * store/homePersonPreference.ts -- a per-browser, tree-scoped
   * localStorage preference (the same convention gramps-web itself uses),
   * NOT Gramps' own db.default_person, and null when this browser has
   * never set one. Passed through here because a Worker has no
   * localStorage of its own to read it from; surfaced to a Gramplet as
   * `get_home_person()`. Unlike selectedType/selectedHandle this has no
   * view context to it, so the Gramplet editor's own runs carry the
   * real one too. */
  homePersonHandle: string | null;
  /** The tree's display settings Gramps itself has a setting for
   * (grampletSettings.ts), set as Gramps' own config before the run, so
   * Gramps code in a Gramplet follows the tree's Preferences. Left out:
   * Gramps' own defaults. */
  grampsSettings?: GrampletGrampsSettings;
  /** t("{0}'s {1}") in the user's language, for relationship labels built
   * from two ("brother-in-law's wife") -- the worker has no translations of
   * its own. English when left out. */
  inLawPattern?: string;
  /** Gramplet.allowChanges, for a (window) Gramplet only -- the worker is
   * what enforces it (changesBootstrap.ts). */
  allowChanges?: boolean;
  /** With allowChanges: false saves each group of changes as it closes
   * (via a `commit-changes` message, see below). Anything else -- including
   * missing -- is a dry run that only collects them into the response's
   * `changes`. Only GrampletWindow.tsx's Run button ever sends false; the
   * editor's preview never does. */
  dryRun?: boolean;
  /** The Gramplet's own name -- what a group of changes is called when the
   * code doesn't name it with begin_changes(message). */
  grampletLabel?: string;
}

/** The main thread's answer to a `need-token` message (see
 * PyodideWorkerResponse and workerToken.ts) -- handled immediately,
 * outside the run queue, since a network call is waiting on it. `ok:
 * false` means the session itself has ended (the refresh token was
 * rejected, and auth.ts has already logged out). */
export type TokenResultRequest =
  | { type: "token-result"; requestId: string; ok: true; token: string }
  | { type: "token-result"; requestId: string; ok: false; error: string };

/** The main thread's answer to a `need-env` message (see workerEnv.ts):
 * values for the home person and bookmark `Env.NAME`s a search used, or
 * why one has none (no home person is set). */
export type EnvResultRequest =
  | { type: "env-result"; requestId: string; ok: true; env: Record<string, unknown> }
  | { type: "env-result"; requestId: string; ok: false; error: string };

/** The main thread's answer to a `commit-changes` message (see
 * PyodideWorkerResponse) -- handled immediately, outside the run queue,
 * like TokenResultRequest, since the run is waiting on it. */
export type CommitResultRequest =
  /** `ids`: the Gramps ID chosen for each record the group added (by
   * handle), so the run's own copies of them get it too. */
  | { type: "commit-result"; requestId: string; ok: true; ids?: Record<string, string> }
  | { type: "commit-result"; requestId: string; ok: false; error: string };

export type PyodideWorkerRequest = RunGrampletRequest | TokenResultRequest | EnvResultRequest | CommitResultRequest;

/** One record in a POST /api/transactions/ payload (gramps-web-api's own
 * raw transaction format, also what it returns for a saved transaction,
 * and what ?undo=true takes back). `old`/`new` are Gramps' own JSON
 * serialization of the record; `new` is null for a delete. */
export interface TransactionItem {
  type: "add" | "update" | "delete";
  _class: string;
  handle: string;
  old: unknown;
  new: unknown;
}

/** A `row()` argument that pyodideWorker.ts recognized as a primary Gramps
 * object (a real `gramps.gen.lib` object, or its raw JSON/DataDict form --
 * anything with a `_class` in objectEndpoints.ts's OBJECT_TYPES) renders as
 * this instead of a plain string -- `text` is a default description (ported
 * from Gramps desktop's own SimpleAccess.describe(), see pyodideWorker.ts's
 * `_describe_object`), `objectType`/`handle` are what ObjectCellButton.tsx
 * needs to build a navigation link via hash.ts's formatHash(). `fields`
 * are the record's own fields summary.ts's summaryLine() reads (whichever
 * the Gramplet fetched), so the link can be labeled the way "Referenced
 * by" labels it -- see objectCellLabel() in ObjectCellButton.tsx. */
export interface ObjectCell {
  kind: "object";
  objectType: string;
  handle: string;
  text: string;
  fields?: Record<string, unknown>;
}

/** A `row()` argument that's a date (a Gramps Date, or a Python
 * datetime.date/datetime): shown as `text`, sorted by `sort`, so a column
 * of dates sorts by date rather than alphabetically ("9 Nov" before
 * "10 Dec"). `sort` is "" for a date with no usable value, which sorts
 * last like an empty cell. */
export interface DateCell {
  kind: "date";
  text: string;
  sort: string;
}

export type TableCell = string | ObjectCell | DateCell;

/** One record a run with Allow data changes added, changed or deleted (see
 * changesBootstrap.ts's _ch_flush()). `description` is the same default
 * description an ObjectCell gets. */
export type RecordChange =
  | {
      /** A record made with new(). Its Gramps ID, if its type has one, is
       * only chosen when it's saved, so a dry run's description has none. */
      action: "add";
      objectType: string;
      handle: string;
      description: string;
    }
  | {
      action: "update";
      objectType: string;
      handle: string;
      description: string;
      /** Changed fields, as dotted paths ("primary_name.first_name",
       * "event_ref_list[1]") with before/after shown as short text -- ""
       * for a field that wasn't there. Capped at 50 per record. */
      diffs: { path: string; old: string; new: string }[];
    }
  | {
      action: "delete";
      objectType: string;
      handle: string;
      description: string;
      /** Other records still referring to it (not counting ones deleted in
       * the same group) -- delete() doesn't remove references. */
      references: number;
    };

/** One begin_changes()/end_changes() group -- or, without them, the whole
 * run, named after the Gramplet. `committed`: saved by a real run (always
 * false in a dry run). `error`: a real run tried to save it and the server
 * refused, so none of it was saved. */
export interface ChangeGroup {
  message: string;
  committed: boolean;
  error?: string;
  changes: RecordChange[];
}

/** One piece of a `blocks` response (see PyodideWorkerResponse below) --
 * either a table built by set_column_titles()/row() calls, or raw markup from a single
 * html(markup) call, a run of consecutive print() calls (escaped and
 * `<pre>`-wrapped -- see pyodideWorker.ts's `print()`/`_flush_print()`), or
 * the code's own trailing expression value (same treatment, appended by
 * onmessage once the run finishes -- it's always chronologically last).
 * pyodideWorker.ts's `html()`/`row()`/`print()` each flush whatever the
 * *other* two have pending into their own block first, so calling any of
 * them more than once, or interleaving them in any order, produces one
 * block per call (or per uninterrupted run of print() calls) in the order
 * the code made them, instead of one silently overwriting another. */
export type GrampletBlock =
  /** `autoTitles`: the columns were named by the app ("Person", "Date",
   * "Column 2"), not by set_column_titles(), so the page translates them. */
  | { type: "table"; columns: string[]; rows: TableCell[][]; autoTitles?: boolean }
  /** HTML/SVG source (see pyodideWorker.ts's `html()`). GrampletResultView.tsx
   * sanitizes this with DOMPurify before it reaches the DOM, so <script> tags,
   * inline event handlers and javascript: URLs are stripped -- it is markup the
   * app displays, not code the Gramplet runs in the app's page. SVG, data:
   * images and data-* attributes survive, so pygal/Cairo drawings and
   * matplotlib images still render (a pygal chart loses only its own hover
   * tooltips). An interactive plotly figure comes through the `chart` block
   * instead. print() output and the trailing result value are HTML-escaped
   * before landing here (unlike an explicit html() call's markup), simply
   * because there's no reason for those specifically to ever contain markup. */
  | { type: "html"; markup: string; key?: string }
  /** `@st.dialog(title)` (stBootstrap.ts) -- what the decorated function
   * wrote, shown in a dialog over the result. */
  | { type: "dialog"; title: string; blocks: GrampletBlock[] }
  /** `st.columns(spec)` (stBootstrap.ts) -- one entry per side-by-side
   * region, each its own nested block list (whatever that column's `with
   * col:` block, or direct `col.write(...)`-style call, wrote into it, in
   * the same call-order/one-block-per-kind shape as the top-level `blocks`
   * list itself -- GrampletResultView.tsx renders these recursively).
   * `weights` is `spec` itself normalized to one number per column (an int
   * `spec` becomes `n` equal 1s); a column's rendered width is its share of
   * the weights' sum. Always the same length as `columns`. */
  | { type: "columns"; columns: GrampletBlock[][]; weights: number[] }
  /** `relationship_chart(paths)` (pyodideWorker.ts) -- one or more paths
   * from db.get_relationship_paths(), possibly edited by the Gramplet,
   * drawn by RelationshipChart.tsx with a pager between them. */
  | { type: "relationship-chart"; paths: RelationshipPath[]; startLabel: string | null }
  /** `bibliography(cited, title=None)` (pyodideWorker.ts) -- citation
   * handles without repeats, drawn by CitationBibliography.tsx as
   * numbered sources with lettered citations (sorted by repository,
   * source, date, page; citationSort.ts), each written in the tree's
   * citation formats. */
  | { type: "bibliography"; handles: string[]; title: string | null }
  /** `print(a plotly Figure)` (pyodideWorker.ts) -- the figure as its plain
   * JSON spec (`{data, layout, ...}` from plotly.io.to_json), *data only*,
   * drawn by ChartOutput.tsx: the app's own trusted, bundled plotly.js
   * (/plotly.min.js) calls Plotly.newPlot(div, spec.data, spec.layout). The
   * Gramplet never supplies the plotly.js call or any <script> -- unlike the
   * earlier path, which dropped plotly's own to_html() <div>+<script> into an
   * html() block and let GrampletResultView rebuild and run that script in
   * the app's own page (able to read the viewer's token). A chart is data the
   * app renders, not code the Gramplet runs. */
  | { type: "chart"; engine: "plotly"; spec: { data: unknown[]; layout?: Record<string, unknown> } };

/** No `printed` field -- unlike the pre-blocks design, a Gramplet's own
 * print() calls aren't captured as a separate side channel (pyodideWorker.
 * ts's `stdout` option) shown before the run's own output regardless of
 * when they actually happened; they're just more blocks, in true call
 * order alongside everything else (see GrampletBlock above).
 *
 * Every variant carries `runId`, echoing the RunGrampletRequest it's for --
 * pyodideWorker.ts serializes execution (never two Gramplets running Python
 * at once in the shared worker/interpreter), but a still-running earlier
 * run's own messages (a `progress` from before it was superseded, or its
 * eventual `blocks`/`error` once it does finish) can still arrive after a
 * newer request was made. The caller checks `runId` against the request it
 * most recently made and ignores anything that doesn't match, rather than
 * assuming the very next message received must belong to that request. */
export type PyodideWorkerResponse =
  /** Sent once execution actually begins -- when a request was already
   * queued behind another one (pyodideWorker.ts serializes: at most one
   * Gramplet runs Python at a time), there can be an arbitrarily long gap
   * between posting a RunGrampletRequest and this arriving, during which
   * the caller shows a "queued" status rather than "running". */
  | { type: "started"; runId: string }
  /** From set_column_titles()/row()/html()/print() calls, and/or the code's own
   * trailing expression value -- see GrampletBlock above. Empty only when
   * the run produced none of the above. */
  | { type: "blocks"; blocks: GrampletBlock[]; runId: string; changes?: ChangeGroup[] }
  /** Not a terminal message -- zero or more of these can arrive mid-run,
   * each time print() is called (see pyodideWorker.ts's `_report_progress`/
   * `bridge.reportProgress`), always followed by exactly one `blocks` or
   * `error` message once the run actually finishes. `blocks` here is a
   * snapshot of everything produced so far, so the UI can just replace
   * whatever it was showing rather than trying to append/diff -- lets a
   * print()-then-time.sleep() loop's output show up live instead of only
   * once the whole run finishes. */
  | { type: "progress"; blocks: GrampletBlock[]; runId: string }
  /** The latest st.progress() bar's value (stBootstrap.ts) -- `done` out
   * of `total` (always 100 today), plus its text. Only a Gramplet window's
   * minimized chip uses it (the bar itself is part of the `progress`
   * output snapshot above); the panel and editor ignore it. Throttled in
   * the worker (at most ~10 a second), with the latest throttled-away one
   * always sent before the run's final `blocks`/`error`. */
  | { type: "run-progress"; done: number; total: number | null; message: string; runId: string }
  /** A real run (RunGrampletRequest.dryRun false) closed a group of
   * changes: save `items` as one transaction, then answer with a
   * CommitResultRequest carrying the same `requestId`. The run waits for
   * that answer. */
  | { type: "commit-changes"; runId: string; requestId: string; message: string; items: TransactionItem[] }
  /** A network call needs an access token: answer with a
   * TokenResultRequest carrying the same `requestId` (workerToken.ts's
   * answerTokenRequest() does it). The worker never keeps a token of its
   * own -- auth.ts's getToken() refreshes ahead of expiry, which a copy
   * handed over at the start of a run couldn't, e.g. for a page left open
   * long enough for the 15-minute access token to lapse. `force` follows a
   * 401: mint a new one even if the current one looks unexpired (clock
   * skew). Answer it whatever `runId` is -- an unanswered request leaves a
   * superseded run stuck, holding up the worker's queue. */
  | { type: "need-token"; runId: string; requestId: string; force: boolean }
  /** Values for the home person and bookmark `Env.NAME`s (`names`) that a
   * search is about to use, which only the main thread can read
   * (localStorage, the bookmarks cache). Answered with an `env-result`,
   * whatever `runId` is, like `need-token`. */
  | { type: "need-env"; runId: string; requestId: string; names: string[] }
  /** `blocks` here is whatever the run produced before it crashed (also
   * flushed via pyodideWorker.ts's `_finalize_blocks()`) -- often the most
   * useful part of a traceback-only failure, so it isn't dropped on the
   * error path. */
  | { type: "error"; text: string; blocks: GrampletBlock[]; runId: string; changes?: ChangeGroup[] };

/** Every response that carries output to show -- what the View Gramplet
 * panel/editor keep as their current response. Excludes `commit-changes`
 * (only a Gramplet window's real run sends it) and `run-progress`,
 * which only a Gramplet window's minimized chip uses; the panel and editor
 * ignore it (an st.progress() bar still shows in their output, via the
 * ordinary `progress` snapshot). Also excludes `need-token`, answered
 * before any of that. */
export type GrampletOutputResponse = Exclude<
  PyodideWorkerResponse,
  { type: "run-progress" } | { type: "commit-changes" } | { type: "need-token" } | { type: "need-env" }
>;
