// "More details for the citation" in "Got a lead?" (#101): the fields the
// citation format in use writes out, asked for up front so they needn't
// be added to the source and citation one attribute at a time later.
//
// The fields come from the format itself (a tree template, or Gramps'
// Legacy/Enhanced written as templates), so whatever attributes a tree's
// templates name ("Film", "Item", "URL"...) are what's asked: there is no
// second list of attribute names to keep in step with them.
import { CITATION_TEMPLATE_ATTRIBUTE, sourceKind } from "../citationFormat";
import { ENHANCED_TEMPLATE, LEGACY_TEMPLATE, parseTemplate, templateExpressions, type CitationTemplate } from "../citationTemplateSyntax";
import { allCitationTemplates, chooseCitationFormat, type DisplaySettings, type SourceKind } from "../displaySettings";
import type { ChangeBuilder } from "./changes";
import { blank, type GrampsRecord } from "./records";

/** One detail to ask for: a plain field of the Source or Citation, or one
 * of its attributes (by the attribute's name). */
export interface DetailField {
  on: "source" | "citation";
  /** "field:<name>" or "attr:<attribute name>", unique per `on`. */
  key: string;
  label: string;
}

/** The plain fields worth asking for, by record, with their labels. The
 * source's title and the citation's page are asked already ("A short
 * title", "Where in it?"); confidence and repositories have their own
 * ways in. */
const PLAIN: Record<"source" | "citation", Record<string, string>> = {
  source: { author: "Author", pubinfo: "Publication info", abbrev: "Abbreviation" },
  citation: { page: "Page", date: "Date" },
};

const ATTRIBUTE = /^attribute_list\[\s*(['"])(.+?)\1\s*\]\.value$/;

/** The template a format choice writes with: a tree template, or the
 * built-in one it imitates. */
function templateOf(settings: DisplaySettings, requested: string, kind: SourceKind | null = null): { template: CitationTemplate; name: string | null } {
  const { choice } = chooseCitationFormat(settings, requested, kind);
  if (choice.template) return { template: choice.template, name: choice.template.name };
  return { template: choice.formatter === "enhanced" ? ENHANCED_TEMPLATE : LEGACY_TEMPLATE, name: null };
}

/** What one template expression asks of a record, if it's something the
 * guide can ask: `on` is where the expression is written ("source" for
 * the source line; the citation line can reach its source too). */
function fieldOf(expr: string, on: "source" | "citation"): DetailField | null {
  let target = on;
  let path = expr.trim();
  if (on === "citation" && path.startsWith("source.")) {
    target = "source";
    path = path.slice("source.".length);
  }
  const attr = ATTRIBUTE.exec(path);
  if (attr) return { on: target, key: `attr:${attr[2]}`, label: attr[2] };
  const label = PLAIN[target][path];
  return label ? { on: target, key: `field:${path}`, label } : null;
}

/** The details `template` writes out, source ones first, each once. */
export function detailFields(template: CitationTemplate): DetailField[] {
  const out: DetailField[] = [];
  for (const on of ["source", "citation"] as const) {
    let exprs: string[] = [];
    try {
      exprs = templateExpressions(parseTemplate(template[on]));
    } catch {
      continue; // a template that doesn't parse asks nothing
    }
    for (const expr of exprs) {
      const field = fieldOf(expr, on);
      if (field && !out.some((f) => f.on === field.on && f.key === field.key)) out.push(field);
    }
  }
  return out.sort((a, b) => (a.on === b.on ? 0 : a.on === "source" ? -1 : 1));
}

/** The formats a lead can choose for a new source, by name: the tree's
 * own templates and the built-in ones. */
export function formatChoices(settings: DisplaySettings): string[] {
  return allCitationTemplates(settings).map((tpl) => tpl.name);
}

/** The format a citation of `source` (a record, or null for a new one
 * with `requested` chosen) is written in: its template, its name (null
 * for a built-in), and the details it asks for. */
export function leadFormat(settings: DisplaySettings, source: GrampsRecord | null, requested = ""): { name: string | null; fields: DetailField[] } {
  const asked = source ? attributeOf(source, CITATION_TEMPLATE_ATTRIBUTE) : requested;
  const { template, name } = templateOf(settings, asked, sourceKind(source));
  return { name, fields: detailFields(template) };
}

/** The tree's own format's name, or null for a built-in. */
export function treeFormatName(settings: DisplaySettings): string | null {
  return templateOf(settings, "").name;
}

function attributeOf(record: GrampsRecord, type: string): string {
  const list = Array.isArray(record.attribute_list) ? (record.attribute_list as { type?: unknown; value?: unknown }[]) : [];
  const hit = list.find((a) => (a.type && typeof a.type === "object" ? (a.type as { string?: unknown }).string : a.type) === type);
  return typeof hit?.value === "string" ? hit.value.trim() : "";
}

/** A details entry for the guide's builders: `value` as typed; for the
 * citation's date, `date` is it read as a date. */
export interface DetailValue {
  on: "source" | "citation";
  key: string;
  value: string;
  date?: Record<string, unknown> | null;
}

/** Gramps' SrcAttributeType has no built-in values: every name is Custom (0). */
const SRC_ATTRIBUTE_CUSTOM = 0;

function addAttribute(b: ChangeBuilder, handle: string, name: string, value: string): void {
  b.push(handle, "attribute_list", blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: SRC_ATTRIBUTE_CUSTOM, string: name }, value }));
}

/** Writes the details given onto the lead's source (only when the guide
 * made it: an existing source isn't changed from here) and citation, and
 * names the source's format when it isn't the tree's own. Empty values
 * are left out. */
export function applyDetails(
  b: ChangeBuilder,
  made: { source: string | null; citation: string },
  details: DetailValue[],
  format: string | null = null,
): void {
  for (const d of details) {
    const handle = d.on === "source" ? made.source : made.citation;
    const value = d.value.trim();
    if (!handle || !value) continue;
    if (d.key.startsWith("attr:")) addAttribute(b, handle, d.key.slice(5), value);
    else if (d.key === "field:date") {
      if (d.date) b.set(handle, "date", d.date);
    } else b.set(handle, d.key.slice(6), value);
  }
  if (format && made.source) addAttribute(b, made.source, CITATION_TEMPLATE_ATTRIBUTE, format);
}
