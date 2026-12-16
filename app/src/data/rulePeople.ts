/**
 * A "people" rule value (gqlFilterPresets.ts's GqlPresetParam): people
 * chosen in the filter editor, stored as their handles separated by
 * spaces. Kept apart from goqlFilterCombiner.ts and gqlFilterPresets.ts,
 * with no imports, so both those and relationshipRules.ts can use it
 * without importing each other.
 */

/** Most people one "people" value may hold -- the server's own limit on
 * starting people for ancestors(...) and descendants(...) (gramps-web-api
 * query_functions.py's MAX_START), so a rule can never ask for more. */
export const MAX_RULE_PEOPLE = 1000;

/** A handle as gramps-core makes them (hex digits) or as a Gramps XML
 * import keeps them (with a leading underscore). Nothing else may be
 * spliced into a GOQL list of handles. */
const HANDLE_RE = /^[A-Za-z0-9_]+$/;

/** A "people" value's handles, checked: each a handle, each once, in the
 * order given, between one and MAX_RULE_PEOPLE of them. A string is what
 * is wrong, phrased to follow the param's label ("needs at least one
 * person"). */
export function parsePeopleValue(raw: string): string[] | string {
  const handles = [...new Set(raw.split(/\s+/).filter((h) => h !== ""))];
  if (handles.length === 0) return "needs at least one person";
  if (handles.length > MAX_RULE_PEOPLE) {
    return `can have at most ${MAX_RULE_PEOPLE.toLocaleString("en-US")} people, got ${handles.length.toLocaleString("en-US")}`;
  }
  const bad = handles.find((h) => !HANDLE_RE.test(h));
  if (bad !== undefined) return `has something that isn't a person's handle: "${bad}"`;
  return handles;
}

/** `['h1', 'h2']`, for handles parsePeopleValue() has accepted (nothing
 * in them needs escaping). */
export function goqlHandleList(handles: readonly string[]): string {
  return `[${handles.map((h) => `'${h}'`).join(", ")}]`;
}
