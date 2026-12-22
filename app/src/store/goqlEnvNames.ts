// The `Env.NAME`s Gramps Connect supplies to GOQL, and a scan for which of
// them an expression uses. No imports, so the Gramplet worker
// (pyodideWorker.ts) can use it too; the values themselves come from
// goqlEnv.ts, on the main thread.

/** Bookmark type (a VIEWS key) -> gramps-web-api bookmark namespace, in
 * the order the Bookmarks page lists them. */
export const BOOKMARK_NAMESPACES: Record<string, string> = {
  person: "people",
  family: "families",
  event: "events",
  place: "places",
  source: "sources",
  citation: "citations",
  repository: "repositories",
  media: "media",
  note: "notes",
};

/** `Env.BOOKMARKED_PEOPLE`, `Env.BOOKMARKED_FAMILIES`, ... -> the bookmark
 * type each one lists. One name per kind, never "this list's bookmarks",
 * so an expression means the same thing in any list or Gramplet (a
 * Families list can ask for `father in Env.BOOKMARKED_PEOPLE`). */
export const BOOKMARK_ENV_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(BOOKMARK_NAMESPACES).map(([type, namespace]) => [`BOOKMARKED_${namespace.toUpperCase()}`, type]),
);

export const HOME_PERSON_ENV_NAME = "HOME_PERSON";
export const HOME_FAMILY_ENV_NAME = "HOME_FAMILY";

/** Every name a list, filter or list column can use. */
export const LIST_ENV_NAMES: readonly string[] = [HOME_PERSON_ENV_NAME, HOME_FAMILY_ENV_NAME, ...Object.keys(BOOKMARK_ENV_NAMES)];

/** Only in Gramplets: the selected record, and the ticked ones. In a
 * list's own filter they would filter the very list being selected from,
 * changing it on every click. */
export const SELECTED_ENV_NAME = "SELECTED";
export const SELECTION_ENV_NAME = "SELECTION";
export const GRAMPLET_ENV_NAMES: readonly string[] = [...LIST_ENV_NAMES, SELECTED_ENV_NAME, SELECTION_ENV_NAME];

/** What each name holds, for Tab completion. */
export const ENV_NAME_DESCRIPTIONS: Record<string, string> = {
  [HOME_PERSON_ENV_NAME]: "The home person",
  [HOME_FAMILY_ENV_NAME]: "The home family",
  ...Object.fromEntries(
    Object.values(BOOKMARK_NAMESPACES).map((namespace) => [`BOOKMARKED_${namespace.toUpperCase()}`, `Bookmarked ${namespace}`]),
  ),
  [SELECTED_ENV_NAME]: "The selected record",
  [SELECTION_ENV_NAME]: "The ticked records",
};

export type EnvValue = string | number | boolean | null | (string | number | boolean | null)[];
export type GoqlEnv = Record<string, EnvValue>;

const ENV_NAME_RE = /\bEnv\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g;

/** The `Env.NAME` names used anywhere in these strings. A rough scan (it
 * doesn't skip quoted text) that only decides which values to send: the
 * server parses the expression itself. */
export function envNamesIn(...texts: readonly unknown[]): Set<string> {
  const names = new Set<string>();
  const scan = (value: unknown) => {
    if (typeof value === "string") {
      for (const match of value.matchAll(ENV_NAME_RE)) names.add(match[1]);
    } else if (Array.isArray(value)) {
      for (const v of value) scan(v);
    } else if (value && typeof value === "object") {
      for (const v of Object.values(value)) scan(v);
    }
  };
  for (const text of texts) scan(text);
  return names;
}

/** The `Env.NAME`s a query body's GOQL (where_expr, select, order_by) uses. */
export function envNamesInBody(body: Record<string, unknown>): Set<string> {
  return envNamesIn(body.where_expr, body.select, body.order_by);
}
