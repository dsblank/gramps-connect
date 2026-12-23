// Per-object-type view definitions -- data, not code. Adding a new object
// type to the sidebar (Event, Place, ...) means adding a new ViewConfig
// here; viewStore.ts's fetch/cache engine is generic over whichever one is
// active, it doesn't know "person" or "family" by name.
//
// Forked from the original Layer 2/3 spike's views.ts (since removed, see
// git history) -- this is the production copy now; see PLAN.md.
import { createElement, type ReactNode } from "react";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { displayPlaceTitle, formatDisplayDate } from "./placeIndex";
import { displayNameSortKeys, formatDisplayName, type RawName } from "./nameDisplay";
import type { GqlFilterNamespace } from "../data/gqlFilterPresets";
import { buildPersonSearchExpr } from "./personSearch";
import { buildSimpleSearchExpr, grampsTypeSearch, matchesWholeWords } from "./simpleSearch";
import {
  EVENT_TYPE_VALUES, FAMILY_REL_TYPE_VALUES, NOTE_TYPE_VALUES, PLACE_TYPE_VALUES, REPOSITORY_TYPE_VALUES,
} from "../data/grampsTypeTables";
import { GEOJSON_MIME, isMapFileMime, MAP_FILE_MIMES } from "./mapFileMime";
import { effectiveFolder } from "./mediaFolderPath";
import { gtkColorToCss } from "../components/related/color";
import { t, N_, getI18nSnapshot } from "../i18n/i18n";
import iconPerson from "../assets/icons/gramps-person.svg";
import iconFamily from "../assets/icons/gramps-family.svg";
import iconEvent from "../assets/icons/gramps-event.svg";
import iconPlace from "../assets/icons/gramps-place.svg";
import iconRepository from "../assets/icons/gramps-repository.svg";
import iconSource from "../assets/icons/gramps-source.svg";
import iconCitation from "../assets/icons/gramps-citation.svg";
import iconMedia from "../assets/icons/gramps-media.svg";
import iconNotes from "../assets/icons/gramps-notes.svg";
import iconTag from "../assets/icons/gramps-tag.svg";
import iconReports from "../assets/icons/gramps-reports.svg";
import iconChat from "../assets/icons/chat-message.svg";
import iconStory from "../assets/icons/story-book.svg";
import iconBlog from "../assets/icons/blog-post.svg";
import iconCaseBoard from "../assets/icons/case-board.svg";

export interface ColumnConfig {
  /** Both the local SQLite column name and the API response key (the
   * `as` alias for a json_path select entry, sent automatically -- see
   * toSelectEntry in sql.ts). */
  key: string;
  label: string;
  /** Show `label` as written rather than through t(): a user's own title
   * or expression (columnSettings.ts), which isn't a translatable string
   * -- t() would also drop its first "_", Gramps' keyboard-shortcut mark. */
  literalLabel?: boolean;
  /** A plain secondary-column name; a path into the record, sent as
   * GOQL's path string with `as <key>` added; or any GOQL select
   * expression (`len(citations)`, `birth.place.title`), likewise sent with
   * `as <key>` (toSelectEntry in sql.ts) -- what a list's custom columns
   * use (columnSettings.ts). A header click on a json_path or `goql`
   * column sorts by a value read from inside each record, which the server
   * can only do cheaply on a small list (see columnSort.ts). */
  select: string | { json_path: (string | number)[] } | { goql: string };
  sqlType: "TEXT" | "INTEGER";
  /** API response value -> value to store in local SQLite. Default:
   * stored as-is. `item` is the row's full (pre-toSql) API response, for a
   * column whose stored value depends on more than just its own selected
   * field -- see `title`'s fallback to `name` below. */
  toSql?: (apiValue: unknown, item?: Record<string, unknown>) => string | number | null;
  /** Stored SQLite value -> displayed cell content. Default: String(value),
   * or "" for null/undefined. `row` reads a sibling column's stored value
   * by key (hidden ones and `handle` included), for a cell whose display
   * depends on more than its own value -- see place_title's formatted
   * place, which needs the event's place handle and date. Callers without
   * a whole row (homeStats.ts) leave it out. */
  toDisplay?: (sqlValue: unknown, row?: RowValue) => ReactNode;
  /** Stored SQLite value -> the cell's hover title attribute. Default: no
   * title -- for a column whose toDisplay is lossy (e.g. "change"'s
   * relative-time text) and wants the precise value available on hover. */
  toTitle?: (sqlValue: unknown) => string;
  /** Cached and kept up to date like any other column, but never shown as
   * a DataTable column (see visibleColumns) -- for a field some *other*
   * feature reads out of the local cache rather than one the user is meant
   * to read in the table. Event's `place_handle` is the case this exists
   * for: MapView joins events to places entirely locally, which needs the
   * foreign key, but "a5af0eb667015e355db" is noise in a table that
   * already shows the place's title next to it. */
  hidden?: boolean;
  /** Off until someone ticks it in the list's Columns dialog (which then
   * records it in ColumnLayout.shown): a column most people don't need,
   * such as the auto-assigned Gramps ID, which the detail pane shows
   * anyway. */
  defaultHidden?: boolean;
  /** What clicking this column's header sorts by, most significant key
   * first, when that isn't worked out from `select` (columnSort.ts: a flat
   * column by itself, a date by its sortval, a name by its parts, a single
   * value by itself; a Gramps type or a whole record not at all). A
   * function when it depends on runtime settings (People's Name: the
   * tree's name format). null: not sortable, for a column whose shown
   * value has nothing on the server to sort by (a category computed here).
   * Every key must be cached by some column of the view, so the list can
   * place a row (ViewStore.globalRankOfItem()) -- a unit test checks. */
  sortBy?: string | (() => string[]) | null;
  /** A second sort, after the column's own keys and before the view's
   * default order -- a flat column or GOQL path, at the clicked direction
   * (Citations' Source, then Page). */
  thenBy?: string;
}

/** The columns DataTable actually renders, each paired with its index into
 * the full `view.columns` list -- which is the index its value sits at in a
 * ViewStore.getRows() row, since the cache table and its SELECT are built
 * from the full list, hidden columns included. Callers must use `index` to
 * read values and never their own position in this array. */
export function visibleColumns(view: ViewConfig): { column: ColumnConfig; index: number }[] {
  return view.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => !column.hidden);
}

/** The most rows a list may have to sort by a value read from inside each
 * record (a date, a list's custom column -- see columnSort.ts).
 * Nothing indexes inside a record, so the server sorts every row of the
 * list for each page (seconds per page on a 100k tree); at this size
 * that's at most a few pages over a few thousand rows. */
export const SORT_ROW_LIMIT = 5000;

export interface OrderBy {
  column: string;
  direction: "asc" | "desc";
}

/** A view's default sort: its `defaultOrderBy()` if it has one, else its
 * static `orderBy`. */
export function defaultOrderBy(view: ViewConfig): OrderBy[] {
  return view.defaultOrderBy?.() ?? view.orderBy;
}

function ascending(columns: string[]): OrderBy[] {
  return columns.map((column) => ({ column, direction: "asc" }));
}

