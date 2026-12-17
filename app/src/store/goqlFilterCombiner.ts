/**
 * Combines selected GOQL filter presets (see ../data/gqlFilterPresets.ts)
 * into a single `where_expr` string, ready for gramps-web-api's `/query/`
 * endpoint -- one SQL round-trip for the whole combination, not one query
 * per preset. See project_goql_filter_system_design memory: we deliberately
 * don't use gramps-core's Rule/Optimizer handle-set approach (it solves a
 * different problem -- mixing GOQL with ordinary Python Rules inside a
 * desktop GenericFilter) and we never combine presets from two different
 * namespaces in one tree.
 */

import type { GqlFilterNamespace, GqlFilterPreset, GqlParamValue, GqlPresetParam } from "../data/gqlFilterPresets";
import { goqlHandleList, isPeopleStart, parsePeopleValue } from "../data/rulePeople";
import { ColumnRefError, expandColumnRefs } from "./goqlColumnRefs";
import { goqlTextValue } from "./goqlText";
import { viewForNamespace } from "./views";

import { t } from "../i18n/i18n";
export interface FilterPresetNode {
  kind: "preset";
  preset: GqlFilterPreset;
  /** Required iff preset.params is non-empty, keyed by each param's `name`. */
  values?: Record<string, string>;
}

export interface FilterAndNode {
  kind: "and";
  children: FilterNode[];
}

export interface FilterOrNode {
  kind: "or";
  children: FilterNode[];
}

export interface FilterNotNode {
  kind: "not";
  child: FilterNode;
}

export type FilterNode = FilterPresetNode | FilterAndNode | FilterOrNode | FilterNotNode;

export class FilterCombineError extends Error {}

/** A bare (optionally negative) whole number -- the only shape allowed
 * into a `type: "integer"` param's substitution below, spliced in raw
 * (unquoted). Rejecting anything else closes off expression injection via
 * a stray operator/paren in a supplied value (this is plain string
 * interpolation into `where_expr` text, not a parameterized query, so the
 * value itself must be shown to be inert before it's spliced in). */
const INTEGER_RE = /^-?\d+$/;

const DATETIME_RE = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2})(?:\s+(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?)?)?)?$/;

/** gramps-core's ChangedSinceBase.time_str_to_sec(): a date, optionally
 * with a time, missing parts filled with the earliest value, in local
 * time; Unix seconds, or null if it isn't that shape. */
export function datetimeParamToSeconds(raw: string): number | null {
  const m = DATETIME_RE.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1).map((v, i) => (v === undefined ? (i === 1 || i === 2 ? 1 : 0) : Number(v)));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null;
  const date = new Date(y, mo - 1, d, h, mi, sec);
  if (date.getMonth() !== mo - 1) return null; // e.g. 2020-02-31
  return Math.floor(date.getTime() / 1000);
}

/** A "gramps-type" param's whole condition: the type compared with its
 * name, which GOQL (0.5.20+) resolves to the standard type's value, or to
 * the class's Custom value plus the name -- GrampsType's own equality. */
function grampsTypeCondition(param: Extract<GqlPresetParam, { type: "gramps-type" }>, raw: string): string {
  return `(${param.field} == '${goqlTextValue(raw.trim())}')`;
}

function paramError(preset: GqlFilterPreset, param: GqlPresetParam, why: string): FilterCombineError {
  return new FilterCombineError(t('"{rule}", "{option}": {problem}').replace("{rule}", t(preset.label)).replace("{option}", t(param.label)).replace("{problem}", why));
}

