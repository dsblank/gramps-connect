/**
 * Human-readable summary of a FilterTree -- "Females AND (Widowed OR
 * Divorced)", using each rule's own preset *label*, not its compiled
 * GOQL (that's formatWhereExpr.ts's job, for the dialog's own read-only
 * preview). For ListHeader.tsx's own trigger row, so someone can tell
 * what's active without opening the Filters dialog at all.
 *
 * Walks the tree directly (structured data, unlike formatWhereExpr.ts's
 * string-scanning over an already-compiled expression) -- much simpler,
 * and naturally correct for nesting/negation since it's reading the same
 * shape goqlFilterTree.ts's own treeToFilterNode() does.
 */
import type { GqlFilterPreset, GqlPresetParam } from "../data/gqlFilterPresets";
import type { FilterRuleGroup, FilterRuleRow, FilterTree, FilterTreeNode } from "./goqlFilterTree";
import { PEOPLE_GROUPS, isPeopleStart, parseRuleStart } from "../data/rulePeople";
import { relationshipRules } from "../data/relationshipRules";
import { N_, t } from "../i18n/i18n";

/** Same "surfaced, not silently dropped" fallback RowView.tsx's own stale-
 * preset-id case uses. */
const UNKNOWN_LABEL = N_("Unknown rule");

/** A person's label for a "people" value, null if not found, undefined
 * if not known yet (personLabels.ts's getPersonLabel). */
export type PersonLabelOf = (handle: string) => string | null | undefined;

const RELATIONSHIP_RULES_BY_ID = new Map(relationshipRules.map((r) => [r.id, r] as const));

/** A rule kept in a "people" value (rulePeople.ts's `rule:` token), as a
 * phrase: "ancestors of bookmarked people, from generation 2". */