export interface ViewConfig {
  key: string;
  label: string;
  /** Gramps desktop icon (Tango-derived, see assets/icons/ATTRIBUTION.md),
   * used by the icon-rail Sidebar. */
  icon: string;
  endpoint: string;
  /** The underlying object type this view's rows live in, for live-sync
   * routing (registry.ts's getViewStoresForTable) -- defaults to `key`.
   * Set explicitly when more than one view is backed by the same object
   * type (e.g. "media" and "generated" both watch Media changes), so a
   * live-sync notification for that type reaches every view that needs it,
   * not just whichever one happens to share its key. */
  table?: string;
  /** Other tables whose records this view's cached rows copy data from --
   * a column that reads through a link (Events' place title, Families'
   * parent names) -- so live sync (useLiveSync.ts) and the cache check on
   * reload (cacheMeta.ts) can refresh those rows when such a record
   * changes: the change is recorded against *that* table only, so nothing
   * else would. `via` is the cached column holding the linked handle (or a
   * comma-separated list of them); without one, the whole list is
   * requeried instead. See ViewStore.refreshDependents. */
  dependsOn?: { table: string; via?: string }[];
  /** A fixed, non-user-editable where_expr always AND-ed into this view's
   * query (see ViewStore's combinedFilter) -- e.g. the Output view's tag
   * filter. Combined with any user-entered FilterBar search (see
   * `searchable`), so the search box stays scoped to this view's own
   * subset no matter what the user types; live-sync reacts to a change by
   * a full debounced requery rather than incremental patching, since a
   * thin notification can't tell whether a changed row still matches the
   * fixed filter (same reasoning as the ordinary whereExpr!==null guard). */
  baseFilter?: string;
  /** False hides FilterBar's search box entirely -- for a view whose
   * dataset is already fully defined by `baseFilter` and isn't meant to be
   * further refined by the user. Defaults to true. */
  searchable?: boolean;
  /** Sidebar.tsx draws a divider directly above this view's icon -- for a
   * view that isn't another peer object type in the same list (e.g.
   * Output, a fixed-filter window onto other views' own Media rows). */
  sidebarSeparatorBefore?: boolean;
  /** Default sort, used until the user clicks a column header (see
   * ViewStore.setSort), and the last sort after any column a header click
   * sorts by (columnSort.ts). Each entry's `column` is sent verbatim as
   * gramps-web-api's order_by, which takes a flat column ("surname") or,
   * since gramps-web-api #962, a dotted path ("name.value"). Whichever it
   * is, some ColumnConfig in this view must cache its value (its own
   * `select`, or a structure the path walks into) -- because
   * ViewStore.globalRankOfItem() compares against that value to find a
   * row's position. Mind the cost of a path: nothing indexes inside a
   * record, so the server reads every row for each page (measured on the
   * 100k Postgres fixture: name.value over 1.2k places ~58 ms/page, but
   * birth.date.sortval over 101k people ~4.2 s/page, vs 0.3 s for
   * surname). */
  orderBy: OrderBy[];
  /** Overrides `orderBy` as the default sort when it depends on runtime
   * settings -- read through defaultOrderBy(), never directly. Person's:
   * the tree's name format (nameSortKeys()). Display settings must be
   * loaded before the first fetch (ViewStore.ensureLoaded() waits for
   * them), or the cache gets built in the wrong order. */
  defaultOrderBy?: () => OrderBy[];
  opfsFilename: string;
  columns: ColumnConfig[];
  wherePlaceholder: string;
  /** A second, plain-text search mode alongside the raw where_expr box --
   * FilterBar shows a checkbox ("Use Gramps Object Query Language") that
   * switches between `buildExpr`'s translation of free text and the where
   * language itself. Every view sets this; Person's is its own builder
   * (personSearch.ts, shared with the FamilyEditDialog parent picker,
   * since a name search splits given/surname rather than OR-ing one
   * contains-match), the rest use simpleSearch.ts's generic
   * buildSimpleSearchExpr over whichever fields read as "the everyday
   * search" for that object type. */
  simpleSearch?: {
    placeholder: string;
    buildExpr: (query: string) => string | null;
  };
}

export type RowValue = (key: string) => unknown;

function parseDateJson(json: unknown): GrampsDate | null {
  if (typeof json !== "string" || json === "") return null;
  try {
    return JSON.parse(json) as GrampsDate;
  } catch {
    return null;
  }
}

// Per the tree's display settings (see placeIndex.ts) -- read at render
// time, so changing the setting needs no refetch.
function formatGrampsDateJson(json: unknown): string {
  return formatDisplayDate(parseDateJson(json));
}

/** A place title cell: the automatic title (placeIndex.ts) when display
 * settings have it on and the place is cached, else the stored title as
 * before. `date` is the event's, for an event's place. */
function displayPlaceCell(stored: unknown, handle: unknown, date: GrampsDate | null = null): string {
  return displayPlaceTitle(typeof handle === "string" ? handle : null, date) ?? (stored == null ? "" : String(stored));
}

/** Placeref list -> just what the place formatter needs, `[{ref, date}]`
 * with empty dates dropped -- the full PlaceRef also carries `_class` and
 * an empty citation/note list. Null when there are no parents. */
function toPlacerefs(value: unknown): string | null {
  const refs = value as { ref?: string; date?: GrampsDate }[] | null | undefined;
  if (!refs?.length) return null;
  return JSON.stringify(
    refs
      .filter((r) => r.ref)
      .map((r) => (r.date && !isBlankDate(r.date) ? { ref: r.ref, date: r.date } : { ref: r.ref })),
  );
}

function isBlankDate(date: GrampsDate): boolean {
  return date.modifier === 0 && !date.text && date.dateval.every((v) => !v);
}

/** A list of PlaceName objects (alt_names), or null when empty. */
function toNonEmptyJson(value: unknown): string | null {
  return Array.isArray(value) && value.length > 0 ? JSON.stringify(value) : null;
}

function toSqlJson(value: unknown): string | null {
  return value ? JSON.stringify(value) : null;
}

/** A list of *reference objects* (EventRef, PlaceRef, ...) reduced to just
 * the handles they point at, comma-joined.
 *
 * The .../query/ endpoints hand back the whole ref struct -- an EventRef
 * carries `_class`, `role`, `private`, and its own empty `attribute_list`/
 * `citation_list`/`note_list`, ~250 bytes of which one 26-char `ref` is the
 * only part any of this app's callers want. Storing the raw JSON would put
 * all of that in every user's cache (and in OPFS) for nothing. The wire cost
 * is unavoidable (the API has no "just the refs" projection) but it gzips
 * hard, being the same keys over and over.
 *
 * Comma-joined rather than a JSON array because a Gramps handle is
 * `[A-Za-z0-9]` only -- it can never contain a comma -- so split(",") is an
 * exact inverse at a quarter the punctuation. See parseHandleList. */
function toRefHandles(value: unknown): string | null {
  const refs = value as { ref?: string }[] | null | undefined;
  if (!refs?.length) return null;
  return refs.map((ref) => ref.ref).filter(Boolean).join(",") || null;
}

/** Falls back to a place's own primary name when `title` is empty --
 * desktop's "Automate Place Format" preference (on by default, see
 * gramps/gui/editors/editplace.py) hides the title field from the place
 * editor entirely and never writes it, so most users' places have no title
 * at all; desktop never notices because it recomputes a display string from
 * the place hierarchy live, on every call. Matches gramps-web's own
 * priority order (GrampsjsPlace.js: `name.value || title`), not a
 * reimplementation of desktop's hierarchy walk. `nameKey` is the sibling
 * hidden column (json_path-selected as a whole PlaceName
 * object, e.g. ["name"] or ["place", "name"]) to read `.value` off. */
function placeTitleOrName(title: unknown, item: Record<string, unknown> | undefined, nameKey: string): string | null {
  if (typeof title === "string" && title !== "") return title;
  const name = item?.[nameKey] as { value?: string } | undefined;
  return name?.value || null;
}

/** Same, for a list that's already bare handle strings (Person.family_list)
 * rather than ref objects. */
function toHandles(value: unknown): string | null {
  const handles = value as string[] | null | undefined;
  if (!handles?.length) return null;
  return handles.filter(Boolean).join(",") || null;
}

/** Reads back what toRefHandles/toHandles wrote. The inverse lives here
 * next to them so the two halves of the encoding can't drift apart. */
export function parseHandleList(sqlValue: unknown): string[] {
  if (typeof sqlValue !== "string" || sqlValue === "") return [];
  return sqlValue.split(",");
}

// One formatter per UI language, made on first use: "vor 5 Minuten" in
// German, "il y a 5 minutes" in French.
const relativeTimeFormats = new Map<string, Intl.RelativeTimeFormat>();
function relativeTime(): Intl.RelativeTimeFormat {
  const lang = getI18nSnapshot().lang.replace(/_/g, "-");
  let fmt = relativeTimeFormats.get(lang);
  if (!fmt) {
    try {
      fmt = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
    } catch {
      fmt = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    }
    relativeTimeFormats.set(lang, fmt);
  }
  return fmt;
}
const TIME_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 60 * 60 * 24 * 365],
  ["month", 60 * 60 * 24 * 30],
  ["week", 60 * 60 * 24 * 7],
  ["day", 60 * 60 * 24],
  ["hour", 60 * 60],
  ["minute", 60],
];

// `change` is a plain Unix mtime (when the record was last edited), not a
// GrampsDate struct -- unrelated to gramps-date, which is about
// genealogical event dates specifically. Relative ("10 minutes ago") so the
// "Last changed" column reads at a glance like Home's own timeAgo (same
// Intl.RelativeTimeFormat logic, kept in sync via homeStats.ts re-exporting
// this function); the exact timestamp is still available via
// formatChangeTitle, shown as the cell's hover title.
export function formatChange(unixSeconds: unknown): string {
  const n = unixSeconds as number | null;
  if (!n) return "";
  const diffSeconds = n - Date.now() / 1000;
  for (const [unit, secondsInUnit] of TIME_UNITS) {
    if (Math.abs(diffSeconds) >= secondsInUnit) {
      return relativeTime().format(Math.round(diffSeconds / secondsInUnit), unit);
    }
  }
  return relativeTime().format(Math.round(diffSeconds / 60), "minute");
}