function fillParam(preset: GqlFilterPreset, param: GqlPresetParam, raw: string): string {
  const bad = (why: string) => paramError(preset, param, why);
  switch (param.type) {
    case "integer":
      if (!INTEGER_RE.test(raw)) throw bad(t('must be a whole number (e.g. 1968), got "{value}"').replace("{value}", raw));
      if (param.min !== undefined && Number(raw) < param.min) throw bad(t("must be at least {min}, got {value}").replace("{min}", String(param.min)).replace("{value}", raw));
      return raw;
    case "string":
      // Escaped, not dropped, so "O'Neil" still matches O'Neil: a raw quote
      // would otherwise end the string literal early, or add GOQL of its own.
      if (raw === "") throw bad(t("needs a value"));
      return goqlTextValue(raw);
    case "regex": {
      try {
        new RegExp(raw);
      } catch {
        throw bad(t('isn\'t a valid regular expression: "{value}"').replace("{value}", raw));
      }
      // Backslashes doubled, so the pattern's own escapes (`\d`) survive
      // the string literal.
      if (raw === "") throw bad(t("needs a value"));
      return goqlTextValue(raw);
    }
    case "datetime": {
      const seconds = datetimeParamToSeconds(raw);
      if (seconds === null) throw bad(t('must be a date like 2024-05-01, optionally with a time like 2024-05-01 14:30, got "{value}"').replace("{value}", raw));
      return String(seconds);
    }
    case "choice":
      if (!param.options.some((o) => o.value === raw)) throw bad(t('must be one of the listed choices, got "{value}"').replace("{value}", raw));
      return raw;
    case "gramps-type":
      if (raw.trim() === "") throw bad(t("needs a type"));
      return grampsTypeCondition(param, raw);
    case "people": {
      const handles = parsePeopleValue(raw);
      if (typeof handles === "string") throw bad(t(handles));
      // Only build()'s rules (relationshipRules.ts) know how to start from
      // the home person or the bookmarks; a template gets one plain list.
      if (handles.some(isPeopleStart)) throw bad(t("can only list people chosen one by one here"));
      return goqlHandleList(handles);
    }
    case "flag":
      return parseFlag(preset, param, raw) ? "True" : "False";
  }
}

function parseFlag(preset: GqlFilterPreset, param: GqlPresetParam, raw: string): boolean {
  if (raw === "true") return true;
  if (raw === "false" || raw === "") return false;
  throw paramError(preset, param, t('must be on or off, got "{value}"').replace("{value}", raw));
}

/** A param's value for `build()`: checked the same way as for a
 * template, but a "people" list stays a list and a "flag" a boolean. */
function parseParam(preset: GqlFilterPreset, param: GqlPresetParam, raw: string): GqlParamValue {
  if (param.type === "people") {
    const handles = parsePeopleValue(raw);
    if (typeof handles === "string") throw paramError(preset, param, t(handles));
    return handles;
  }
  if (param.type === "flag") return parseFlag(preset, param, raw);
  return fillParam(preset, param, raw);
}

/** Whether a param may be left empty: a "flag" (empty is off) always; an
 * `optional` one only in a preset with `build()`. */
function mayBeEmpty(preset: GqlFilterPreset, param: GqlPresetParam): boolean {
  return param.type === "flag" || (param.optional === true && preset.build !== undefined);
}

/** A Custom Rule's column names (`Father`, stored as the column's id) as
 * the columns' current GOQL -- before its params are filled, so a param's
 * value can't add a column name. Shared rules may only use columns shared
 * with the tree. */
function expandPresetColumns(preset: GqlFilterPreset): string {
  if (!preset.expr.includes("`")) return preset.expr;
  try {
    return expandColumnRefs(preset.expr, viewForNamespace(preset.namespace).key, { sharedOnly: true });
  } catch (err) {
    if (err instanceof ColumnRefError) throw new FilterCombineError(t('"{rule}": {problem}').replace("{rule}", t(preset.label)).replace("{problem}", err.message));
    throw err;
  }
}

