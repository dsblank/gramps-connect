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
 * Each rule's `sourceRule` names the Gramps rule it stands in for. Gramps
 * has Ancestors and Descendants of one person, but parents, children,
 * spouses and siblings only of the people another filter matches
 * (IsParentOfFilterMatch and so on), and its siblings rule looks only at a
 * person's first parent family.
 *
 * The rules' ids are stored in saved filters, so they must never change.
 */

import { goqlHandleList } from "./rulePeople";
import type { GqlFilterPreset, GqlParamValue, GqlPresetParam } from "./gqlFilterPresets";

export const RELATIONSHIP_RULE_IDS = {
  ancestors: "ancestors-of",
  descendants: "descendants-of",
  parents: "parents-of",
  children: "children-of",
  spouses: "spouses-of",
  siblings: "siblings-of",
} as const;

export type RelationshipRuleKind = keyof typeof RELATIONSHIP_RULE_IDS;

const PEOPLE: GqlPresetParam = { name: "people", label: "People", type: "people" };
const INCLUDE: GqlPresetParam = { name: "include", label: "Include these people", type: "flag" };
/** Empty means every generation -- the server's own default. */
const GENERATIONS: GqlPresetParam = {
  name: "generations", label: "Generations", type: "integer", optional: true, min: 1, placeholder: "All",
  summary: "{} generations",
};
/** The nearest generation to keep (1, the parents or children, when
 * empty): Gramps' "at least <N> generations away" rules. */
const FROM_GENERATION: GqlPresetParam = {
  name: "fromGeneration", label: "From generation", type: "integer", optional: true, min: 1, placeholder: "1",
  summary: "from generation {}",
};
const BIRTH_ONLY: GqlPresetParam = { name: "birthOnly", label: "Birth parents only", type: "flag" };
const WITH_SPOUSES: GqlPresetParam = { name: "withSpouses", label: "With their spouses", type: "flag" };
const HALF: GqlPresetParam = { name: "half", label: "Include half-brothers and sisters", type: "flag" };

type Values = Readonly<Record<string, GqlParamValue>>;

function people(values: Values): string {
  const handles = values.people;
  // The combiner has already checked it (a "people" param is required).
  if (!Array.isArray(handles)) throw new Error("relationship rule built without its people");
  return goqlHandleList(handles);
}

/** `ancestors(handle=[...], generations=2, blood_only=True)`, leaving out
 * what is at its default. */
function walk(
  name: "ancestors" | "descendants", list: string, generations: GqlParamValue,
  options: { birthOnly?: boolean; fromGeneration?: GqlParamValue; withSpouses?: boolean } = {},
): string {
  const { birthOnly = false, fromGeneration, withSpouses = false } = options;
  if (typeof generations === "string" && typeof fromGeneration === "string" && Number(fromGeneration) > Number(generations)) {
    throw new Error(`From generation (${fromGeneration}) is more than Generations (${generations})`);
  }
  let call = `${name}(handle=${list}`;
  if (typeof generations === "string") call += `, generations=${generations}`;
  // 1 is the default: the parents or children
  if (typeof fromGeneration === "string" && fromGeneration !== "1") call += `, min_generations=${fromGeneration}`;
  if (birthOnly) call += ", blood_only=True";
  if (withSpouses) call += ", with_spouses=True";
  return `${call})`;
}

/** The people found, plus the chosen people themselves when asked. The
 * server's ancestors(...) and descendants(...) leave out the chosen
 * people, except one reached from another chosen person. */
function withInclude(found: string, list: string, values: Values): string {
  return values.include === true ? `${found} or handle in ${list}` : found;
}

function descendantsLike(values: Values, generations: GqlParamValue): string {
  const list = people(values);
  const call = walk("descendants", list, generations, {
    fromGeneration: values.fromGeneration, withSpouses: values.withSpouses === true,
  });
  return withInclude(`handle in ${call}`, list, values);
}

function ancestorsLike(values: Values, generations: GqlParamValue): string {
  const list = people(values);
  const call = walk("ancestors", list, generations, {
    birthOnly: values.birthOnly === true, fromGeneration: values.fromGeneration,
  });
  return withInclude(`handle in ${call}`, list, values);
}

/** Everyone in a family with a chosen person. A chosen person counts too,
 * but only through a family with another chosen person (both partners
 * chosen). */
function spouses(values: Values): string {
  const list = people(values);
  return withInclude(`handle in spouses_of(handle=${list})`, list, values);
}

/** The other children of the same family (Gramps' meaning: the same
 * parents), or with `half`, of either parent's other families too. A
 * chosen person counts too, but only as a brother or sister of another
 * chosen person. */
function siblings(values: Values): string {
  const list = people(values);
  const half = values.half === true ? ", half=True" : "";
  return withInclude(`handle in siblings_of(handle=${list}${half})`, list, values);
}

function rule(
  kind: RelationshipRuleKind, label: string, sourceRule: string, params: GqlPresetParam[],
  build: (values: Values) => string, notes: string,
): GqlFilterPreset {
  return {
    id: RELATIONSHIP_RULE_IDS[kind], label, category: "Relationships", namespace: "Person",
    sourceRule, expr: "", params, build, supported: true, notes,
  };
}

export const relationshipRules: GqlFilterPreset[] = [
  rule("ancestors", "Ancestors of", "IsAncestorOf", [PEOPLE, GENERATIONS, FROM_GENERATION, BIRTH_ONLY, INCLUDE],
    (v) => ancestorsLike(v, v.generations),
    "Parents, grandparents and so on, as many generations up as given (every generation when left empty). " +
    "From generation 2 starts at the grandparents. Birth parents only leaves out adoptive, step and foster parents."),
  rule("descendants", "Descendants of", "IsDescendantOf", [PEOPLE, GENERATIONS, FROM_GENERATION, WITH_SPOUSES, INCLUDE],
    (v) => descendantsLike(v, v.generations),
    "Children, grandchildren and so on, as many generations down as given (every generation when left empty). " +
    "From generation 2 starts at the grandchildren."),
  rule("parents", "Parents of", "IsParentOfFilterMatch", [PEOPLE, BIRTH_ONLY, INCLUDE],
    (v) => ancestorsLike(v, "1"),
    "Birth parents only leaves out adoptive, step and foster parents."),
  rule("children", "Children of", "IsChildOfFilterMatch", [PEOPLE, WITH_SPOUSES, INCLUDE],
    (v) => descendantsLike(v, "1"),
    "With their spouses adds the children's spouses and partners."),
  rule("spouses", "Spouses and partners of", "IsSpouseOfFilterMatch", [PEOPLE, INCLUDE],
    spouses,
    "Everyone in a family with one of these people."),
  rule("siblings", "Brothers and sisters of", "IsSiblingOfFilterMatch", [PEOPLE, HALF, INCLUDE],
    siblings,
    "Children of the same parents, as in Gramps. Half-brothers and sisters share only one parent."),
];
