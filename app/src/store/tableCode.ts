// The code of an article's table:
//
//   for person in people(saved_filter("Born in Dornbach"), limit=25):
//       row(person, person.birth.date, person.death.date)
//
// The same words a Gramplet uses (people(), row(), set_column_titles()),
// but it is only read, never run: it says which query to make, and nothing
// here can do anything else.
import { splitTopLevel, unquote } from "./codeText";
import type { OrderBy } from "./views";

export const TABLE_LANGUAGE = "table";
/** What the Insert menu starts with. */
export const TABLE_ROWS = 25;
/** Without a limit, as people() has it in a Gramplet. */
const DEFAULT_ROWS = 50;
/** Enough for a long list, and still quick to draw and print. */
export const TABLE_MAX_ROWS = 500;

/** Each list's function and the name its records usually go by. */
export const TABLE_LISTS: Record<string, { list: string; item: string }> = {
  person: { list: "people", item: "person" },
  family: { list: "families", item: "family" },
  event: { list: "events", item: "event" },
  place: { list: "places", item: "place" },
  repository: { list: "repositories", item: "repository" },
  source: { list: "sources", item: "source" },
  citation: { list: "citations", item: "citation" },
  media: { list: "media", item: "item" },
  note: { list: "notes", item: "note" },
};

/** One value of a row: the record itself, a list column by its title, or a
 * GOQL expression. */
export type TableCell = { kind: "record" } | { kind: "column"; name: string } | { kind: "expr"; expr: string };

export interface TableCode {
  /** The list it's from ("person"). */
  view: string;
  /** A saved filter's name, or a GOQL condition; neither lists everything. */
  filter?: string;
  where?: string;
  order: OrderBy[];
  rows: number;
  titles: string[] | null;
  cells: TableCell[];
}

/** The code isn't written the way a table is. */
export class TableCodeError extends Error {}

const NAME = "[A-Za-z_]\\w*";
const fail = (text: string): never => {
  throw new TableCodeError(text.trim());
};

/** The code's statements: comments and blank lines dropped, one written over
 * several lines (inside brackets) joined, and what follows a `for …:` on its
 * own line apart. */
function statements(code: string): string[] {
  const out: string[] = [];
  for (const line of splitTopLevel(code, "\n", { comments: true })) {
    const current = line.trim();
    if (!current) continue;
    const parts = splitTopLevel(current, ":");
    if (/^for\s/.test(current) && parts.length > 1) {
      out.push(`${parts[0].trim()}:`);
      const rest = parts.slice(1).join(":").trim();
      if (rest) out.push(rest);
    } else out.push(current);
  }
  return out;
}

/** `name(a, b)` as its arguments, or null when it's something else. */
function callArgs(text: string, name: string): string[] | null {
  const m = new RegExp(`^${name}\\s*\\(([\\s\\S]*)\\)$`).exec(text.trim());
  if (!m) return null;
  const args = splitTopLevel(m[1], ",").map((a) => a.trim().replace(/\s*\n\s*/g, " "));
  if (args[args.length - 1] === "") args.pop(); // a trailing comma, or none at all
  return args;
}

const textOf = (literal: string | undefined): string => unquote(literal ?? "") ?? fail(literal ?? "");

function orderOf(value: string): OrderBy[] {
  const list = /^\[([\s\S]*)\]$/.exec(value);
  const names = list ? splitTopLevel(list[1], ",").filter((n) => n.trim()) : [value];
  return names.map(textOf).map((name) => (name.startsWith("-") ? { column: name.slice(1), direction: "desc" } : { column: name, direction: "asc" }));
}

/** `person.birth.date` as GOQL reads it for that record: `birth.date`. */
function cellOf(text: string, item: string): TableCell {
  if (text === item) return { kind: "record" };
  const column = callArgs(text, "column");
  if (column) return { kind: "column", name: textOf(column[0]) };
  // Not inside quotes, nor as part of another name.
  const expr = text.replace(new RegExp(`("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')|(?<![\\w.])${item}\\s*\\.\\s*`, "g"), (_, quoted) => quoted ?? "");
  const bare = expr.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
  // Something that isn't about this record (`other.name`, a loose word).
  if (expr === text || new RegExp(`(?<![\\w.])${item}(?!\\w)`).test(bare)) fail(text);
  return { kind: "expr", expr };
}

export function parseTableCode(code: string): TableCode {
  const lines = statements(code);
  const titles = lines[0] === undefined ? null : callArgs(lines[0], "set_column_titles");
  if (titles) lines.shift();
  const [head, body, extra] = lines;
  const m = new RegExp(`^for\\s+(${NAME})\\s+in\\s+(${NAME})\\s*(\\([\\s\\S]*\\))\\s*:$`).exec(head ?? "");
  if (!m) return fail(head ?? "");
  const [, item, list, call] = m;
  const view = Object.keys(TABLE_LISTS).find((key) => TABLE_LISTS[key].list === list) ?? fail(list);
  const cells = callArgs(body ?? "", "row");
  if (!cells?.length) return fail(body ?? head);
  if (extra) fail(extra);

  const table: TableCode = { view, order: [], rows: DEFAULT_ROWS, titles: titles?.map(textOf) ?? null, cells: cells.map((c) => cellOf(c, item)) };
  callArgs(`f${call}`, "f")!.forEach((arg, i) => {
    const named = new RegExp(`^(${NAME})\\s*=(?!=)\\s*([\\s\\S]+)$`).exec(arg);
    const name = named?.[1] ?? (i === 0 ? "where" : "");
    const value = named?.[2] ?? arg;
    if (name === "where") {
      const saved = callArgs(value, "saved_filter");
      if (saved) table.filter = textOf(saved[0]);
      else table.where = textOf(value);
    } else if (name === "order") table.order = orderOf(value);
    else if (name === "limit" && /^\d+$|^None$/.test(value)) table.rows = value === "None" ? TABLE_MAX_ROWS : Math.min(TABLE_MAX_ROWS, Math.max(1, Number(value)));
    else fail(arg);
  });
  return table;
}

/** The code for a table of what a saved filter finds. */
export function writeTableCode(view: string, filter: string, cells: TableCell[], rows: number): string {
  const { list, item } = TABLE_LISTS[view];
  const values = cells.map((c) => (c.kind === "record" ? item : c.kind === "column" ? `column(${JSON.stringify(c.name)})` : `${item}.${c.expr}`));
  return `for ${item} in ${list}(saved_filter(${JSON.stringify(filter)}), limit=${rows}):\n    row(${values.join(", ")})`;
}

/** Shown when code can't be read, to put it right by. */
export const TABLE_EXAMPLE = writeTableCode("person", "…", [{ kind: "record" }, { kind: "expr", expr: "birth.date" }], TABLE_ROWS);
