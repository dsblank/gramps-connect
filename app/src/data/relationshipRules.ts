/**
 * The "Relationships" rules for People: ancestors, descendants, parents,
 * children, spouses and brothers and sisters of people chosen in the rule
 * (never of another filter's matches -- see SELECT_RELATED_PLAN.md: a rule
 * starting from a whole filter would have to run that filter first, for
 * every page). Each rule is one GOQL condition built from its options, so
 * the filter editor's AND/OR/NOT groups combine them like any other rule.
 *
 * Every rule calls one of gramps-web-api's family functions (PR #1224):
 * ancestors(...), descendants(...), spouses_of(...) or siblings_of(...),
 * once per rule with every chosen person (`handle=[...]`, at most
 * rulePeople.ts's MAX_RULE_PEOPLE). The server walks its family graph from
 * those people only, so a rule costs the same on any size of tree; the
 * same relationships written as plain family-link conditions check every
 * person's families (seconds on a 100k tree). The server stops at 10,000
 * people per query with an error, never a shortened list, and skips chosen
 * people that no longer exist or that the user can't see.
 *
 * A rule may also start from the home person or the bookmarked people
 * (rulePeople.ts's PEOPLE_GROUPS, sent as `env` when the list loads), so
 * "cousins of my bookmarked people" stays right as the bookmarks change.
 * Each start gets its own call, ORed together.
 *
 * Each rule's `sourceRule` names the Gramps rule it stands in for. Gramps
 * has Ancestors and Descendants of one person, but parents, children,
 * spouses and siblings only of the people another filter matches
 * (IsParentOfFilterMatch and so on), and its siblings rule looks only at a
 * person's first parent family.
 *
 * The rules' ids are stored in saved filters, so they must never change.
 */

import { parsePeopleValue, parseRuleStart, peopleStarts, startMatch, type RuleStart } from "./rulePeople";
import type { GqlFilterPreset, GqlParamValue, GqlPresetParam } from "./gqlFilterPresets";

import { N_, t } from "../i18n/i18n";
export const RELATIONSHIP_RULE_IDS = {
  ancestors: "ancestors-of",
  descendants: "descendants-of",
  parents: "parents-of",
  children: "children-of",
  spouses: "spouses-of",
  siblings: "siblings-of",
} as const;

export type RelationshipRuleKind = keyof typeof RELATIONSHIP_RULE_IDS;

const PEOPLE: GqlPresetParam = { name: "people", label: N_("People"), type: "people" };
const INCLUDE: GqlPresetParam = { name: "include", label: N_("Include these people"), type: "flag" };
/** Empty means every generation -- the server's own default. */
const GENERATIONS: GqlPresetParam = {
  name: "generations", label: N_("Generations"), type: "integer", optional: true, min: 1, placeholder: N_("All"),
  summary: N_("{} generations"),
};
/** The nearest generation to keep (1, the parents or children, when
 * empty): Gramps' "at least <N> generations away" rules. */
const FROM_GENERATION: GqlPresetParam = {
  name: "fromGeneration", label: N_("From generation"), type: "integer", optional: true, min: 1, placeholder: "1",
  summary: N_("from generation {}"),
};
const BIRTH_ONLY: GqlPresetParam = { name: "birthOnly", label: N_("Birth parents only"), type: "flag" };
const WITH_SPOUSES: GqlPresetParam = { name: "withSpouses", label: N_("With their spouses"), type: "flag" };
const HALF: GqlPresetParam = { name: "half", label: N_("Include half-brothers and sisters"), type: "flag" };

type Values = Readonly<Record<string, GqlParamValue>>;

/** `ancestors(handle=[...], generations=2, blood_only=True)`, leaving out
 * what is at its default. */
function walk(
  name: "ancestors" | "descendants", start: string, generations: GqlParamValue,
  options: { birthOnly?: boolean; fromGeneration?: GqlParamValue; withSpouses?: boolean } = {},
): string {
  const { birthOnly = false, fromGeneration, withSpouses = false } = options;
  if (typeof generations === "string" && typeof fromGeneration === "string" && Number(fromGeneration) > Number(generations)) {
    throw new Error(t("From generation ({from}) is more than Generations ({generations})").replace("{from}", fromGeneration).replace("{generations}", generations));
  }
  let call = `${name}(handle=${start}`;
  if (typeof generations === "string") call += `, generations=${generations}`;
  // 1 is the default: the parents or children
  if (typeof fromGeneration === "string" && fromGeneration !== "1") call += `, min_generations=${fromGeneration}`;
  if (birthOnly) call += ", blood_only=True";
  if (withSpouses) call += ", with_spouses=True";
  return `${call})`;
}

/** Each kind's function call from one start: a GOQL list of handles, an
 * Env name, or another rule's own call. The server's ancestors(...) and
 * descendants(...) leave out the starting people, except one reached
 * from another starting person; a chosen person counts as a spouse or a
 * brother or sister only of another chosen person. */
const CALLS: Record<RelationshipRuleKind, (start: string, v: Values) => string> = {
  ancestors: (start, v) =>
    walk("ancestors", start, v.generations, { birthOnly: v.birthOnly === true, fromGeneration: v.fromGeneration }),
  descendants: (start, v) =>
    walk("descendants", start, v.generations, { fromGeneration: v.fromGeneration, withSpouses: v.withSpouses === true }),
  parents: (start, v) => walk("ancestors", start, "1", { birthOnly: v.birthOnly === true }),
  children: (start, v) => walk("descendants", start, "1", { withSpouses: v.withSpouses === true }),
  spouses: (start) => `spouses_of(handle=${start})`,
  siblings: (start, v) => `siblings_of(handle=${start}${v.half === true ? ", half=True" : ""})`,
};