// Full date/time, for the "Last changed" column's hover tooltip -- the cell
// itself shows formatChange's relative form, which loses precision the user
// may still want on demand.
export function formatChangeTitle(unixSeconds: unknown): string {
  const n = unixSeconds as number | null;
  if (!n) return "";
  const date = new Date(n * 1000);
  try {
    return date.toLocaleString(getI18nSnapshot().lang.replace(/_/g, "-"));
  } catch {
    return date.toLocaleString();
  }
}

// A primary_name select entry (People's Name column, a family's father/
// mother) returns the whole Name struct, formatted here in the tree's name
// format (nameDisplay.ts). `json` is a JSON-serialized string when this runs
// as a local-cache column's toDisplay (the column's own `toSql: toSqlJson`),
// but an already-parsed object when RefPickerField.tsx calls it directly on a
// live fetchPage result instead (api.ts never serializes what the server
// already sent as JSON) -- accept either rather than requiring every caller
// to know which.
export function displayName(json: unknown): string {
  if (!json) return "";
  return formatDisplayName(json as RawName | string) || t("(unnamed)");
}

export const PERSON_VIEW: ViewConfig = {
  key: "person",
  label: N_("People"),
  icon: iconPerson,
  endpoint: "/api/people/query/",
  // Birth/Death dates are read through the person's own events.
  dependsOn: [{ table: "event", via: "event_refs" }],
  // given_name rides along as a tiebreak -- without it, the default sort
  // left same-surname rows in server-insertion order instead of
  // alphabetized by given name.
  orderBy: [{ column: "surname", direction: "asc" }, { column: "given_name", direction: "asc" }],
  // The real default: the name format's own order, e.g. given name first
  // for "Given Surname" -- the static orderBy above is its shape for the
  // default "Surname, Given" format.
  defaultOrderBy: () => ascending(displayNameSortKeys()),
  opfsFilename: "app-cache-person.sqlite",
  wherePlaceholder: 'e.g. gender == 1 and surname == "Ancestor"',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, or a name…"),
    buildExpr: buildPersonSearchExpr,
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    // In the tree's name format, and sorted by it: its name parts in the
    // order it writes them (nameSortKeys()), as desktop's People view sorts
    // by the formatted name -- "Given" sorts by given name, then surname.
    {
      key: "primary_name", label: N_("Name"), select: { json_path: ["primary_name"] }, sqlType: "TEXT",
      sortBy: displayNameSortKeys, toSql: toSqlJson, toDisplay: displayName,
    },
    // Hidden: the sort keys behind Name, and what person searches and
    // pickers match on.
    { key: "surname", label: N_("Surname"), select: "surname", sqlType: "TEXT", hidden: true },
    { key: "given_name", label: N_("Given name"), select: "given_name", sqlType: "TEXT", hidden: true },
    {
      key: "birth_date", label: N_("Birth"), select: { json_path: ["birth", "date"] }, sqlType: "TEXT",
      toSql: toSqlJson, toDisplay: formatGrampsDateJson,
    },
    {
      key: "death_date", label: N_("Death"), select: { json_path: ["death", "date"] }, sqlType: "TEXT",
      toSql: toSqlJson, toDisplay: formatGrampsDateJson,
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
    // Hidden, for the Map/Timeline's subject scoping (store/visualScope.ts).
    // Person.event_ref_list isn't a flat secondary column and isn't a
    // registered relationship either, so it resolves as a plain json_path --
    // which is what makes "which events are this person's" answerable from
    // the local cache at all. Without it, scoping a visual to a person would
    // need a fetchObjectExtended round trip on every click, on every reload,
    // and on every shared link, and wouldn't work offline.
    {
      key: "event_refs", label: N_("Event handles"), select: { json_path: ["event_ref_list"] },
      sqlType: "TEXT", hidden: true, toSql: toRefHandles,
    },
    // Not read by the current "own events only" person scope -- cached
    // because adding a column later forces every user to refetch this whole
    // table (see viewStore.ts's schema probe), and "include the marriages"
    // is the one obvious extension of that scope. ~25 bytes a person to keep
    // that a UI change rather than a second forced refetch.
    {
      key: "family_list", label: N_("Family handles"), select: { json_path: ["family_list"] },
      sqlType: "TEXT", hidden: true, toSql: toHandles,
    },
  ],
};

export const FAMILY_VIEW: ViewConfig = {
  key: "family",
  label: N_("Families"),
  icon: iconFamily,
  endpoint: "/api/families/query/",
  // Father/Mother names are read through the linked people.
  dependsOn: [{ table: "person", via: "father_handle" }, { table: "person", via: "mother_handle" }],
  // Family has no flat "name" column of its own (it's derived from two
  // related Person records) -- gramps_id is the closest thing to a
  // stable, always-present sort key.
  orderBy: [{ column: "gramps_id", direction: "asc" }],
  opfsFilename: "app-cache-family.sqlite",
  wherePlaceholder: 'e.g. gramps_id == "F00001"',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, a parent's name, or a relationship type…"),
    buildExpr: buildSimpleSearchExpr(
      ["gramps_id", "father.surname", "father.given_name", "mother.surname", "mother.given_name"],
      grampsTypeSearch("type", FAMILY_REL_TYPE_VALUES, (name) => t(name)),
    ),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    {
      key: "father_name", label: N_("Father"), select: { json_path: ["father", "primary_name"] }, sqlType: "TEXT",
      // Sorts in the tree's name format, like People's Name (columnSort.ts).
      toSql: toSqlJson, toDisplay: displayName,
    },
    {
      key: "mother_name", label: N_("Mother"), select: { json_path: ["mother", "primary_name"] }, sqlType: "TEXT",
      toSql: toSqlJson, toDisplay: displayName,
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
    // Hidden, for subject scoping -- same reasoning as Person's above.
    {
      key: "event_refs", label: N_("Event handles"), select: { json_path: ["event_ref_list"] },
      sqlType: "TEXT", hidden: true, toSql: toRefHandles,
    },
    // The couple's own handles. A family's *own* event_ref_list is usually
    // just the Marriage, so a family scope built from it alone would plot a
    // single dot -- degenerate in exactly the way a lone Event is. These two
    // let visualScope.ts union in the parents' events, which is what "this
    // family on a timeline" actually means. Flat secondary columns, unlike
    // the father_name/mother_name above them (those cross the relationship
    // to read a field off the target). */
    { key: "father_handle", label: N_("Father handle"), select: "father_handle", sqlType: "TEXT", hidden: true },
    { key: "mother_handle", label: N_("Mother handle"), select: "mother_handle", sqlType: "TEXT", hidden: true },
  ],
};

// EventType's value -> untranslated name, from gramps/gen/lib/eventtype.py's
// _DATAMAP. Needed because the .../query/ endpoints return the *raw* struct,
// where a built-in type carries only its integer `value` and leaves `string`
// empty (only a CUSTOM type, value 0, puts its name there) -- unlike the
// single-object GET route, which serializes the whole EventType down to one
// display string (that's what related/detailFieldDefinitions.ts reads).
// Same treatment as CONFIDENCE_LABELS below.
const EVENT_TYPE_LABELS: Record<number, string> = {
  [-1]: "Unknown", 0: "Custom", 1: "Marriage", 2: "Marriage Settlement",
  3: "Marriage License", 4: "Marriage Contract", 5: "Marriage Banns",
  6: "Engagement", 7: "Divorce", 8: "Divorce Filing", 9: "Annulment",
  10: "Alternate Marriage", 11: "Adopted", 12: "Birth", 13: "Death",
  14: "Adult Christening", 15: "Baptism", 16: "Bar Mitzvah", 17: "Bas Mitzvah",
  18: "Blessing", 19: "Burial", 20: "Cause Of Death", 21: "Census",
  22: "Christening", 23: "Confirmation", 24: "Cremation", 25: "Degree",
  26: "Education", 27: "Elected", 28: "Emigration", 29: "First Communion",
  30: "Immigration", 31: "Graduation", 32: "Medical Information",
  33: "Military Service", 34: "Naturalization", 35: "Nobility Title",
  36: "Number of Marriages", 37: "Occupation", 38: "Ordination", 39: "Probate",
  40: "Property", 41: "Religion", 42: "Residence", 43: "Retirement",
  44: "Will", 45: "Stillbirth",
};