function fillParams(preset: GqlFilterPreset, values: Record<string, string> | undefined): string {
  const params = preset.params ?? [];
  const missing = (param: GqlPresetParam) =>
    new FilterCombineError(t('"{rule}" needs a value for "{option}"').replace("{rule}", t(preset.label)).replace("{option}", t(param.label)));
  if (preset.build) {
    const parsed: Record<string, GqlParamValue> = {};
    for (const param of params) {
      const raw = values?.[param.name] ?? "";
      if (raw === "" && param.type !== "flag") {
        if (!mayBeEmpty(preset, param)) throw missing(param);
        parsed[param.name] = undefined;
        continue;
      }
      parsed[param.name] = parseParam(preset, param, raw);
    }
    try {
      return preset.build(parsed);
    } catch (err) {
      // a builder's own check on its values ("From generation is more
      // than Generations"), shown like any other value mistake
      if (err instanceof FilterCombineError) throw err;
      throw new FilterCombineError(t('"{rule}": {problem}').replace("{rule}", t(preset.label)).replace("{problem}", err instanceof Error ? err.message : String(err)));
    }
  }
  let expr = expandPresetColumns(preset);
  for (const param of params) {
    const raw = values?.[param.name] ?? "";
    if (raw === "" && !mayBeEmpty(preset, param)) throw missing(param);
    expr = expr.split(`{${param.name}}`).join(fillParam(preset, param, raw));
  }
  return expr;
}

function renderPreset(node: FilterPresetNode): string {
  if (node.preset.unavailableReason) {
    throw new FilterCombineError(
      t("\"{name}\" can't be used: {reason}").replace("{name}", t(node.preset.label)).replace("{reason}", t(node.preset.unavailableReason)),
    );
  }
  if (!node.preset.supported) {
    throw new FilterCombineError(
      `"${node.preset.label}" has no GOQL translation yet${
        node.preset.notes ? ` (${node.preset.notes})` : ""
      }`,
    );
  }
  return `(${fillParams(node.preset, node.values)})`;
}

/** Every preset leaf reachable from `node`, for the namespace check below. */
function collectPresets(node: FilterNode, out: FilterPresetNode[] = []): FilterPresetNode[] {
  switch (node.kind) {
    case "preset":
      out.push(node);
      return out;
    case "not":
      return collectPresets(node.child, out);
    case "and":
    case "or":
      for (const child of node.children) {
        collectPresets(child, out);
      }
      return out;
  }
}

function render(node: FilterNode): string {
  switch (node.kind) {
    case "preset":
      return renderPreset(node);
    case "not":
      return `not (${render(node.child)})`;
    case "and":
    case "or": {
      if (node.children.length === 0) {
        throw new FilterCombineError(t('an "{kind}" group needs at least one condition').replace("{kind}", node.kind));
      }
      if (node.children.length === 1) {
        return render(node.children[0]);
      }
      const joiner = node.kind === "and" ? " and " : " or ";
      return `(${node.children.map(render).join(joiner)})`;
    }
  }
}

export interface CombinedFilter {
  namespace: GqlFilterNamespace;
  whereExpr: string;
}

/**
 * Combines a filter tree into one `where_expr` string. Throws
 * `FilterCombineError` if: the tree is empty, any leaf preset is
 * unsupported (see gqlFilterPresets.ts's `supported: false` entries), a
 * parameterized leaf is missing/has an invalid value, or leaves don't all
 * share one namespace -- combining across namespaces (e.g. a Person preset
 * with a Family preset) is out of scope by design, not just unimplemented.
 */
export function combineFilters(node: FilterNode): CombinedFilter {
  const presets = collectPresets(node);
  if (presets.length === 0) {
    throw new FilterCombineError(t("no filter presets selected"));
  }
  const namespace = presets[0].preset.namespace;
  const mismatched = presets.find((p) => p.preset.namespace !== namespace);
  if (mismatched) {
    throw new FilterCombineError(
      `can't combine a ${namespace} preset ("${presets[0].preset.label}") with a ` +
        `${mismatched.preset.namespace} preset ("${mismatched.preset.label}") in one filter`,
    );
  }
  return { namespace, whereExpr: render(node) };
}
