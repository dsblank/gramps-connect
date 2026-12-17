/**
 * A "people" rule value (gqlFilterPresets.ts's GqlPresetParam): people
 * chosen in the filter editor, stored as their handles separated by
 * spaces. It may also hold `Env.HOME_PERSON` and `Env.BOOKMARKED_PEOPLE`
 * (goqlEnvNames.ts): the home person and the bookmarked people as they
 * are whenever the filter runs, rather than whoever they were when it
 * was made. And it may hold another relationship rule (`rule:...`, see
 * ruleStartToken()): the people that rule finds, such as "ancestors of
 * bookmarked people", worked out each time too. A handle is only letters,
 * digits and `_`, so none of these can be mistaken for one. Kept apart from goqlFilterCombiner.ts and gqlFilterPresets.ts,
 * importing neither (only i18n), so both those and relationshipRules.ts
 * can use it without importing each other.
 */
import { N_ } from "../i18n/i18n";

/** Most people one "people" value may hold -- the server's own limit on
 * starting people for ancestors(...) and descendants(...) (gramps-web-api
 * query_functions.py's MAX_START), so a rule can never ask for more. */
export const MAX_RULE_PEOPLE = 1000;

/** The groups of people a "people" value can name instead of listing
 * them, by the value they're stored as. */
export const PEOPLE_GROUPS = {
  home: "Env.HOME_PERSON",
  bookmarks: "Env.BOOKMARKED_PEOPLE",
} as const;

const GROUP_VALUES: readonly string[] = Object.values(PEOPLE_GROUPS);

export function isPeopleGroup(value: string): boolean {
  return GROUP_VALUES.includes(value);
}

const RULE_PREFIX = "rule:";

/** A relationship rule kept inside another rule's "people" value. */
export interface RuleStart {
  presetId: string;
  values: Record<string, string>;
}

/** `rule:` and the rule as URI-encoded JSON: one word, so it sits in a
 * space-separated "people" value like a handle does. */
export function ruleStartToken(presetId: string, values: Record<string, string>): string {
  return RULE_PREFIX + encodeURIComponent(JSON.stringify({ presetId, values }));
}

/** The rule a `rule:` token holds, or null if it isn't one (or is
 * damaged). Only the shape is checked here; relationshipRules.ts checks
 * that it's a relationship rule it can start from. */
export function parseRuleStart(token: string): RuleStart | null {
  if (!token.startsWith(RULE_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(token.slice(RULE_PREFIX.length)));
    if (!parsed || typeof parsed !== "object") return null;
    const { presetId, values } = parsed as { presetId?: unknown; values?: unknown };
    if (typeof presetId !== "string" || !values || typeof values !== "object") return null;
    if (!Object.values(values).every((v) => typeof v === "string")) return null;
    return { presetId, values: values as Record<string, string> };
  } catch {
    return null;
  }
}

/** A group or a rule: anything in a "people" value that isn't a chosen
 * person's handle. */
export function isPeopleStart(value: string): boolean {
  return isPeopleGroup(value) || value.startsWith(RULE_PREFIX);
}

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
  if (handles.length === 0) return N_("needs at least one person");
  const damaged = handles.find((h) => h.startsWith(RULE_PREFIX) && parseRuleStart(h) === null);
  if (damaged !== undefined) return N_("has a rule that can't be read");
  const chosen = handles.filter((h) => !isPeopleStart(h));
  if (chosen.length > MAX_RULE_PEOPLE) {
    return `can have at most ${MAX_RULE_PEOPLE.toLocaleString("en-US")} people, got ${chosen.length.toLocaleString("en-US")}`;
  }
  const bad = chosen.find((h) => !HANDLE_RE.test(h));
  if (bad !== undefined) return `has something that isn't a person's handle: "${bad}"`;
  return handles;
}

/** `['h1', 'h2']`, for handles parsePeopleValue() has accepted (nothing
 * in them needs escaping). */
export function goqlHandleList(handles: readonly string[]): string {
  return `[${handles.map((h) => `'${h}'`).join(", ")}]`;
}

/** Where a rule starts: the chosen people as one GOQL list (if any), then
 * each group named, then each `rule:` token as it is (relationshipRules.ts
 * turns it into that rule's own call). A rule runs once per start, since
 * one call can't take a list and a group. */
export function peopleStarts(values: readonly string[]): string[] {
  const chosen = values.filter((h) => !isPeopleStart(h));
  const groups = GROUP_VALUES.filter((g) => values.includes(g));
  const rules = values.filter((h) => h.startsWith(RULE_PREFIX));
  return [...(chosen.length > 0 ? [goqlHandleList(chosen)] : []), ...groups, ...rules];
}

/** The people of one start themselves: `handle in [...]`, or
 * `handle == Env.HOME_PERSON` (one person, not a list). */
export function startMatch(start: string): string {
  return start === PEOPLE_GROUPS.home ? `handle == ${start}` : `handle in ${start}`;
}