const STANDARD_EVENT_TYPES = new Set(
  Object.entries(EVENT_TYPE_LABELS).filter(([value]) => Number(value) > 0).map(([, label]) => label)
);

/** Whether a display type string (formatEventType's) is one of Gramps' own
 * event types rather than a custom one -- "Unknown" and "Custom" aren't. */
export function isStandardEventType(label: string): boolean {
  return STANDARD_EVENT_TYPES.has(label);
}

/** An Event's type as text, from the stored raw EventType struct. A custom
 * type's own name (`string`) wins over the "Custom" placeholder its value 0
 * maps to; exported because TimelineView groups and colors events by
 * exactly this string. */
export function formatEventType(json: unknown): string {
  if (!json) return "";
  const type = JSON.parse(json as string) as { string?: string; value?: number };
  if (type.string) return type.string;
  return EVENT_TYPE_LABELS[type.value ?? -1] ?? "";
}

export const EVENT_VIEW: ViewConfig = {
  key: "event",
  label: N_("Events"),
  icon: iconEvent,
  endpoint: "/api/events/query/",
  // Place title/name are read through the linked place.
  dependsOn: [{ table: "place", via: "place" }],
  // Events have no flat "name" column -- gramps_id is the stable default.
  orderBy: [{ column: "gramps_id", direction: "asc" }],
  opfsFilename: "app-cache-event.sqlite",
  wherePlaceholder: 'e.g. type == "Birth"',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, description, place, or type…"),
    // place.name.value too: with desktop's "Automate Place Format" a
    // place's stored title is empty, as in the Places list's own search.
    buildExpr: buildSimpleSearchExpr(
      ["gramps_id", "description", "place.title", "place.name.value"],
      grampsTypeSearch("type", EVENT_TYPE_VALUES, (name) => t(name)),
    ),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    {
      key: "event_type", label: N_("Type"), select: { json_path: ["type"] }, sqlType: "TEXT",
      toSql: toSqlJson, toDisplay: (json) => t(formatEventType(json)),
    },
    { key: "description", label: N_("Description"), select: "description", sqlType: "TEXT" },
    {
      // Not "birth.date"/"death.date" crossing a relationship -- an Event
      // *is* the thing with the date, so this is a direct (still
      // json_path, since date isn't a flat secondary column) select.
      key: "date", label: N_("Date"), select: { json_path: ["date"] }, sqlType: "TEXT",
      toSql: toSqlJson, toDisplay: formatGrampsDateJson, thenBy: "description",
    },
    {
      // Sorted as the Places list is: by the place's own name, then its
      // stored title.
      key: "place_title", label: N_("Place"), select: { json_path: ["place", "title"] }, sqlType: "TEXT",
      sortBy: () => ["place.name.value", "place.title"],
      toSql: (title, item) => placeTitleOrName(title, item, "place_name"),
      toDisplay: (title, row) => displayPlaceCell(title, row?.("place"), parseDateJson(row?.("date"))),
    },
    // Hidden: place_title's own fallback source -- see placeTitleOrName.
    {
      key: "place_name", label: N_("Place Name"), select: { json_path: ["place", "name"] },
      sqlType: "TEXT", hidden: true, toSql: toSqlJson,
    },
    // An Event's raw `place` *is* the target handle, so this is a flat
    // column, not a json_path -- the sibling place_title above is what
    // crosses the relationship to read a field off the target. Key has to
    // stay spelled exactly as the select for a flat column, since that's
    // the response key toRowValues reads it back under -- `as` aliasing
    // only applies to json_path entries. Hidden (see ColumnConfig.hidden):
    // it's here so MapView's time filter can match events to places by key
    // rather than by comparing display titles.
    { key: "place", label: N_("Place handle"), select: "place", sqlType: "TEXT", hidden: true },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

export const PLACE_VIEW: ViewConfig = {
  key: "place",
  label: N_("Places"),
  icon: iconPlace,
  endpoint: "/api/places/query/",
  // By the place's own name, then its stored title: with automatic titles
  // (desktop's default) the title is computed and the stored one is often
  // empty or stale, so sorting by it scattered places. The name is what a
  // computed title usually starts with; the stored title then separates
  // same-named places (it typically includes the county/state).
  orderBy: [{ column: "name.value", direction: "asc" }, { column: "title", direction: "asc" }],
  opfsFilename: "app-cache-place.sqlite",
  wherePlaceholder: 'e.g. like(title, "%, TX")',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, a place name, or a place type…"),
    // "title" alone misses every place left title-less by desktop's
    // "Automate Place Format" (see placeTitleOrName) -- name.value is the
    // field that's actually populated then.
    buildExpr: buildSimpleSearchExpr(["gramps_id", "title", "name.value"], grampsTypeSearch("place_type", PLACE_TYPE_VALUES, (name) => t(name))),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    {
      key: "title", label: N_("Title"), select: "title", sqlType: "TEXT", sortBy: "name.value",
      // The stored title, not the automatic one: it's what this view's
      // search matches (simpleSearch above), so a match always shows why it
      // matched. A place editor's title choice brings it up to date.
      toSql: (title, item) => placeTitleOrName(title, item, "name"),
    },
    { key: "lat", label: N_("Lat"), select: "lat", sqlType: "TEXT" },
    { key: "long", label: N_("Long"), select: "long", sqlType: "TEXT" },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
    // Hidden: title's own fallback source -- see placeTitleOrName. Selected
    // as the whole PlaceName object (like father_name/mother_name above
    // select the whole primary_name) since a scalar-only path isn't needed
    // anywhere else this column could be reused for.
    {
      key: "name", label: N_("Primary Name"), select: { json_path: ["name"] },
      sqlType: "TEXT", hidden: true, toSql: toSqlJson,
    },
    // Hidden: the handles of the places this one sits inside (PlaceRef.ref).
    // Gramps places are a containment hierarchy -- an event is usually
    // recorded against a specific town, not the county or country above it
    // -- so scoping a visual to a *region* has to reach its descendants or
    // it plots nothing. visualScope.ts inverts this into parent -> children
    // and walks it. One handle for almost every place, so it costs about as
    // much as `lat` does.
    {
      key: "enclosed_by", label: N_("Enclosing place handles"), select: { json_path: ["placeref_list"] },
      sqlType: "TEXT", hidden: true, toSql: toRefHandles,
    },
    // Hidden: cross-referenced against the Media cache's own `mime` column
    // in visualData.ts to find a place's attached KML files -- see
    // MapPlace.kmlMedia. Same handles-only shape as enclosed_by, for the
    // same reason.
    {
      key: "media_refs", label: N_("Media handles"), select: { json_path: ["media_list"] },
      sqlType: "TEXT", hidden: true, toSql: toRefHandles,
    },
    // Hidden: what automatic place titles (placeDisplay.ts, via
    // placeIndex.ts) need beyond `name` -- the type (populated place /
    // house number), the other names (by date and language), and the
    // enclosing places *with their dates*, which enclosed_by drops.
    // Hidden: the sort key for "name.value" (see PLACE_VIEW.orderBy).
    {
      key: "name_value", label: N_("Name"), select: { json_path: ["name", "value"] },
      sqlType: "TEXT", hidden: true,
    },
    {
      key: "place_type", label: N_("Place type"), select: { json_path: ["place_type", "value"] },
      // Comes back as "3" from the SQLite backend, 3 from Postgres.
      sqlType: "INTEGER", hidden: true, toSql: (v) => (v === null || v === undefined || v === "" ? null : Number(v)),
    },
    {
      key: "alt_names", label: N_("Alternative names"), select: { json_path: ["alt_names"] },
      sqlType: "TEXT", hidden: true, toSql: toNonEmptyJson,
    },
    {
      key: "placerefs", label: N_("Enclosing places"), select: { json_path: ["placeref_list"] },
      sqlType: "TEXT", hidden: true, toSql: toPlacerefs,
    },
    // Hidden: the places hierarchy's tag folders (placeTagFolders.ts).
    {
      key: "tag_handles", label: N_("Tag handles"), select: { json_path: ["tag_list"] },
      sqlType: "TEXT", hidden: true, toSql: toNonEmptyJson,
    },
  ],
};

