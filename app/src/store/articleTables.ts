// What an article's table written as code shows (tableCode.ts): the records
// a saved filter or condition finds, in the columns the author picked. Read
// from the tree when the article is shown or turned into a PDF, by the same
// rules and columns as the lists, so it is always current and each reader
// gets only the rows the server lets them see.
import { getToken } from "../auth/auth";
import { N_, t } from "../i18n/i18n";
import { fetchPage } from "./api";
import { findBuiltinSavedFilter } from "./builtinSavedFilters";
import { loadChartFilters, type ChartFilter } from "./chartFilters";
import { builtinColumns, columnExpression, customColumnConfig, getTreeColumns, layoutColumns } from "./columnSettings";
import { goqlNamespaceForEndpoint, resolveGoqlPath } from "./goqlCompletion";
import { expandColumnRefs } from "./goqlColumnRefs";
import { TABLE_LISTS, parseTableCode, type TableCell } from "./tableCode";
import { refreshTreeColumns } from "./treeColumnMedia";
import { namespaceForViewKey } from "../data/gqlFilterPresets";
import { VIEWS, type ColumnConfig, type ViewConfig } from "./views";

/** The lists a table can be made from: those with filters of their own. */
export const TABLE_VIEWS: readonly ViewConfig[] = VIEWS.filter((v) => v.key in TABLE_LISTS);

export interface TableRow {
  handle: string;
  private: boolean;
  /** `private`: read from, or through, something marked private. */
  cells: { text: string; private: boolean }[];
}

export interface ArticleTable {
  /** The list its rows open in ("person"). */
  view: string;
  columns: string[];
  /** Which columns open the row's record. */
  linked: number[];
  rows: TableRow[];
  /** All the filter finds, however many rows are shown. */
  total: number;
  /** How many of those are marked private. */
  privateTotal: number;
}

/** The columns an author can pick: the list's own, and the ones shared with
 * the tree. One kept in a browser isn't there for other readers. */
export function tableColumns(view: ViewConfig): ColumnConfig[] {
  return [...builtinColumns(view).filter((c) => !c.hidden), ...getTreeColumns(view.key).map(customColumnConfig)];
}

/** What the author's own list shows, less what readers wouldn't have. */
export function defaultTableColumns(view: ViewConfig): string[] {
  const known = new Set(tableColumns(view).map((c) => c.key));
  const shown = layoutColumns(view).map(({ column }) => column.key).filter((key) => known.has(key));
  return shown.length ? shown : tableColumns(view).filter((c) => !c.defaultHidden).map((c) => c.key);
}

export function columnLabel(column: ColumnConfig): string {
  return column.literalLabel ? column.label : t(column.label);
}

const PATH_RE = /^[A-Za-z_]\w*(?:\[\d+\])*(?:\.[A-Za-z_]\w*(?:\[\d+\])*)*$/;

/** What tells whether `column`'s value comes from something private: the
 * `private` of each record and part on the way to it (`birth.place.title`:
 * the birth and its place). Null when that can't be told, as for a search
 * through a list; a plain count is safe. */
export function privacyPaths(namespace: string, column: ColumnConfig): string[] | null {
  const expr = columnExpression(column).trim();
  if (/^len\([\w.]+\)$/.test(expr)) return [];
  if (!PATH_RE.test(expr)) return null;
  const segments = expr.split(".");
  return segments.flatMap((_, i) => {
    const path = segments.slice(0, i + 1).join(".");
    const found = resolveGoqlPath(namespace, path);
    const has = found?.kind === "record"
      ? resolveGoqlPath(namespace, `${path}.private`) !== null
      : found?.kind === "field" && !!found.node.fields?.private;
    return has ? [`${path}.private`] : [];
  });
}

/** What stands for a whole record: the list columns that name it. */
const RECORD_COLUMNS: Record<string, { keys: string[]; joiner: string; title?: string }> = {
  person: { keys: ["primary_name"], joiner: "" },
  family: { keys: ["father_name", "mother_name"], joiner: " & ", title: N_("Family") },
  event: { keys: ["event_type", "date"], joiner: ": ", title: N_("Event") },
  place: { keys: ["title"], joiner: "" },
  repository: { keys: ["name"], joiner: "" },
  source: { keys: ["title"], joiner: "" },
  citation: { keys: ["source_title", "page"], joiner: ", ", title: N_("Citation") },
  media: { keys: ["desc"], joiner: "" },
  note: { keys: ["text"], joiner: "" },
};

/** The picked columns as a table's code writes them: the one naming the
 * record as the record itself, a plain path as it is, and anything else by
 * the column's title, untranslated so every reader's app knows it. */
export function cellsForColumns(view: ViewConfig, keys: string[]): TableCell[] {
  const record = RECORD_COLUMNS[view.key];
  const known = new Map(tableColumns(view).map((c) => [c.key, c]));
  return keys.flatMap((key): TableCell[] => {
    const column = known.get(key);
    if (!column) return [];
    if (record.keys.length === 1 && key === record.keys[0]) return [{ kind: "record" }];
    const expr = columnExpression(column).trim();
    return [PATH_RE.test(expr) ? { kind: "expr", expr } : { kind: "column", name: column.label }];
  });
}

/** The name a table's code gives a saved filter: a built-in one's in
 * English, so every reader's app knows it. */
export function filterCodeName(filter: ChartFilter): string {
  return filter.handle ? filter.name : findBuiltinSavedFilter(filter.id)?.name ?? filter.name;
}

/** The list columns each cell is made from, and its heading. A path the
 * list has a column for is shown the way that column is. */