const KIND_BY_ID = new Map(
  (Object.entries(RELATIONSHIP_RULE_IDS) as [RelationshipRuleKind, string][]).map(([kind, id]) => [id, kind] as const),
);

/** How deep rules may sit inside each other ("children of ancestors of
 * spouses of ..."). */
const MAX_NESTING = 4;

/** One start as GOQL: a `rule:` token becomes that rule's own call. */
function resolveStart(start: string, depth: number): string {
  const inner = parseRuleStart(start);
  return inner ? nestedCall(inner, depth + 1) : start;
}

/** The raw values of a rule kept inside another, checked as the filter
 * editor would: people, on/off boxes, whole numbers of 1 or more. */
function nestedValues(raw: Record<string, string>): Values {
  const people = parsePeopleValue(raw.people ?? "");
  if (typeof people === "string") throw new Error(t("the starting rule {problem}").replace("{problem}", t(people)));
  const values: Record<string, GqlParamValue> = { people };
  for (const [name, value] of Object.entries(raw)) {
    if (name === "people" || value === "") continue;
    if (value === "true" || value === "false") values[name] = value === "true";
    else if (/^[1-9][0-9]*$/.test(value)) values[name] = value;
    else throw new Error(t('the starting rule has a value that can\'t be used: "{value}"').replace("{value}", value));
  }
  return values;
}

function nestedCall(inner: RuleStart, depth: number): string {
  const kind = KIND_BY_ID.get(inner.presetId);
  if (!kind) throw new Error(t('"{rule}" isn\'t a relationship rule, so it can\'t give the starting people').replace("{rule}", inner.presetId));
  if (depth > MAX_NESTING) throw new Error(t("rules can sit inside each other at most {count} deep").replace("{count}", String(MAX_NESTING)));
  const values = nestedValues(inner.values);
  if (values.include === true) {
    throw new Error('a rule giving the starting people can\'t have "Include these people" ticked');
  }
  const handles = values.people as string[];
  const starts = peopleStarts(handles);
  if (starts.length !== 1) {
    throw new Error(t("a rule giving the starting people must start from one group: people chosen one by one, the home person, the bookmarked people, or another rule"));
  }
  return CALLS[kind](resolveStart(starts[0], depth), values);
}

/** The function call a relationship rule makes (`ancestors(handle=...)`),
 * for using its result as another rule's starting people. Throws, saying
 * why, for a rule that can't be one: not a relationship rule, "Include
 * these people" ticked, or starting from more than one group. */
export function ruleStartCall(presetId: string, values: Record<string, string>): string {
  return nestedCall({ presetId, values }, 1);
}

/** The rule's condition for each place it starts from, ORed, plus the
 * starting people themselves when "Include these people" is on. */
function eachStart(values: Values, kind: RelationshipRuleKind): string {
  const handles = values.people;
  // The combiner has already checked it (a "people" param is required).
  if (!Array.isArray(handles)) throw new Error("relationship rule built without its people");
  return peopleStarts(handles)
    .flatMap((raw) => {
      const start = resolveStart(raw, 1);
      const found = `handle in ${CALLS[kind](start, values)}`;
      return values.include === true ? [found, startMatch(start)] : [found];
    })
    .join(" or ");
}

function rule(
  kind: RelationshipRuleKind, label: string, sourceRule: string, params: GqlPresetParam[],
  build: (values: Values) => string, notes: string,
): GqlFilterPreset {
  return {
    id: RELATIONSHIP_RULE_IDS[kind], label, category: N_("Relationships"), namespace: "Person",
    sourceRule, expr: "", params, build, supported: true, notes,
  };
}

export const relationshipRules: GqlFilterPreset[] = [
  rule("ancestors", N_("Ancestors of"), "IsAncestorOf", [PEOPLE, GENERATIONS, FROM_GENERATION, BIRTH_ONLY, INCLUDE],
    (v) => eachStart(v, "ancestors"),
    "Parents, grandparents and so on, as many generations up as given (every generation when left empty). " +
    "From generation 2 starts at the grandparents. Birth parents only leaves out adoptive, step and foster parents."),
  rule("descendants", N_("Descendants of"), "IsDescendantOf", [PEOPLE, GENERATIONS, FROM_GENERATION, WITH_SPOUSES, INCLUDE],
    (v) => eachStart(v, "descendants"),
    "Children, grandchildren and so on, as many generations down as given (every generation when left empty). " +
    "From generation 2 starts at the grandchildren."),
  rule("parents", N_("Parents of"), "IsParentOfFilterMatch", [PEOPLE, BIRTH_ONLY, INCLUDE],
    (v) => eachStart(v, "parents"),
    "Birth parents only leaves out adoptive, step and foster parents."),
  rule("children", N_("Children of"), "IsChildOfFilterMatch", [PEOPLE, WITH_SPOUSES, INCLUDE],
    (v) => eachStart(v, "children"),
    "With their spouses adds the children's spouses and partners."),
  rule("spouses", N_("Spouses and partners of"), "IsSpouseOfFilterMatch", [PEOPLE, INCLUDE],
    (v) => eachStart(v, "spouses"),
    "Everyone in a family with one of these people."),
  rule("siblings", N_("Brothers and sisters of"), "IsSiblingOfFilterMatch", [PEOPLE, HALF, INCLUDE],
    (v) => eachStart(v, "siblings"),
    "Children of the same parents, as in Gramps. Half-brothers and sisters share only one parent."),
];