export const REPOSITORY_VIEW: ViewConfig = {
  key: "repository",
  label: N_("Repositories"),
  icon: iconRepository,
  endpoint: "/api/repositories/query/",
  orderBy: [{ column: "name", direction: "asc" }],
  opfsFilename: "app-cache-repository.sqlite",
  wherePlaceholder: 'e.g. like(name, "%Library%")',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, a name, or a type…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "name"], grampsTypeSearch("type", REPOSITORY_TYPE_VALUES, (name) => t(name))),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    { key: "name", label: N_("Name"), select: "name", sqlType: "TEXT" },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

export const SOURCE_VIEW: ViewConfig = {
  key: "source",
  label: N_("Sources"),
  icon: iconSource,
  endpoint: "/api/sources/query/",
  orderBy: [{ column: "title", direction: "asc" }],
  opfsFilename: "app-cache-source.sqlite",
  wherePlaceholder: 'e.g. like(author, "%Smith%")',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, title, or author…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "title", "author"]),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    { key: "title", label: N_("Title"), select: "title", sqlType: "TEXT" },
    { key: "author", label: N_("Author"), select: "author", sqlType: "TEXT" },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

// Citation.confidence: CONF_VERY_LOW=0 .. CONF_VERY_HIGH=4, per
// gramps/gen/lib/citation.py.
export const CONFIDENCE_LABELS = ["Very Low", "Low", "Normal", "High", "Very High"] as const;
// Exported: reused by related/detailFieldDefinitions.ts to show a Citation's own
// confidence in its detail panel, not just this table column.
export function displayConfidence(value: unknown): string {
  return CONFIDENCE_LABELS[value as number] ?? String(value ?? "");
}

export const CITATION_VIEW: ViewConfig = {
  key: "citation",
  label: N_("Citations"),
  icon: iconCitation,
  endpoint: "/api/citations/query/",
  // Source title is read through the source, whose handle isn't cached
  // (adding it would force every user to refetch this table): a Source
  // change requeries the list.
  dependsOn: [{ table: "source" }],
  // Citations have no flat "name" column -- gramps_id is the stable default.
  orderBy: [{ column: "gramps_id", direction: "asc" }],
  opfsFilename: "app-cache-citation.sqlite",
  wherePlaceholder: "e.g. confidence == 4",
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, page, or source title…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "page", "source.title"]),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    {
      key: "source_title", label: N_("Source"), select: { json_path: ["source", "title"] }, sqlType: "TEXT", thenBy: "page",
    },
    { key: "page", label: N_("Page"), select: "page", sqlType: "TEXT" },
    {
      key: "date", label: N_("Date"), select: { json_path: ["date"] }, sqlType: "TEXT",
      toSql: toSqlJson, toDisplay: formatGrampsDateJson,
    },
    { key: "confidence", label: N_("Confidence"), select: "confidence", sqlType: "INTEGER", toDisplay: (value) => t(displayConfidence(value)) },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

// Same tag name as grampletMedia.ts's own GRAMPLET_TAG_NAME -- not imported
// from there (pyodidePoc/ pulls in auth/jobsApi/etc., which this file has no
// business depending on) so the literal is duplicated instead.
const GRAMPLET_TAG_NAME = "Gramplet";
// Same tag name as mapOverlays.ts's own OVERLAY_TAG_NAME -- not imported,
// as mapOverlays.ts imports this file.
const OVERLAY_TAG_NAME = "Map overlay";
// Same tag names as customRuleMedia.ts's CUSTOM_RULE_TAG_NAME,
// savedFilterMedia.ts's SAVED_FILTER_TAG_NAME and treeColumnMedia.ts's
// TREE_COLUMN_TAG_NAME -- not imported, as all three import this file.
const CUSTOM_RULE_TAG_NAME = "Custom Rule";
const SAVED_FILTER_TAG_NAME = "Saved Filter";
const TREE_COLUMN_TAG_NAME = "List Column";

/** MEDIA_VIEW's hidden 0-or-more count of `tagName` on a row, feeding
 * mediaCategory below. */
function tagCountColumn(key: string, label: string, tagName: string): ColumnConfig {
  return {
    key, label, select: `len([t for t in tags if t.name == ${JSON.stringify(tagName)}]) as ${key}`,
    sqlType: "INTEGER", hidden: true,
  };
}

/** MEDIA_VIEW's "category" column -- `mime`'s stored value (still the raw
 * MIME type, aliased through unchanged: see the column's own `select`) plus
 * `is_gramplet`'s sibling column (a `len(tags, ...)` select, 0 or more),
 * both already fetched in the same row since every column is requested
 * together. A raw mime string is precise but meaningless to read at a
 * glance in a table row; this collapses it to what the user actually cares
 * about, with a Gramplet's tag taking priority since its own mime
 * (whatever the uploaded manifest's file type is) isn't the interesting
 * fact about it. Kept in English in the cache; the column translates it. */
function mediaCategory(mime: unknown, item?: Record<string, unknown>): string {
  if (Number(item?.is_gramplet ?? 0) > 0) return N_("Gramplet");
  if (Number(item?.is_custom_rule ?? 0) > 0) return N_("Custom Rule");
  if (Number(item?.is_saved_filter ?? 0) > 0) return N_("Saved Filter");
  if (Number(item?.is_list_column ?? 0) > 0) return N_("List Column");
  const value = typeof mime === "string" ? mime : "";
  if (Number(item?.is_map_overlay ?? 0) > 0 && value === GEOJSON_MIME) return N_("Map overlay");
  // An uploaded KML/GPX/GeoJSON -- what an overlay can be made from.
  if (isMapFileMime(value)) return N_("Map file");
  if (value.startsWith("image/")) return N_("Image");
  if (value.startsWith("video/")) return N_("Video");
  if (value.startsWith("audio/")) return N_("Audio");
  return N_("Document");
}

/** Each Type mediaCategory() gives, as the GOQL that finds it -- the same
 * tests in the same order, so a search for "Image" finds what the Type
 * column calls Image. */
const MEDIA_CATEGORY_GOQL: Record<string, string> = (() => {
  const str = (value: string) => `'${value.replace(/'/g, "\\'")}'`;
  const tagged = (name: string) => `len([t for t in tags if t.name == ${str(name)}]) > 0`;
  const special = [GRAMPLET_TAG_NAME, CUSTOM_RULE_TAG_NAME, SAVED_FILTER_TAG_NAME, TREE_COLUMN_TAG_NAME];
  const plain = `len([t for t in tags if t.name in [${special.map(str).join(", ")}]]) == 0`;
  const overlay = `${tagged(OVERLAY_TAG_NAME)} and mime == ${str(GEOJSON_MIME)}`;
  const mapFile = `mime in [${MAP_FILE_MIMES.map(str).join(", ")}]`;
  const kind = (prefix: string) => `like(mime, '${prefix}/%')`;
  return {
    Gramplet: tagged(GRAMPLET_TAG_NAME),
    "Custom Rule": tagged(CUSTOM_RULE_TAG_NAME),
    "Saved Filter": tagged(SAVED_FILTER_TAG_NAME),
    "List Column": tagged(TREE_COLUMN_TAG_NAME),
    "Map overlay": `${plain} and ${overlay}`,
    "Map file": `${plain} and ${mapFile} and not (${overlay})`,
    Image: `${plain} and ${kind("image")}`,
    Video: `${plain} and ${kind("video")}`,
    Audio: `${plain} and ${kind("audio")}`,
    Document: `${plain} and not (${kind("image")} or ${kind("video")} or ${kind("audio")} or ${mapFile})`,
  };
})();

/** The Media list's plain search on its Type column: each Type the text
 * names in whole words, in English or as shown. */
export function mediaTypeSearch(text: string): string[] {
  return Object.entries(MEDIA_CATEGORY_GOQL)
    .filter(([name]) => matchesWholeWords(name, text) || matchesWholeWords(t(name), text))
    .map(([, goql]) => `(${goql})`);
}