export function ruleStartText(token: string, labelOf?: PersonLabelOf): string {
  const inner = parseRuleStart(token);
  const preset = inner && RELATIONSHIP_RULES_BY_ID.get(inner.presetId);
  if (!inner || !preset) return t("another rule");
  const text = sentenceSummary(t(preset.label), preset.params ?? [], inner.values, labelOf);
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** One entry of a "people" value as words: a group's name, a rule as a
 * phrase (in parentheses if it has options of its own, so they don't
 * read as the outer rule's), or a person's label. */
function startName(h: string, labelOf: PersonLabelOf | undefined): string | null | undefined {
  if (h === PEOPLE_GROUPS.home) return t("the home person");
  if (h === PEOPLE_GROUPS.bookmarks) return t("bookmarked people");
  if (parseRuleStart(h)) {
    const text = ruleStartText(h, labelOf);
    return text.includes(", ") ? `(${text})` : text;
  }
  return labelOf?.(h);
}

/** Every chosen person's handle in a "people" value, including those in
 * a rule kept inside it, for loading their names. */
export function handlesInPeopleValue(raw: string): string[] {
  const out: string[] = [];
  for (const h of raw.split(/\s+/)) {
    if (!h) continue;
    const inner = parseRuleStart(h);
    if (inner) out.push(...handlesInPeopleValue(inner.values.people ?? ""));
    else if (!isPeopleStart(h)) out.push(h);
  }
  return out;
}

/** "Leonard Webb", "Leonard Webb and Mary Hale", "Leonard Webb and 2
 * others"; "3 people" while no name is known yet. */
function peopleText(raw: string, labelOf: PersonLabelOf | undefined): string {
  const handles = [...new Set(raw.split(/\s+/).filter((h) => h !== ""))];
  const names = handles.map((h) => startName(h, labelOf)).filter((n): n is string => !!n);
  if (names.length === 0) return handles.length === 1 ? t("1 person") : t("{count} people").replace("{count}", String(handles.length));
  const others = handles.length - 1;
  if (handles.length === 2 && names.length === 2) return t("{first} and {second}").replace("{first}", names[0]).replace("{second}", names[1]);
  if (others === 0) return names[0];
  return (others === 1 ? t("{first} and 1 other") : t("{first} and {count} others")).replace("{first}", names[0]).replace("{count}", String(others));
}

/** A rule with people, checkboxes or optional values, as one phrase:
 * "Descendants of Thomas Hale and 2 others, 3 generations, with their
 * spouses". A checkbox shows only when on; an empty optional value not
 * at all. */
function sentenceSummary(
  label: string, params: readonly GqlPresetParam[], values: Record<string, string> | undefined, labelOf: PersonLabelOf | undefined,
): string {
  let text = label;
  const extras: string[] = [];
  for (const p of params) {
    const raw = values?.[p.name] ?? "";
    if (p.type === "people") text += raw.trim() ? ` ${peopleText(raw, labelOf)}` : "";
    else if (p.type === "flag") { if (raw === "true") { const label = t(p.label); extras.push(label.charAt(0).toLowerCase() + label.slice(1)); } }
    else if (raw !== "") {
      extras.push(p.summary ? t(p.summary).replace("{}", raw) : p.type === "integer" ? `${raw} ${t(p.label).toLowerCase()}` : raw);
    }
  }
  return extras.length > 0 ? `${text}, ${extras.join(", ")}` : text;
}

function ruleSummary(
  row: FilterRuleRow, presetsById: ReadonlyMap<string, GqlFilterPreset>, labelOf: PersonLabelOf | undefined,
): string {
  const preset = presetsById.get(row.presetId);
  if (!preset) return t(UNKNOWN_LABEL);
  const params = preset.params ?? [];
  if (params.some((p) => p.type === "people" || p.type === "flag" || p.optional)) {
    const text = sentenceSummary(t(preset.label), params, row.values, labelOf);
    return row.negate ? `NOT ${text}` : text;
  }
  // Only appends filled-in values, and only when *every* param has one --
  // a still-being-edited row with some params blank just shows the bare
  // label, same "not ready to compile yet" state combineFilterTree()
  // itself would reject rather than half-render.
  // A choice shows its label ("more than", "High"), not its stored value,
  // and reads straight into the next value ("more than 3") without "and".
  let values = "";
  if (params.length > 0 && params.every((p) => row.values?.[p.name])) {
    params.forEach((p, i) => {
      const raw = row.values![p.name];
      const option = p.type === "choice" ? p.options.find((o) => o.value === raw) : undefined;
      const shown = option ? t(option.label) : raw;
      const joiner = i === 0 ? " " : params[i - 1].type === "choice" ? " " : ` ${t("and")} `;
      values += joiner + shown;
    });
  }
  const text = `${t(preset.label)}${values}`;
  return row.negate ? `NOT ${text}` : text;
}

function ruleGroupSummary(
  group: FilterRuleGroup, presetsById: ReadonlyMap<string, GqlFilterPreset>, labelOf: PersonLabelOf | undefined,
): string {
  const parts = group.children.map((child) => nodeSummary(child, presetsById, labelOf)).filter((s) => s.length > 0);
  if (parts.length === 0) return "";
  const joiner = group.connector === "and" ? " AND " : " OR ";
  const joined = parts.length === 1 ? parts[0] : `(${parts.join(joiner)})`;
  return group.negate ? `NOT ${joined}` : joined;
}

/** Checks `"rule-group"` explicitly rather than assuming "anything that
 * isn't a rule must be one" -- this is a best-effort display summary over
 * a tree that round-trips through Saved Filter Media JSON
 * (savedFilterMedia.ts), so a node whose `kind` predates a future rename
 * (or is otherwise unrecognized) contributes nothing rather than crashing
 * on a `.children` that isn't there, same "surfaced as empty, never
 * thrown" posture UNKNOWN_LABEL above already takes for a missing
 * preset. */
function nodeSummary(
  node: FilterTreeNode, presetsById: ReadonlyMap<string, GqlFilterPreset>, labelOf: PersonLabelOf | undefined,
): string {
  if (node.kind === "rule") return ruleSummary(node, presetsById, labelOf);
  if (node.kind === "rule-group") return ruleGroupSummary(node, presetsById, labelOf);
  return "";
}

/** `""` for an empty tree (root rule group with no children) -- callers
 * should treat that the same as "nothing to show", same as
 * `countRules(tree) === 0`. `labelOf` names the people a Relationships
 * rule stores by handle; without it, or before a name is known, they're
 * counted ("3 people"). */
export function summarizeFilterTree(
  tree: FilterTree, presets: readonly GqlFilterPreset[], labelOf?: PersonLabelOf,
): string {
  const presetsById = new Map(presets.map((p) => [p.id, p] as const));
  return ruleGroupSummary(tree.root, presetsById, labelOf);
}

/** Every handle the tree's "people" values hold, for loading their names
 * (personLabels.ts) before summarizing. */
export function peopleInTree(tree: FilterTree, presets: readonly GqlFilterPreset[]): string[] {
  const presetsById = new Map(presets.map((p) => [p.id, p] as const));
  const out = new Set<string>();
  const visit = (node: FilterTreeNode): void => {
    if (node.kind === "rule-group") {
      node.children.forEach(visit);
      return;
    }
    if (node.kind !== "rule") return;
    for (const p of presetsById.get(node.presetId)?.params ?? []) {
      if (p.type !== "people") continue;
      for (const h of handlesInPeopleValue(node.values?.[p.name] ?? "")) out.add(h);
    }
  };
  visit(tree.root);
  return [...out];
}
