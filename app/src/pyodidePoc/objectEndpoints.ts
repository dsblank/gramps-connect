
import { N_ } from "../i18n/i18n";// Minimal object-type -> endpoint map for the filter()/get_object() bridge
// (pyodideWorker.ts). Deliberately not reusing store/views.ts's VIEWS
// wholesale for this -- that file pulls in date/i18n formatting helpers
// with their own import surface not worth carrying into the worker bundle
// just to get these ten literal path strings (people/families are
// irregular plurals, not derivable from object_type by rule). Keep in
// sync with store/views.ts's own `endpoint` fields if a new object type is
// ever added there.
export const OBJECT_QUERY_ENDPOINTS: Record<string, string> = {
  person: "/api/people/query/",
  family: "/api/families/query/",
  event: "/api/events/query/",
  place: "/api/places/query/",
  repository: "/api/repositories/query/",
  source: "/api/sources/query/",
  citation: "/api/citations/query/",
  media: "/api/media/query/",
  note: "/api/notes/query/",
  tag: "/api/tags/query/",
};

/** The single-object GET base for the same type, e.g. "/api/people/" --
 * same derivation store/objectDetail.ts's endpointBaseFor() uses. */
export function objectEndpointBase(objectType: string): string | null {
  const queryEndpoint = OBJECT_QUERY_ENDPOINTS[objectType];
  return queryEndpoint ? queryEndpoint.replace(/query\/$/, "") : null;
}

/** The same 10 keys, in the order store/views.ts's own VIEWS array lists
 * them (person/family/event/place/repository/source/citation/media/note/
 * tag) -- for UI that needs "every object type" as a plain list (the
 * views-capability checkbox group in GrampletEditDialog, the "missing
 * means every type" normalization in grampletMedia.ts's fetchGramplets()). */
export const OBJECT_TYPES = Object.keys(OBJECT_QUERY_ENDPOINTS);

/** Display labels for the same keys -- singular ("Person", not
 * store/views.ts's sidebar-facing "People"), since these name an object
 * *type* for a Gramplet's own views-capability checkbox group, not a list
 * of records the way the sidebar's plural labels do. */
export const OBJECT_TYPE_LABELS: Record<string, string> = {
  person: N_("Person"),
  family: N_("Family"),
  event: N_("Event"),
  place: N_("Place"),
  repository: N_("Repository"),
  source: N_("Source"),
  citation: N_("Citation"),
  media: N_("Media"),
  note: N_("Note"),
  tag: N_("Tag"),
};

/** A Gramplet's `order=` as /query/ `order_by`. Each entry is a column
 * written as in `where`/`what`, with a leading "-" for descending
 * ("-change"); the older {"column": ..., "direction": "asc"|"desc"} dict
 * is still accepted, so Gramplets written before keep working. Sent as
 * strings when `strings` (a gramps-web-api newer than 3.25.3, see
 * serverCapabilities.ts), as {column, direction} objects otherwise.
 * Anything else is an error naming the entry. */
export function grampletOrderBy(
  order: unknown,
  strings = true,
): (string | { column: string; direction: "asc" | "desc" })[] | undefined {
  if (order === null || order === undefined) return undefined;
  const entries = typeof order === "string" ? [order] : order;
  if (!Array.isArray(entries)) throw new Error(`order= must be a list, got ${JSON.stringify(order)}`);
  return entries.map((entry) => {
    let column: string | undefined;
    let direction: "asc" | "desc" = "asc";
    if (typeof entry === "string") {
      const text = entry.trim();
      [column, direction] = text.startsWith("-") ? [text.slice(1).trim(), "desc"] : [text, "asc"];
    } else if (entry && typeof entry === "object" && typeof (entry as { column?: unknown }).column === "string") {
      const d = (entry as { direction?: unknown }).direction ?? "asc";
      if (d === "asc" || d === "desc") [column, direction] = [(entry as { column: string }).column, d];
    }
    if (!column) {
      throw new Error(`order= entries are column names like "surname" or "-change", got ${JSON.stringify(entry)}`);
    }
    return strings ? (direction === "desc" ? `-${column}` : column) : { column, direction };
  });
}