export const MEDIA_VIEW: ViewConfig = {
  key: "media",
  label: N_("Media"),
  icon: iconMedia,
  table: "media",
  endpoint: "/api/media/query/",
  // "desc" is a reserved SQL word (Media.desc) -- the server quotes it
  // automatically wherever it's interpolated (select/where/order_by), see
  // query.py's _quote_column(); nothing special needed client-side.
  orderBy: [{ column: "desc", direction: "asc" }],
  opfsFilename: "app-cache-media.sqlite",
  wherePlaceholder: 'e.g. like(mime, "image/%")',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, description, filename, or type…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "desc", "path"], mediaTypeSearch),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    { key: "desc", label: N_("Description"), select: "desc", sqlType: "TEXT" },
    { key: "path", label: N_("Path"), select: "path", sqlType: "TEXT" },
    // The folder the file shows in under the list's folders mode
    // (MediaFolders.tsx, mediaFolderPath.ts): its "Folder" attribute, else
    // the folder part of `path`. Fetched as the whole attribute_list (a
    // GOQL select can't pick one attribute out of a list) and reduced to
    // the folder before it's cached. Not sortable: worked out here, so
    // there's nothing on the server to sort by.
    {
      key: "folder", label: N_("Folder"), select: "attribute_list as folder", sqlType: "TEXT",
      toSql: (attributeList, item) => effectiveFolder(attributeList, item?.path),
      sortBy: null, defaultHidden: true,
    },
    // Hidden: kept as the raw MIME type -- visualData.ts's readColumns(["handle",
    // "mime"]) reads this column by name to find a place's attached KML
    // files, so its stored value can't become the category text below.
    { key: "mime", label: N_("MIME type"), select: "mime", sqlType: "TEXT", hidden: true },
    // Hidden: 0 or more, feeding mediaCategory's "Gramplet" case below --
    // see grampletMedia.ts's own `any(t.name == 'Gramplet' for t in tags)`
    // for the same tag-based detection used elsewhere.
    {
      key: "is_gramplet", label: N_("Is Gramplet"),
      select: `len([t for t in tags if t.name == ${JSON.stringify(GRAMPLET_TAG_NAME)}]) as is_gramplet`,
      sqlType: "INTEGER", hidden: true,
    },
    // Hidden: same shape as is_gramplet, for mapOverlays.ts's overlay tag --
    // read by mediaCategory below and by visualData.ts to find a place's
    // overlays.
    {
      key: "is_map_overlay", label: N_("Is map overlay"),
      select: `len([t for t in tags if t.name == ${JSON.stringify(OVERLAY_TAG_NAME)}]) as is_map_overlay`,
      sqlType: "INTEGER", hidden: true,
    },
    // Hidden: the app's other tagged JSON records, so the Type column
    // names them instead of calling them all "Document".
    tagCountColumn("is_custom_rule", "Is Custom Rule", CUSTOM_RULE_TAG_NAME),
    tagCountColumn("is_saved_filter", "Is Saved Filter", SAVED_FILTER_TAG_NAME),
    tagCountColumn("is_list_column", "Is List Column", TREE_COLUMN_TAG_NAME),
    // Hidden: 0 or more -- a report or export kept as Media (the Output
    // list, GENERATED_VIEW below), for the folders mode's System folder.
    {
      key: "is_output", label: N_("Is report or export"),
      select: "len([t for t in tags if t.name in ['report', 'export']]) as is_output",
      sqlType: "INTEGER", hidden: true,
    },
    // The MIME type column, but shown as what it means to the user
    // (Image/Map overlay/Document/...) rather than the raw string --
    // mediaCategory reads the sibling `mime`/`is_gramplet` columns above via
    // `item` (both already fetched in the same row). `select` re-fetches
    // `mime` under this column's own key via a json_path (a duplicate
    // response key across columns is rejected server-side, so it can't just
    // reuse "mime") -- deliberately *not* a plain string select ("mime as
    // category"): a string-select column sorts by sending it verbatim as
    // order_by, which a bare column name like "mime" would tolerate but an
    // aliased expression doesn't parse as. Not sortable: there's no
    // server-side column to sort a *computed* category by, and sorting by
    // the raw MIME type would scatter one category (Document:
    // application/pdf, text/plain) across the list.
    {
      key: "category", label: N_("Type"), select: { json_path: ["mime"] }, sqlType: "TEXT",
      toSql: mediaCategory, toDisplay: (category) => t(String(category ?? "")), sortBy: null,
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

// Reports & exports are stored as ordinary Media objects, tagged "report"
// or "export" at creation time (see store/jobsPromote.ts) -- this view is
// just MEDIA_VIEW's endpoint/table with a fixed tag filter standing in for
// a dedicated "generated output" object type. Report-vs-export isn't its
// own column: jobsPromote.ts already encodes it as a "Report — "/"Export — "
// prefix on `desc`, which is simpler than a computed/tag-derived column for
// two possible values.
export const GENERATED_VIEW: ViewConfig = {
  key: "generated",
  label: N_("Output"),
  icon: iconReports,
  table: "media",
  endpoint: "/api/media/query/",
  baseFilter: "any(t.name == 'report' for t in tags) or any(t.name == 'export' for t in tags)",
  // Sidebar.tsx draws a divider above this view -- it's not another
  // user-authored object type like the rest of VIEWS, but a fixed-filter
  // window onto generated reports/exports, so it reads as visually
  // separate from the list above it.
  sidebarSeparatorBefore: true,
  orderBy: [{ column: "change", direction: "desc" }],
  opfsFilename: "app-cache-generated.sqlite",
  wherePlaceholder: 'e.g. like(desc, "%Descendant%")',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, or a description…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "desc"]),
  },
  columns: [
    // hidden: true -- still selected/cached/searchable (this view's own
    // simpleSearch above still matches against it), just not worth a
    // column of its own: a generated report/export is identified by its
    // description, not a Gramps ID no one assigned it for any reason of
    // their own.
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", hidden: true },
    { key: "desc", label: N_("Description"), select: "desc", sqlType: "TEXT" },
    { key: "mime", label: N_("MIME type"), select: "mime", sqlType: "TEXT" },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle },
  ],
};

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// The .../query/ endpoint's json_path resolver (confirmed against a live
// server) auto-decodes a string value into a nested object when that
// string's own content happens to itself parse as JSON, instead of
// returning it as the literal string every single-object GET route
// always does. A story note's text.string always triggers this (a
// StorySpec is deliberately stored as JSON there -- see storyBuilder.ts),
// but any Note/message whose free-typed content happens to parse as JSON
// would too. Every column below that selects a StyledText's `.string` --
// TOPICS_VIEW's "title", STORY_VIEW's "title", NOTE_VIEW's own
// "text" -- needs this: without it, an already-decoded object reaches
// toRowValues() (sql.ts) with no toSql to flatten it back to a string, and
// a local TEXT column can't bind an object (this is what broke Home's
// Recently Changed list once a story note became one of the most recently
// changed Notes). Reflattens to an equivalent JSON string either way, so
// each column's own toDisplay parses it the same regardless of which
// shape the response actually arrived in.
function styledTextToSql(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") return JSON.stringify(raw);
  return null;
}

// A topic note's text.string is a JSON-stringified TopicSpec
// ({title, description?} -- see topicsApi.ts's TopicSpec/parseTopicSpec).
// Its title column reads out just the spec's own title via storyTitle()
// below (defined before use -- function declarations hoist -- same helper
// STORY_VIEW's own "title" column and NOTE_VIEW's fallback display use, for
// the same reason: an older/foreign note that happens to carry the "topic"
// type but isn't valid JSON shouldn't break the row, just fall back to its
// raw truncated text).
//
// Gramps Connect topics: standalone Notes (never attached to another
// object's note_list themselves -- see topicsApi.ts's module doc comment)
// whose Note.type is set to "topic" at creation. One Topic replaces the old
// board-messages/per-object-messages/direct-messages trio: a chat with a
// title anyone can post in and optionally link to research objects (Person,
// Source, Citation, ...) via the ordinary note_list/backlinks mechanism
// (see RelatedPanel.tsx's "topics" branch). `table: "note"` puts this store
// in the same live-sync bucket as NOTE_VIEW/STORY_VIEW, so all three get
// notified off one getViewStoresForTable("note") lookup.
export const TOPICS_VIEW: ViewConfig = {
  // The key is both the URL segment (#/topics/<handle>, see hash.ts) and,
  // spliced unquoted into raw SQL by viewStore.ts (`SELECT ... FROM
  // ${this.view.key}`), the local cache's table name -- so it has to stay a
  // bare identifier.
  key: "topics",
  label: N_("Discussions"),
  icon: iconChat,
  table: "note",
  endpoint: "/api/notes/query/",
  baseFilter: "type == 'topic'",
  // No separator of its own -- GENERATED_VIEW's divider already opens this
  // "not an ordinary object type" group in the sidebar; Topics just
  // continues it rather than starting a second one.
  orderBy: [{ column: "change", direction: "desc" }],
  opfsFilename: "app-cache-topics.sqlite",
  wherePlaceholder: 'e.g. "Smith family" in text.string',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, or a discussion title…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "text.string"]),
  },
  columns: [
    // hidden: true -- still selected/cached/searchable (this view's own
    // simpleSearch above still matches against it), just not worth a
    // column of its own: a discussion is identified by its title, not a
    // Gramps ID no one assigned it for any reason of their own.
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", hidden: true },
    {
      key: "title", label: N_("Title"), select: { json_path: ["text", "string"] }, sqlType: "TEXT",
      // Not sortable: the stored text is a JSON spec, and the title is
      // only one of its fields.
      toSql: styledTextToSql, toDisplay: storyTitle, sortBy: null,
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle },
  ],
};