function resolveCell(view: ViewConfig, cell: TableCell, index: number): { columns: ColumnConfig[]; joiner: string; title: string } {
  const all = tableColumns(view);
  if (cell.kind === "record") {
    const { keys, joiner, title } = RECORD_COLUMNS[view.key];
    const columns = keys.flatMap((key) => all.find((c) => c.key === key) ?? []);
    return { columns, joiner, title: title ? t(title) : columnLabel(columns[0]) };
  }
  if (cell.kind === "column") {
    const name = cell.name.trim().toLowerCase();
    const column = all.find((c) => [c.label, columnLabel(c), c.key].some((n) => n.toLowerCase() === name));
    if (!column) throw new Error(t("The {list} list has no column named `{name}`.").replace("{list}", t(view.label)).replace("{name}", cell.name));
    return { columns: [column], joiner: "", title: columnLabel(column) };
  }
  const column = all.find((c) => columnExpression(c).trim() === cell.expr) ?? customColumnConfig({ id: `goql_cell${index}`, expr: cell.expr });
  return { columns: [column], joiner: "", title: columnLabel(column) };
}

/** The table's rows as they are now. Throws a TableCodeError for code that
 * can't be read, and otherwise an error saying why there's no table. */
export async function fetchArticleTable(token: string, code: string): Promise<ArticleTable> {
  const table = parseTableCode(code);
  const view = TABLE_VIEWS.find((v) => v.key === table.view)!;
  const [filters] = await Promise.all([
    table.filter === undefined ? [] : loadChartFilters(token, namespaceForViewKey(view.key)!),
    // A column someone shared since this browser last looked.
    table.cells.some((c) => c.kind === "column") ? refreshTreeColumns().catch(() => undefined) : undefined,
  ]);
  let where = table.where ?? null;
  if (table.filter !== undefined) {
    const name = table.filter.trim().toLowerCase();
    const filter = filters.find((f) => f.name.trim().toLowerCase() === name) ?? filters.find((f) => filterCodeName(f).toLowerCase() === name);
    if (!filter) throw new Error(t('There is no saved filter named "{name}".').replace("{name}", table.filter));
    if (!filter.whereExpr) throw new Error(filter.error ?? "");
    where = filter.whereExpr;
  }
  if (where) where = expandColumnRefs(where, view.key);

  const cells = table.cells.map((cell, i) => resolveCell(view, cell, i));
  const namespace = goqlNamespaceForEndpoint(view.endpoint) ?? "";
  const privacy = new Map(cells.flatMap((c) => c.columns).map((c) => [c.key, privacyPaths(namespace, c)]));
  const flags = [...new Set(["private", ...[...privacy.values()].flatMap((paths) => paths ?? [])])];
  const flagColumns = flags.map((path, i): ColumnConfig => ({ key: `priv_${i}`, label: "", select: { goql: path }, sqlType: "TEXT" }));
  // A cell may need the list's other values (a place's title its handle).
  const own = builtinColumns(view);
  const selected = [...own, ...new Set(cells.flatMap((c) => c.columns).filter((c) => !own.includes(c))), ...flagColumns];

  const { page, totalCount } = await fetchPage(view, token, null, true, where, table.order.length ? table.order : undefined, table.rows, selected);
  const total = totalCount ?? page.items.length;
  const rows = page.items.map((item): TableRow => {
    const stored = new Map<string, unknown>([["handle", item.handle]]);
    for (const c of selected) stored.set(c.key, c.toSql ? c.toSql(item[c.key], item) : item[c.key] ?? null);
    const isPrivate = (path: string) => Boolean(item[`priv_${flags.indexOf(path)}`]);
    const textOf = (c: ColumnConfig) => {
      const value = stored.get(c.key);
      const shown = c.toDisplay ? c.toDisplay(value, (key) => stored.get(key)) : value;
      return typeof shown === "string" || typeof shown === "number" ? String(shown) : "";
    };
    return {
      handle: item.handle,
      private: isPrivate("private"),
      cells: cells.map(({ columns, joiner }) => ({
        text: columns.map(textOf).filter(Boolean).join(joiner),
        private: columns.some((c) => privacy.get(c.key)?.some(isPrivate) ?? true),
      })),
    };
  });
  let privateTotal = rows.filter((r) => r.private).length;
  if (total > rows.length) {
    const privateWhere = where ? `(${where}) and private == True` : "private == True";
    privateTotal = (await fetchPage(view, token, null, true, privateWhere, undefined, 1, [])).totalCount ?? privateTotal;
  }
  const linked = table.cells.flatMap((c, i) => (c.kind === "record" ? [i] : []));
  return { view: view.key, columns: cells.map((c, i) => table.titles?.[i] ?? c.title), linked: linked.length ? linked : [0], rows, total, privateTotal };
}

export async function fetchArticleTableNow(code: string): Promise<ArticleTable> {
  return fetchArticleTable(await getToken(), code);
}

/** A table without its private rows, and with cells that come from
 * something private left empty. */
export function publicTable(table: ArticleTable): ArticleTable {
  return {
    ...table,
    rows: table.rows.filter((r) => !r.private).map((r) => ({ ...r, cells: r.cells.map((c) => (c.private ? { ...c, text: "" } : c)) })),
    total: table.total - table.privateTotal,
    privateTotal: 0,
  };
}

/** The line under the table, or "" when it shows everything. */
export function tableNote(table: ArticleTable): string {
  if (!table.total) return t("Nothing matches.");
  if (table.rows.length >= table.total) return "";
  return t("showing the first {shown} of {total}").replace("{shown}", String(table.rows.length)).replace("{total}", String(table.total));
}
