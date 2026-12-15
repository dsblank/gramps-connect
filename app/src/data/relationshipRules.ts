/**
 * The "Relationships" rules for People: ancestors, descendants, parents,
 * children, spouses and brothers and sisters of people chosen in the rule
 * (never of another filter's matches -- see SELECT_RELATED_PLAN.md: a rule
 * starting from a whole filter would have to run that filter first, for
 * every page). Each rule is one GOQL condition built from its options, so
 * the filter editor's AND/OR/NOT groups combine them like any other rule.
 *
 * Ancestors and descendants come from gramps-web-api's ancestors(...) and
 * descendants(...) functions (PR #1224), called once per rule with every
 * chosen person (`handle=[...]`, at most rulePeople.ts's MAX_RULE_PEOPLE). The server
 * stops at 10,000 people per query with an error, never a shortened list,
 * and skips chosen people that no longer exist or that the user can't
 * see. Spouses and brothers and sisters are plain family-link conditions.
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
const GENERATIONS: GqlPresetParam = { name: "generations", label: "Generations", type: "integer", optional: true, min: 1, placeholder: "All generations" };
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
function walk(name: "ancestors" | "descendants", list: string, generations: GqlParamValue, birthOnly = false): string {
  let call = `${name}(handle=${list}`;
  if (typeof generations === "string") call += `, generations=${generations}`;
  if (birthOnly) call += ", blood_only=True";
  return `${call})`;
}

/** The people found, plus the chosen people themselves when asked. The
 * server's ancestors(...) and descendants(...) leave out the chosen
 * people, except one reached from another chosen person. */
function withInclude(found: string, list: string, values: Values): string {
  return values.include === true ? `${found} or handle in ${list}` : found;
}

/** `found`, plus everyone in a family with one of them: their spouses and
 * partners (and themselves, where they have a family). */
function withSpousesOf(found: string, call: string, values: Values): string {
  if (values.withSpouses !== true) return found;
  return `${found} or any(f.father in ${call} or f.mother in ${call} for f in families)`;
}

function descendantsLike(values: Values, generations: GqlParamValue): string {
  const list = people(values);
  const call = walk("descendants", list, generations);
  return withInclude(withSpousesOf(`handle in ${call}`, call, values), list, values);
}

function ancestorsLike(values: Values, generations: GqlParamValue): string {
  const list = people(values);
  return withInclude(`handle in ${walk("ancestors", list, generations, values.birthOnly === true)}`, list, values);
}

/** Someone in a family with a chosen person. A chosen person counts too,
 * but only through a family with another chosen person (both partners
 * chosen). */
function spouses(values: Values): string {
  const list = people(values);
  if (values.include === true) {
    return `handle in ${list} or any(f.father in ${list} or f.mother in ${list} for f in families)`;
  }
  return (
    `(handle not in ${list} and any(f.father in ${list} or f.mother in ${list} for f in families))` +
    ` or any(f.father in ${list} and f.mother in ${list} for f in families)`
  );
}

/** A child of the same family (Gramps' meaning: the same parents), or with
 * `half`, of a family with either parent of a chosen person. A chosen
 * person counts too, but only as a brother or sister of another chosen
 * person in the same family. */
function siblings(values: Values): string {
  const list = people(values);
  const sameFamily = `any(any(r.ref in ${list} for r in f.child_ref_list) for f in parent_families)`;
  let others = sameFamily;
  if (values.half === true) {
    const parents = walk("ancestors", list, "1");
    others = `any(f.father in ${parents} or f.mother in ${parents} for f in parent_families)`;
  }
  if (values.include === true) return `handle in ${list} or ${others}`;
  return (
    `(handle not in ${list} and ${others})` +
    ` or any(len([r for r in f.child_ref_list if r.ref in ${list}]) > 1 for f in parent_families)`
  );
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
  rule("ancestors", "Ancestors of", "IsAncestorOf", [PEOPLE, GENERATIONS, BIRTH_ONLY, INCLUDE],
    (v) => ancestorsLike(v, v.generations),
    "Parents, grandparents and so on, as many generations up as given (every generation when left empty). " +
    "Birth parents only leaves out adoptive, step and foster parents."),
  rule("descendants", "Descendants of", "IsDescendantOf", [PEOPLE, GENERATIONS, WITH_SPOUSES, INCLUDE],
    (v) => descendantsLike(v, v.generations),
    "Children, grandchildren and so on, as many generations down as given (every generation when left empty)."),
  rule("parents", "Parents of", "IsParentOf", [PEOPLE, BIRTH_ONLY, INCLUDE],
    (v) => ancestorsLike(v, "1"),
    "Birth parents only leaves out adoptive, step and foster parents."),
  rule("children", "Children of", "IsChildOf", [PEOPLE, WITH_SPOUSES, INCLUDE],
    (v) => descendantsLike(v, "1"),
    "With their spouses adds the children's spouses and partners."),
  rule("spouses", "Spouses and partners of", "IsSpouseOf", [PEOPLE, INCLUDE],
    spouses,
    "Everyone in a family with one of these people."),
  rule("siblings", "Brothers and sisters of", "IsSiblingOf", [PEOPLE, HALF, INCLUDE],
    siblings,
    "Children of the same parents, as in Gramps. Half-brothers and sisters share only one parent."),
];