// A story (or topic) note's text.string is a JSON-stringified spec object
// (StorySpec/TopicSpec), not free text -- this reads out just the spec's
// own title. Falls back to the raw (truncated) text on parse failure --
// summary.ts's "story"/"topics" cases do the same, for the same reason: an
// older/foreign note that happens to carry the "story"/"topic" type but
// isn't valid JSON shouldn't break the row, just look like a plain note.
// Also reused by NOTE_VIEW's own "text" column below (a defensive fallback
// there, not the common case) and by TOPICS_VIEW above. Its own toSql is
// styledTextToSql (see above truncate()) -- the same query-endpoint quirk
// that function exists for.
function storyTitle(json: unknown): string {
  const raw = (json as string | null) ?? "";
  try {
    const spec = JSON.parse(raw) as { title?: string };
    if (spec.title) return spec.title;
  } catch {
    // fall through to the raw-text fallback below
  }
  return truncate(raw, 80);
}

// Gramps Connect stories: standalone Notes (attached to the person they
// were generated from via the normal note_list mechanism, same as a
// Topic-link Note) whose Note.type is set to "story" at creation (see
// storyApi.ts's STORY_TYPE/createStoryNote). Same fixed-type-filter trick
// as TOPICS_VIEW, applied to "story" instead of "topic" -- but with its own
// columns (see storyTitle above) and its own opfsFilename: sharing
// TOPICS_VIEW's local cache table would corrupt both.
export const STORY_VIEW: ViewConfig = {
  key: "story",
  label: N_("Stories"),
  icon: iconStory,
  table: "note",
  endpoint: "/api/notes/query/",
  baseFilter: "type == 'story'",
  // Continues the same "not an ordinary object type" sidebar group
  // GENERATED_VIEW/TOPICS_VIEW opened -- no separator of its own.
  orderBy: [{ column: "change", direction: "desc" }],
  opfsFilename: "app-cache-story.sqlite",
  wherePlaceholder: 'e.g. "wedding" in text.string',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, or a story title…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "text.string"]),
  },
  columns: [
    // hidden: true -- still selected/cached/searchable (this view's own
    // simpleSearch above still matches against it), just not worth a
    // column of its own: a story is identified by its title, not a Gramps
    // ID no one assigned it for any reason of their own.
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", hidden: true },
    {
      key: "title", label: N_("Title"), select: { json_path: ["text", "string"] }, sqlType: "TEXT",
      // Not sortable: the stored text is a JSON spec, and the title is
      // only one of its fields.
      toSql: styledTextToSql, toDisplay: storyTitle, sortBy: null,
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle },
  ],
};

// Articles: ordinary Source objects (title/author are already real Source
// fields, nothing added) tagged "Article" at creation (see blogApi.ts's
// createBlogPost), with the body as a separate Note attached via the normal
// note_list mechanism -- same "existing object type under a fixed tag
// filter" trick as GENERATED_VIEW above, just tag-based like that one
// instead of type-based like TOPICS_VIEW/STORY_VIEW. A blog post is an
// article that is also tagged "Blog" (its "Show in the blog" box): the list
// holds both, the Blog column says which are published, and the Home page
// shows only those. Posts written before articles existed carry just "Blog", and ones made
// while they were called reports carry "Report": both still listed.
// Ported from gramps-web's own blog feature (GrampsjsViewBlog.js).
export const BLOG_TAG = "Blog";
export const ARTICLE_TAG = "Article";
/** What articles were tagged while they were called reports -- still listed. */
export const LEGACY_REPORT_TAG = "Report";
/** What the Home page's Blog section lists: only the published ones. */
export const BLOG_PUBLISHED_FILTER = `any(t.name == '${BLOG_TAG}' for t in tags)`;

export const BLOG_VIEW: ViewConfig = {
  key: "blog",
  label: N_("Articles"),
  icon: iconBlog,
  table: "source",
  endpoint: "/api/sources/query/",
  // Two separate any()s, the form the Output list's own filter uses.
  baseFilter: [BLOG_TAG, ARTICLE_TAG, LEGACY_REPORT_TAG].map((tag) => `any(t.name == '${tag}' for t in tags)`).join(" or "),
  // Continues the same "not an ordinary object type" sidebar group
  // GENERATED_VIEW/TOPICS_VIEW/STORY_VIEW opened -- no separator of its own.
  orderBy: [{ column: "change", direction: "desc" }],
  opfsFilename: "app-cache-blog.sqlite",
  wherePlaceholder: 'e.g. like(author, "%Smith%")',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, title, or author…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "title", "author"]),
  },
  columns: [
    // hidden: true -- still selected/cached/searchable (this view's own
    // simpleSearch above still matches against it), just not worth a
    // column of its own: a blog post is identified by its title, not a
    // Gramps ID no one assigned it for any reason of their own.
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", hidden: true },
    { key: "title", label: N_("Title"), select: "title", sqlType: "TEXT" },
    { key: "author", label: N_("Author"), select: "author", sqlType: "TEXT" },
    {
      // Tagged "Blog": shown in the blog (the Home page's Blog section).
      key: "published", label: N_("In the blog"),
      select: `len([t for t in tags if t.name == ${JSON.stringify(BLOG_TAG)}]) as published`,
      // Not sortable: a count of tags worked out per row, not a stored field.
      sqlType: "INTEGER", sortBy: null, toDisplay: (value) => (Number(value) > 0 ? "✓" : ""),
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle },
  ],
};

// Evidence Board case files (EVIDENCE_BOARD_PLAN.md, Phase 2): standalone
// Notes of the custom type "Case File" whose text is the board's JSON
// (store/board/caseFile.ts). Same fixed-type-filter trick as STORY_VIEW
// (comparing a type with its name needs GOQL 0.5.20+). Columns read single
// fields out of the JSON as each row is cached -- deliberately lenient, as
// the board's own parseCaseFile() is, and kept here rather than importing
// the board modules into this widely imported file.
export const CASE_FILE_NOTE_TYPE = "Case File";

function caseFileJson(raw: unknown): Record<string, unknown> {
  const text = styledTextToSql(raw) ?? "";
  try {
    const data = JSON.parse(text) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const caseFileText = (field: string) => (raw: unknown): string => {
  const value = caseFileJson(raw)[field];
  return typeof value === "string" ? value : "";
};

/** A case's status as the list shows it (caseFile.ts's CaseStatus). */
export const CASE_STATUS_LABELS: Record<string, string> = { open: N_("Open"), cold: N_("Cold case"), closed: N_("Closed") };

export const CASE_FILE_VIEW: ViewConfig = {
  key: "casefile",
  label: N_("Case Files"),
  icon: iconCaseBoard,
  table: "note",
  endpoint: "/api/notes/query/",
  baseFilter: `type == '${CASE_FILE_NOTE_TYPE}'`,
  orderBy: [{ column: "change", direction: "desc" }],
  opfsFilename: "app-cache-casefile.sqlite",
  wherePlaceholder: 'e.g. "Carter" in text.string',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, or words from a case…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "text.string"]),
  },
  columns: [
    // Hidden like the Stories view's: a case is known by its name.
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", hidden: true },
    // Not sortable: each value is one field of the stored JSON.
    { key: "name", label: N_("Name"), select: { json_path: ["text", "string"] }, sqlType: "TEXT", toSql: (raw) => caseFileText("name")(raw) || "(case file)", toDisplay: (name) => (name === "(case file)" ? t("(case file)") : String(name ?? "")), sortBy: null },
    { key: "question", label: N_("Question"), select: { json_path: ["text", "string"] }, sqlType: "TEXT", toSql: caseFileText("question"), sortBy: null },
    {
      // Case files from before cases had a status are open.
      key: "status", label: N_("Status"), select: { json_path: ["text", "string"] }, sqlType: "TEXT", sortBy: null,
      toSql: (raw) => {
        const status = caseFileText("status")(raw);
        return status in CASE_STATUS_LABELS ? status : "open";
      },
      toDisplay: (value) => t(CASE_STATUS_LABELS[String(value)] ?? CASE_STATUS_LABELS.open),
    },
    {
      key: "cards", label: N_("Cards"), select: { json_path: ["text", "string"] }, sqlType: "INTEGER", sortBy: null,
      toSql: (raw) => {
        const cards = caseFileJson(raw).cards;
        return Array.isArray(cards) ? cards.length : 0;
      },
    },
    { key: "started_by", label: N_("Started by"), select: { json_path: ["text", "string"] }, sqlType: "TEXT", toSql: caseFileText("startedBy"), sortBy: null },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle },
  ],
};

// One topic's chat posts: standalone Notes (never attached to any object's
// note_list, and -- unlike TOPICS_VIEW/STORY_VIEW -- never added to the
// VIEWS array below) whose Note.type is set to "topic-message" at creation
// (see topicsApi.ts's TOPIC_MESSAGE_TYPE). Deliberately kept out of VIEWS,
// same reasoning the old DM_VIEW had: registry.ts only wires a ViewConfig
// into the sidebar/OPFS cache/live-sync fanout/RefListField's "attach an
// existing note" picker when it appears there, and a topic-message has no
// business surfacing in any of those -- topicsApi.ts reads this view with
// fetchPage() directly (same ad hoc, no-ViewStore shape this used to use
// for DM_VIEW), which works on any ViewConfig value whether or not it's
// registered. The topic it's addressed to is encoded on Note.text's own
// first line (topicText.ts) rather than a tag, both to avoid a new Tag per
// topic cluttering the shared Tags view, and because it rides along in the
// same text.string json_path column this view's own "Message" column
// already selects -- no per-row detail GET needed to resolve it, unlike a
// tag would.
export const TOPIC_MESSAGES_VIEW: ViewConfig = {
  key: "topic-message",
  label: N_("Discussion messages"),
  icon: iconChat,
  table: "note",
  endpoint: "/api/notes/query/",
  baseFilter: "type == 'topic-message'",
  orderBy: [{ column: "change", direction: "desc" }],
  opfsFilename: "app-cache-topic-message.sqlite",
  // Never actually shown -- TOPIC_MESSAGES_VIEW has no FilterBar (it's
  // never in VIEWS, so no sidebar list ever mounts one) -- set only because
  // ViewConfig requires it.
  wherePlaceholder: "",
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    {
      key: "text", label: N_("Message"), select: { json_path: ["text", "string"] }, sqlType: "TEXT",
      toSql: styledTextToSql,
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle },
  ],
};

export const NOTE_VIEW: ViewConfig = {
  key: "note",
  label: N_("Notes"),
  icon: iconNotes,
  endpoint: "/api/notes/query/",
  // Topics and stories are each their own typed-Note-under-a-fixed-filter
  // view (TOPICS_VIEW/STORY_VIEW above), with their own icon, listing,
  // and RelatedPanel treatment -- excluded here so they don't *also* show
  // up a second time in the plain Notes list (or its "Add a note" picker,
  // RefListField.tsx, which shares this same ViewConfig), unlabeled and
  // unstyled as generic notes. homeStats.ts's fetchRecentlyChanged/
  // fetchRecentTopics both read this same baseFilter through
  // combinedFilter(), so this one exclusion covers Home's own lists too.
  // Topic-message notes (TOPIC_MESSAGES_VIEW above) are excluded the same
  // way, even though that ViewConfig itself is never in VIEWS -- this
  // NOTE_VIEW is.
  baseFilter: "type not in ['topic', 'story', 'topic-message', 'Case File']",
  // Notes have no flat "name" column -- gramps_id is the stable default.
  orderBy: [{ column: "gramps_id", direction: "asc" }],
  opfsFilename: "app-cache-note.sqlite",
  wherePlaceholder: 'e.g. "TODO" in text.string',
  simpleSearch: {
    placeholder: N_("Enter a Gramps ID, note text, or a type…"),
    buildExpr: buildSimpleSearchExpr(["gramps_id", "text.string"], grampsTypeSearch("type", NOTE_TYPE_VALUES, (name) => t(name))),
  },
  columns: [
    { key: "gramps_id", label: N_("Gramps ID"), select: "gramps_id", sqlType: "TEXT", defaultHidden: true },
    {
      // Note.text is a StyledText struct (formatting spans + the plain
      // string); .string is the plain text. Notes can run long, so this
      // is truncated for the table -- the full text still round-trips
      // through local SQLite, only the *display* is cut. toSql is
      // styledTextToSql (see above truncate()) -- this view's own
      // baseFilter keeps story notes (their text.string is JSON, see
      // STORY_VIEW above) out of the ordinary run, but that same
      // query-endpoint quirk could in principle still hit a plain note
      // whose free-typed content happens to itself parse as JSON, so this
      // stays defensive rather than assuming every row here is prose.
      // toDisplay reuses storyTitle (defined below, before STORY_VIEW) for
      // the same reason -- a stray JSON-shaped note (or one written before
      // the "story" tag existed) shows its own title instead of raw JSON;
      // an ordinary note's plain text falls through unchanged, since it
      // never parses as JSON with a `title` field.
      key: "text", label: N_("Text"), select: { json_path: ["text", "string"] }, sqlType: "TEXT",
      toSql: styledTextToSql, toDisplay: (v) => storyTitle(v),
    },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

// Tag.color as a small swatch instead of the raw (16-bit-per-channel, see
// gtkColorToCss) hex string -- the table cell's title attribute (toTitle
// below) still surfaces the hex value on hover for anyone who wants it.
function colorSwatch(sqlColor: unknown): ReactNode {
  const css = gtkColorToCss(sqlColor as string | undefined);
  if (!css) return "";
  return createElement("span", {
    style: {
      display: "inline-block",
      width: 14,
      height: 14,
      background: css,
      border: "1px solid var(--mantine-color-default-border)",
    },
  });
}

/** The `ViewConfig` whose `/query/` endpoint a GOQL namespace resolves
 * against -- gqlFilterPresets.ts's `namespaceForViewKey()` in reverse.
 * Used by customRuleMedia.ts's validateWhereExpr() to check a Custom
 * Rule's raw expression against the right endpoint regardless of which
 * view happens to currently be open (a namespace, not a specific view
 * instance, is what actually determines validity). Tag is deliberately
 * absent -- GqlFilterNamespace never includes it (Tags get no Filters
 * button), so there's no case for it here either. */
const VIEW_BY_NAMESPACE: Record<GqlFilterNamespace, ViewConfig> = {
  Person: PERSON_VIEW,
  Family: FAMILY_VIEW,
  Event: EVENT_VIEW,
  Place: PLACE_VIEW,
  Repository: REPOSITORY_VIEW,
  Source: SOURCE_VIEW,
  Citation: CITATION_VIEW,
  Media: MEDIA_VIEW,
  Note: NOTE_VIEW,
};

export function viewForNamespace(namespace: GqlFilterNamespace): ViewConfig {
  return VIEW_BY_NAMESPACE[namespace];
}

export const TAG_VIEW: ViewConfig = {
  key: "tag",
  label: N_("Tags"),
  icon: iconTag,
  endpoint: "/api/tags/query/",
  // Tag is the one type with no gramps_id at all (see gramps/gen/lib/tag.py).
  orderBy: [{ column: "name", direction: "asc" }],
  opfsFilename: "app-cache-tag.sqlite",
  wherePlaceholder: 'e.g. like(name, "%todo%")',
  // No gramps_id field to fall back on -- see the comment above.
  simpleSearch: {
    placeholder: N_("Enter a tag name…"),
    buildExpr: buildSimpleSearchExpr(["name"]),
  },
  columns: [
    { key: "name", label: N_("Name"), select: "name", sqlType: "TEXT" },
    {
      key: "color", label: N_("Color"), select: "color", sqlType: "TEXT",
      toDisplay: colorSwatch, toTitle: (v) => (v == null ? "" : String(v)),
    },
    { key: "priority", label: N_("Order priority"), select: "priority", sqlType: "INTEGER" },
    { key: "change", label: N_("Last changed"), select: "change", sqlType: "INTEGER", toDisplay: formatChange, toTitle: formatChangeTitle, defaultHidden: true },
  ],
};

export const VIEWS: ViewConfig[] = [
  PERSON_VIEW, FAMILY_VIEW, EVENT_VIEW, PLACE_VIEW, REPOSITORY_VIEW,
  SOURCE_VIEW, CITATION_VIEW, MEDIA_VIEW, NOTE_VIEW, TAG_VIEW, GENERATED_VIEW,
  TOPICS_VIEW, STORY_VIEW, BLOG_VIEW, CASE_FILE_VIEW,
];
