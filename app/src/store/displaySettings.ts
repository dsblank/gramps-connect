// Per-tree display settings (date format, name format, place formats) --
// the gramps-connect side of Gramps desktop's Edit > Preferences > Display/
// Places tabs. gramps-web-api applies its *own process's* gramps.ini to
// everything it formats and exposes no endpoint to change that (config is a
// per-process global; see DISPLAY_SETTINGS_PLAN.md), so these settings are
// honored client-side instead and stored in the one place the server keeps
// arbitrary per-tree JSON: GET/PUT /api/trees/-/config (TreeConfigResource,
// a free-form blob in the user DB that nothing server-side reads back).
//
// Everything lives under one versioned `display` key, so other keys in the
// blob (ours later, or anyone else's) are left alone: PUT replaces the
// *whole* blob, hence saveDisplaySettings()'s read-modify-write. Reading
// needs only tree membership; writing needs EditTree (Owner and up), which
// is also exactly who can open Administration, where the editor lives.
//
// Cached per page load: switching trees reloads the page (ManageTreesDialog.
// tsx, UserManagementPanel.tsx), so there's no tree-switch invalidation to
// do. Plain-module + useSyncExternalStore, same shape as i18n.ts.
import { useEffect, useSyncExternalStore } from "react";
import { DateFormat, getLocale } from "@gramps-connect/gramps-date";
import { API_BASE } from "../config";
import { getToken } from "../auth/auth";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { ENHANCED_TEMPLATE, LEGACY_TEMPLATE, parseTemplate, SITE_TEMPLATES, STARTER_TEMPLATES } from "./citationTemplateSyntax";

import { N_, t } from "../i18n/i18n";
import { DEFAULT_SURNAME_GUESSING, isSurnameGuessing, type SurnameGuessing } from "./surnameGuessing";
import { DEFAULT_LIVING, normalizeLiving, type LivingSettings } from "./lifeEstimate/limits";
/** One entry of Gramps' place_formats.xml (gen/display/place.py's
 * PlaceFormat). `levels` is desktop's slice syntax ("1:", ":-1", "p" offsets
 * relative to the populated place); `street` is 0 none, 1 "Number Street",
 * 2 "Street Number" -- editplaceformat.glade's combo order. */
export interface PlaceFormatDef {
  name: string;
  levels: string;
  language: string;
  street: 0 | 1 | 2;
  reverse: boolean;
}

/** Object types that get a Gramps ID, as gramps.ini's iprefix..nprefix
 * cover them. */
export type IdType = "person" | "family" | "event" | "place" | "source" | "citation" | "repository" | "media" | "note";
export const ID_TYPES: IdType[] = ["person", "family", "event", "place", "source", "citation", "repository", "media", "note"];

export interface DisplaySettings {
  version: 1;
  date: {
    /** One of the six formats every language has (DateFormat), each
     * language writing it its own way. */
    format: DateFormat;
    /** Formats only one language has (German 6, "Numerisch mit führenden
     * Nullen"; French 4/5/8): gramps-date locale code -> that language's
     * own format number. Applies to that language only; everyone else keeps
     * `format`. */
    byLanguage: Readonly<Record<string, number>>;
    /** Desktop's behavior.date-about-range: how many years either side an
     * "about" (or estimated) date reaches when matched against another
     * date, e.g. by the Places tree's date control. */
    aboutRange: number;
  };
  /** A Gramps name format *string* ("%f %l %s"): applied client-side by
   * nameDisplay.ts, and sent as gramps-web-api's `name_format` request arg
   * (a string, not a format number) for names the server formats. ""
   * means Default, DEFAULT_NAME_FORMAT. `surnames` is what a new child or
   * parent's surname starts as (surnameGuess.ts). */
  name: { format: string; surnames: SurnameGuessing };
  place: {
    /** Desktop's preferences.place-auto: true formats places from their
     * hierarchy, false shows each place's stored `title`. */
    auto: boolean;
    /** Index into `formats`. */
    active: number;
    formats: PlaceFormatDef[];
  };
  /** Gramps ID templates for new records ("I%04d"), per type; "" lets the
   * server number it with Gramps' built-in templates (I%04d, F%04d, ...,
   * never its gramps.ini's -- see grampsIds.ts). Not display, despite
   * the key: the Preferences tab holds both (see grampsIds.ts). */
  ids: Record<IdType, string>;
  living: LivingSettings;
  /** Desktop's preferences.citation-formatter equivalent: how the
   * Citation and Source panels write a citation out. `formatter` is a
   * built-in (citationFormat.ts) or the id of one of `templates`
   * (citationTemplate.ts). */
  citation: {
    formatter: string;
    templates: TreeCitationTemplate[];
    /** The citation elements (as Evidence Explained calls them): what
     * templates are written with and pasted citations are split into, in
     * the marking toolbar's order, each with the name it's shown and
     * written by (citationMarks.ts's part keys: "source:title",
     * "citation:attr:URL", ...). */
    elements: CitationElement[];
    /** How much of a pasted citation a format's own words must cover, in
     * percent, for it to count as recognised (citationMarks.ts). */
    minCoverage: number;
    /** ... and how many times the next template's share it must be,
     * the next one that reads the text differently (citationMarks.ts). */
    minLead: number;
    /** A template for each kind of source: the Media type of a source's
     * first repository reference ("Newspaper", "Book", ...) and the
     * format its citations use when neither they nor the source chose
     * one. `formatter` is as above: a built-in or a template's id. */
    byMediaType: MediaTypeFormat[];
    /** A template for one repository: what the citations of every source
     * whose first repository it is use when neither they nor the source
     * chose one, before byMediaType. Kept here because a Gramps
     * Repository has no attributes to keep it on. */
    byRepository: RepositoryFormat[];
  };
}

/** One repository and the format its sources' citations use. Its handle
 * only: everyone in the tree can read these settings, and the name of a
 * private repository isn't for all of them. */
export interface RepositoryFormat {
  repository: string;
  formatter: string;
}

/** One kind of source and the format its citations use (see byMediaType). */
export interface MediaTypeFormat {
  mediaType: string;
  formatter: string;
}

/** One citation element: a template's blank and a piece of a pasted citation. */
export interface CitationElement {
  key: string;
  name: string;
}

/** What a part key may be: a source or citation field the paste reads
 * back, the repository's name or call number, or any attribute. */
export const CITATION_ELEMENT_KEY = /^(source:(title|author|pubinfo|abbrev)|repo:(name|call)|citation:(page|date|confidence)|(source|citation):attr:[^:].{0,59})$/;

export const DEFAULT_CITATION_ELEMENTS: CitationElement[] = [
  { key: "source:title", name: N_("Title") },
  { key: "source:author", name: N_("Author") },
  { key: "source:pubinfo", name: N_("Publisher, year") },
  { key: "source:abbrev", name: N_("Short title") },
  { key: "source:attr:Medium", name: N_("Kind of record") },
  { key: "repo:name", name: N_("Website or archive") },
  { key: "repo:call", name: N_("Call number") },
  { key: "source:attr:Original", name: N_("Where the original is") },
  { key: "citation:attr:Item", name: N_("What the record is") },
  { key: "citation:page", name: N_("Page or number") },
  { key: "citation:attr:URL", name: N_("Web address") },
  { key: "citation:attr:Accessed", name: N_("Date looked at") },
  { key: "citation:date", name: N_("Date of the record") },
  { key: "citation:attr:Original", name: N_("Original record") },
  { key: "citation:attr:Contributor", name: N_("Contributor") },
  { key: "citation:confidence", name: N_("Confidence") },
];
/** A share alone couldn't tell FamilySearch's real Copy Citation (its
 * own words 10% of the text) from Online record fitting a Wikipedia
 * citation loosely (10%); the lead over the next template can (6x against
 * 1.3x). So: at least 5%, and 3x the next (scripts/citation-quality). */
export const DEFAULT_MIN_COVERAGE = 5;
export const DEFAULT_MIN_LEAD = 3;
export const isValidMinCoverage = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 90;
export const isValidMinLead = (v: unknown): v is number => typeof v === "number" && v >= 1 && v <= 20;

/** Element `key`'s name in `elements`, else -- an attribute no element
 * names -- the attribute's own name. */
export function citationElementName(elements: CitationElement[], key: string): string {
  return elements.find((p) => p.key === key)?.name ?? key.split(":").pop() ?? key;
}

/** Which of Gramps' citation formatters to imitate (citationFormat.ts):
 * "legacy" is the one Gramps ships, "enhanced" the CiteEnhanced addon. */
export type CitationFormatter = "legacy" | "enhanced";
export const CITATION_FORMATTERS: CitationFormatter[] = ["legacy", "enhanced"];

export function isBuiltinFormatter(formatter: string): formatter is CitationFormatter {
  return (CITATION_FORMATTERS as string[]).includes(formatter);
}

/** A tree's own citation template (citationTemplateSyntax.ts): a source
 * line written against the Source, a citation line against the Citation. */
export interface TreeCitationTemplate {
  id: string;
  name: string;
  source: string;
  citation: string;
}

/** A built-in template's id: never a tree template's (those have no ":"). */
export const builtinTemplateId = (name: string) => `builtin:${name}`;
export const isBuiltinTemplateId = (id: string) => id.startsWith("builtin:");

/** The templates that come with the app -- the website formats, then the
 * general ones -- always available by name, like Legacy and Enhanced.
 * They change with the app; a tree that wants one fixed makes its own
 * copy (a tree template of the same name wins). */
export const BUILTIN_TEMPLATES: (TreeCitationTemplate & { group: "website" | "general"; description: string })[] = [
  ...SITE_TEMPLATES.map((st) => ({ ...st, group: "website" as const })),
  ...STARTER_TEMPLATES.map((st) => ({ ...st, group: "general" as const })),
].map((st) => ({ id: builtinTemplateId(st.name), name: st.name, source: st.source, citation: st.citation, group: st.group, description: st.description }));

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The built-in templates the tree hasn't replaced with its own copy. */
export function builtinTemplatesFor(settings: DisplaySettings): typeof BUILTIN_TEMPLATES {
  return BUILTIN_TEMPLATES.filter((b) => !settings.citation.templates.some((tpl) => sameName(tpl.name, b.name)));
}

/** Every template the tree can format with: its own, then the built-ins
 * it hasn't replaced. */
export function allCitationTemplates(settings: DisplaySettings): TreeCitationTemplate[] {
  return [...settings.citation.templates, ...builtinTemplatesFor(settings)];
}

/** What pasted citations are read with: every template, then Gramps' own
 * Legacy and Enhanced as templates (what Gramps' reports write), unless
 * the tree has a template of the same name. */
export function readingTemplates(settings: DisplaySettings): TreeCitationTemplate[] {
  const all = allCitationTemplates(settings);
  const own = CITATION_FORMATTERS.map((f) => ({ id: f, name: BUILTIN_NAMES[f], ...(f === "legacy" ? LEGACY_TEMPLATE : ENHANCED_TEMPLATE) }));
  return [...all, ...own.filter((o) => !all.some((tpl) => sameName(tpl.name, o.name)))];
}

/** The template `formatter` (a built-in's or a template's id) names, or
 * null for Legacy, Enhanced or an id nothing has. A built-in chosen by id
 * falls to the tree's copy of the same name, if it has one. */
function templateForFormatter(settings: DisplaySettings, formatter: string): TreeCitationTemplate | null {
  if (isBuiltinFormatter(formatter)) return null;
  const own = settings.citation.templates.find((tpl) => tpl.id === formatter);
  if (own) return own;
  const builtin = BUILTIN_TEMPLATES.find((b) => b.id === formatter);
  return builtin ? allCitationTemplates(settings).find((tpl) => sameName(tpl.name, builtin.name)) ?? null : null;
}

/** The template `settings` format citations with, or null for Legacy or
 * Enhanced. */
export function activeCitationTemplate(settings: DisplaySettings): TreeCitationTemplate | null {
  return templateForFormatter(settings, settings.citation.formatter);
}

/** The format `formatter` (a built-in's or a template's id) names, or
 * null when nothing has it. */
function formatterChoice(settings: DisplaySettings, formatter: string): CitationFormatChoice | null {
  if (isBuiltinFormatter(formatter)) return { formatter, template: null };
  const template = templateForFormatter(settings, formatter);
  return template ? { formatter: null, template } : null;
}

/** The format the tree uses for sources of `mediaType` (ignoring case),
 * or null when it sets none. */
function mediaTypeChoice(settings: DisplaySettings, mediaType: string): { choice: CitationFormatChoice; mediaType: string } | null {
  if (!mediaType.trim()) return null;
  const entry = settings.citation.byMediaType.find((e) => sameName(e.mediaType, mediaType));
  const choice = entry && formatterChoice(settings, entry.formatter);
  return choice ? { choice, mediaType: entry.mediaType } : null;
}

/** The format the tree uses for sources from the repository with this
 * handle, or null when it sets none. */
export function repositoryChoice(settings: DisplaySettings, repository: string): CitationFormatChoice | null {
  const entry = repository ? settings.citation.byRepository.find((e) => e.repository === repository) : undefined;
  return entry ? formatterChoice(settings, entry.formatter) : null;
}

/** What a source's own details say about its format when nobody chose
 * one: see sourceKind in citationFormat.ts. */
export interface SourceKind {
  /** Its first repository's handle, "" for none. */
  repository: string;
  /** The Media type it has there, "" for none. */
  mediaType: string;
}

/** How one citation is formatted: a built-in, or a tree template. */
export type CitationFormatChoice =
  | { formatter: CitationFormatter; template: null }
  | { formatter: null; template: TreeCitationTemplate };

/** What a record or setting asking for Legacy or Enhanced says: their
 * English names, whatever language the app is in. */
export const BUILTIN_NAMES: Record<CitationFormatter, string> = { legacy: "Legacy", enhanced: "Enhanced" };

/** The format a record asks for by name (its "Citation template"
 * attribute: a tree template's name, a built-in one's, or Legacy/Enhanced, ignoring case
 * and surrounding spaces), else the one the tree sets for its source's
 * repository, else for its media type (`kind`, from sourceKind in
 * citationFormat.ts), else the tree's default. `unknown` is the name asked for when nothing has it (a renamed
 * or deleted template), so the panel can say why it wasn't used;
 * `byMediaType` is the kind of source, as the tree's setting spells it,
 * when that setting chose the format; `byRepository` is true when the
 * repository's did. */
export function chooseCitationFormat(
  settings: DisplaySettings,
  requested: string,
  kind: SourceKind | null = null,
): { choice: CitationFormatChoice; unknown: string | null; byMediaType: string | null; byRepository: boolean } {
  const wanted = requested.trim().toLowerCase();
  if (wanted) {
    const template = allCitationTemplates(settings).find((tpl) => tpl.name.trim().toLowerCase() === wanted);
    if (template) return { choice: { formatter: null, template }, unknown: null, byMediaType: null, byRepository: false };
    // Also by the name in this language, which the Template dialog once stored.
    const builtin = CITATION_FORMATTERS.find((f) => [BUILTIN_NAMES[f], t(BUILTIN_NAMES[f])].some((name) => name.toLowerCase() === wanted));
    if (builtin) return { choice: { formatter: builtin, template: null }, unknown: null, byMediaType: null, byRepository: false };
  }
  const unknown = wanted ? requested.trim() : null;
  const byRepository = repositoryChoice(settings, kind?.repository ?? "");
  if (byRepository) return { choice: byRepository, unknown, byMediaType: null, byRepository: true };
  const byType = mediaTypeChoice(settings, kind?.mediaType ?? "");
  if (byType) return { choice: byType.choice, unknown, byMediaType: byType.mediaType, byRepository: false };
  const template = activeCitationTemplate(settings);
  const fallback: CitationFormatChoice = template
    ? { formatter: null, template }
    : { formatter: isBuiltinFormatter(settings.citation.formatter) ? settings.citation.formatter : "legacy", template: null };
  return { choice: fallback, unknown, byMediaType: null, byRepository: false };
}

/** The name of the format the tree uses by default ("Legacy", a template's name). */
export function treeFormatName(settings: DisplaySettings): string {
  const { choice } = chooseCitationFormat(settings, "");
  return choice.template ? choice.template.name : BUILTIN_NAMES[choice.formatter];
}

function parses(template: string): boolean {
  try {
    parseTemplate(template);
    return true;
  } catch {
    return false;
  }
}

/** The stored elements, each key once, or the defaults when none are stored. */
function normalizeCitationElements(raw: unknown): CitationElement[] {
  if (!Array.isArray(raw)) return DEFAULT_CITATION_ELEMENTS;
  const seen = new Set<string>();
  return raw
    .filter((p): p is CitationElement => !!p && typeof p.key === "string" && typeof p.name === "string")
    .map((p) => ({ key: p.key, name: p.name.trim() }))
    .filter((p) => CITATION_ELEMENT_KEY.test(p.key) && p.name && !seen.has(p.key) && !!seen.add(p.key));
}

function normalizeCitationTemplate(raw: unknown): TreeCitationTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const { id, name, source, citation } = r;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || isBuiltinFormatter(id)) return null;
  if (typeof name !== "string" || !name.trim()) return null;
  if (typeof source !== "string" || typeof citation !== "string" || !parses(source) || !parses(citation)) return null;
  return { id, name: name.trim(), source, citation };
}

/** The stored kinds of source with a format each: each kind once
 * (ignoring case), and only formats there are. */
function normalizeByMediaType(raw: unknown, isFormatter: (id: string) => boolean): MediaTypeFormat[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter((e): e is MediaTypeFormat => !!e && typeof e.mediaType === "string" && typeof e.formatter === "string")
    .map((e) => ({ mediaType: e.mediaType.trim(), formatter: e.formatter }))
    .filter((e) => e.mediaType && e.mediaType.length <= 60 && isFormatter(e.formatter))
    .filter((e) => !seen.has(e.mediaType.toLowerCase()) && !!seen.add(e.mediaType.toLowerCase()));
}

/** The stored repositories with a format each: each once, and only
 * formats there are. */
function normalizeByRepository(raw: unknown, isFormatter: (id: string) => boolean): RepositoryFormat[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter((e): e is RepositoryFormat => !!e && typeof e.repository === "string" && !!e.repository && typeof e.formatter === "string" && isFormatter(e.formatter))
    .map(({ repository, formatter }) => ({ repository, formatter }))
    .filter((e) => !seen.has(e.repository) && !!seen.add(e.repository));
}

/** A fresh id for a tree citation template. */
export function newTemplateId(): string {
  return `tpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Gramps' own default for behavior.date-about-range. */
export const DEFAULT_DATE_ABOUT_RANGE = 50;

export function isValidAboutRange(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 200;
}

/** Desktop's built-in format 0 -- PlaceDisplay.__init__'s fallback when
 * there's no place_formats.xml, and not editable in its format editor. */
export const FULL_PLACE_FORMAT: PlaceFormatDef = { name: N_("Full"), levels: ":", language: "", street: 0, reverse: false };

/** Desktop's own default name format, "Surname, Given Suffix" (Name.LNFN)
 * -- what Gramps uses when preferences.name-format is unset, and what the
 * Default name format means here. Not the server's gramps.ini format: no
 * endpoint exposes that, and the app formats most names itself. */
export const DEFAULT_NAME_FORMAT = "%l, %f %s";

/** DAY_SHORT_MONTH_YEAR is what views.ts/summary.ts/visualData.ts showed
 * before there were settings. */
export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  version: 1,
  date: { format: DateFormat.DAY_SHORT_MONTH_YEAR, byLanguage: {}, aboutRange: DEFAULT_DATE_ABOUT_RANGE },
  name: { format: "", surnames: DEFAULT_SURNAME_GUESSING },
  place: { auto: true, active: 0, formats: [FULL_PLACE_FORMAT] },
  ids: Object.fromEntries(ID_TYPES.map((type) => [type, ""])) as Record<IdType, string>,
  living: DEFAULT_LIVING,
  citation: { formatter: "legacy", templates: [], elements: DEFAULT_CITATION_ELEMENTS, minCoverage: DEFAULT_MIN_COVERAGE, minLead: DEFAULT_MIN_LEAD, byMediaType: [], byRepository: [] },
};

/** Desktop's own defaults (gen/config.py's preferences.*prefix). */
export const GRAMPS_DEFAULT_ID_TEMPLATES: Record<IdType, string> = {
  person: "I%04d",
  family: "F%04d",
  event: "E%04d",
  place: "P%04d",
  source: "S%04d",
  citation: "C%04d",
  repository: "R%04d",
  media: "O%04d",
  note: "N%04d",
};

/** Desktop's ID templates take exactly one integer field, Python
 * %-style: "I%04d", "P%d", "ID-%05d-x". */
export function isValidIdTemplate(template: string): boolean {
  return /^[^%]*%0?\d*d[^%]*$/.test(template);
}

export interface NameFormatOption {
  /** Desktop's format number: 0 and up built-in, negative custom. */
  number: number;
  name: string;
  format: string;
}

/** gen/display/name.py's NameDisplay.STANDARD_FORMATS minus the deprecated
 * "Patronymic, Given" -- GET /api/name-formats/ returns only the tree's
 * *custom* formats (db.name_formats), never these. Numbers are Name.DEF/
 * LNFN/FN/FNLN/LNFNP, which is what a desktop gramps.ini's
 * preferences.name-format refers to. */
export const BUILTIN_NAME_FORMATS: NameFormatOption[] = [
  { number: 0, name: N_("Default"), format: "" },
  { number: 1, name: N_("Surname, Given Suffix"), format: "%l, %f %s" },
  { number: 4, name: N_("Given"), format: "%f" },
  { number: 2, name: N_("Given Surname Suffix"), format: "%f %l %s" },
  { number: 5, name: N_("Main Surnames, Given Patronymic Suffix Prefix"), format: "%1m %2m %o, %f %1y %s %0m" },
];

// Same character set as gramps-web-api's NAME_FORMAT_REGEXP (const.py) --
// anything else 422s every request that sends it.
const NAME_FORMAT_RE = /^(%[%tTfFlLcCxXiImMyYoOrRpPqQsSnNgG]|%[0-2][mMyY]|[ "',.:;\][(){}&@])*$/;

export function isValidNameFormat(format: string): boolean {
  return NAME_FORMAT_RE.test(format);
}

function normalizePlaceFormat(raw: unknown): PlaceFormatDef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || typeof r.levels !== "string") return null;
  const street = r.street === 1 || r.street === 2 ? r.street : 0;
  return {
    name: r.name,
    levels: r.levels,
    language: typeof r.language === "string" ? r.language : "",
    street,
    reverse: r.reverse === true,
  };
}

/** Tolerant reader for whatever's stored -- missing or malformed pieces fall
 * back to their defaults individually, so one bad field (hand-edited blob,
 * older/newer version) never takes the rest down with it. */
export function normalizeDisplaySettings(raw: unknown): DisplaySettings {
  const d = DEFAULT_DISPLAY_SETTINGS;
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, any>;

  const dateFormat = r.date?.format;
  const byLanguage = Object.fromEntries(
    Object.entries((r.date?.byLanguage ?? {}) as Record<string, unknown>).filter(
      ([lang, index]) => /^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang) && Number.isInteger(index) && (index as number) >= 0,
    ),
  ) as Record<string, number>;
  const date = {
    byLanguage,
    format: typeof dateFormat === "number" && dateFormat in DateFormat ? (dateFormat as DateFormat) : d.date.format,
    aboutRange: isValidAboutRange(r.date?.aboutRange) ? r.date.aboutRange : d.date.aboutRange,
  };

  const nameFormat = r.name?.format;
  const name = {
    format: typeof nameFormat === "string" && isValidNameFormat(nameFormat) ? nameFormat : d.name.format,
    surnames: isSurnameGuessing(r.name?.surnames) ? r.name.surnames : d.name.surnames,
  };

  const custom = Array.isArray(r.place?.formats)
    ? (r.place.formats as unknown[]).map(normalizePlaceFormat).filter((f): f is PlaceFormatDef => !!f)
    : [];
  // Format 0 is always desktop's fixed "Full", whatever's stored there.
  const formats = [FULL_PLACE_FORMAT, ...custom.slice(1)];
  const active = r.place?.active;
  const place = {
    auto: typeof r.place?.auto === "boolean" ? r.place.auto : d.place.auto,
    active: Number.isInteger(active) && active >= 0 && active < formats.length ? active : 0,
    formats,
  };

  const ids = Object.fromEntries(
    ID_TYPES.map((type) => {
      const value = r.ids?.[type];
      return [type, typeof value === "string" && isValidIdTemplate(value) ? value : ""];
    }),
  ) as Record<IdType, string>;

  const living = normalizeLiving(r.living);

  const seenIds = new Set<string>();
  const templates = (Array.isArray(r.citation?.templates) ? (r.citation.templates as unknown[]) : [])
    .map(normalizeCitationTemplate)
    .filter((tpl): tpl is TreeCitationTemplate => !!tpl && !seenIds.has(tpl.id) && !!seenIds.add(tpl.id));
  const formatter = r.citation?.formatter;
  const isFormatter = (id: string) => isBuiltinFormatter(id) || templates.some((tpl) => tpl.id === id) || BUILTIN_TEMPLATES.some((b) => b.id === id);
  const citation = {
    formatter: typeof formatter === "string" && isFormatter(formatter) ? formatter : d.citation.formatter,
    templates,
    elements: normalizeCitationElements(r.citation?.elements),
    minCoverage: isValidMinCoverage(r.citation?.minCoverage) ? r.citation.minCoverage : DEFAULT_MIN_COVERAGE,
    minLead: isValidMinLead(r.citation?.minLead) ? r.citation.minLead : DEFAULT_MIN_LEAD,
    byMediaType: normalizeByMediaType(r.citation?.byMediaType, isFormatter),
    byRepository: normalizeByRepository(r.citation?.byRepository, isFormatter),
  };

  return { version: 1, date, name, place, ids, living, citation };
}

// -- Date format per language --

/** The language's own format number in effect for `localeCode`: its
 * language-only choice if it has one, else the shared format as that
 * language numbers it. */
export function grampsFormatFor(settings: DisplaySettings, localeCode: string): number {
  const own = settings.date.byLanguage[localeCode];
  const locale = getLocale(localeCode);
  if (own !== undefined && own < locale.formatNames.length) return own;
  return locale.formatIndex[settings.date.format] ?? settings.date.format;
}

/** The shared DateFormat a language's format number stands for, if it's one
 * of the six every language has; undefined for a language-only format. */
export function sharedFormatFor(localeCode: string, index: number): DateFormat | undefined {
  const entry = Object.entries(getLocale(localeCode).formatIndex).find(([, i]) => i === index);
  return entry ? (Number(entry[0]) as DateFormat) : undefined;
}

/** Picking the language's format number `index`: one of the six becomes the
 * shared format (everyone gets it, in their own language) and clears this
 * language's own choice; a language-only one is kept for this language
 * alone. */
export function chooseGrampsFormat(settings: DisplaySettings, localeCode: string, index: number): DisplaySettings {
  const { [localeCode]: _previous, ...others } = settings.date.byLanguage;
  const shared = sharedFormatFor(localeCode, index);
  return {
    ...settings,
    date: shared !== undefined
      ? { ...settings.date, format: shared, byLanguage: others }
      : { ...settings.date, byLanguage: { ...others, [localeCode]: index } },
  };
}

// -- REST --

export async function fetchTreeConfig(token: string): Promise<Record<string, unknown>> {
  const res = await apiFetch(`${API_BASE}/api/trees/-/config`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const body = await res.json();
  return body && typeof body === "object" && !Array.isArray(body) ? body : {};
}

/** Replaces the whole blob: change a copy fetched just before. */
export async function putTreeConfig(token: string, config: Record<string, unknown>): Promise<void> {
  const res = await apiFetch(`${API_BASE}/api/trees/-/config`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

// NameDisplay._gen_cooked_func's code -> English keyword table
// (gen/display/name.py). Desktop's name-format editor stores custom formats
// with these words ("SURNAME, given (common)"), and only turns them into
// %-codes at display time -- but gramps-web-api's name_format arg is
// validated as %-codes only, so the conversion has to happen here.
const NAME_KEYWORDS: [code: string, keyword: string][] = [
  ["t", "title"], ["f", "given"], ["l", "surname"], ["s", "suffix"], ["c", "call"],
  ["x", "common"], ["i", "initials"], ["m", "primary"], ["0m", "primary[pre]"],
  ["1m", "primary[sur]"], ["2m", "primary[con]"], ["y", "patronymic"], ["0y", "patronymic[pre]"],
  ["1y", "patronymic[sur]"], ["2y", "patronymic[con]"], ["o", "notpatronymic"], ["r", "rest"],
  ["p", "prefix"], ["q", "rawsurnames"], ["n", "nickname"], ["g", "familynick"],
];

/** _make_fn's English keyword pass: longest keyword first (so
 * "notpatronymic" goes before "patronymic"), each in lower/Title/UPPER case,
 * UPPER mapping to the upper-case code. A format wrapped in double quotes is
 * literal %-codes in Gramps and passes through untouched. Translated
 * keywords (desktop in another language) aren't known here and are left
 * as-is -- isValidNameFormat() then rejects the result. */
export function nameKeywordsToCodes(format: string): string {
  if (format.length > 2 && format.startsWith('"') && format.endsWith('"')) return format.slice(1, -1);
  const sorted = [...NAME_KEYWORDS].sort(([, a], [, b]) => b.length - a.length || (a < b ? 1 : a > b ? -1 : 0));
  let result = format;
  for (const [code, keyword] of sorted) {
    const title = keyword.charAt(0).toUpperCase() + keyword.slice(1);
    result = result
      .split(keyword).join(`%${code}`)
      .split(title).join(`%${code}`)
      .split(keyword.toUpperCase()).join(`%${code.toUpperCase()}`);
  }
  return result;
}

export interface CustomNameFormat extends NameFormatOption {
  /** As stored in the tree, before nameKeywordsToCodes(). */
  original: string;
  /** False when the converted string still isn't something gramps-web-api
   * accepts (translated keywords, "!" verbatim-punctuation prefix, ...). */
  usable: boolean;
  /** Desktop's "active" flag: an inactive format is treated as Default when
   * a name's display_as points at it, as NameDisplay._is_format_valid does. */
  active: boolean;
}

/** GET /api/name-formats/ -- the tree's custom name formats only (see
 * BUILTIN_NAME_FORMATS), with negative numbers. Usually empty. */
export async function fetchCustomNameFormats(): Promise<CustomNameFormat[]> {
  const token = await getToken();
  const res = await apiFetch(`${API_BASE}/api/name-formats/`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const body = (await res.json()) as { number: number; name: string; format: string; active?: boolean }[];
  return body.map(({ number, name, format, active }) => {
    const converted = nameKeywordsToCodes(format);
    return { number, name, format: converted, original: format, usable: isValidNameFormat(converted), active: active !== false };
  });
}

// -- Store --

let snapshot: DisplaySettings = DEFAULT_DISPLAY_SETTINGS;
// The tree's custom name formats, loaded alongside the settings: a name's
// own "Display as" (Name.display_as) can point at one by its negative number.
let customNameFormats: CustomNameFormat[] = [];
let loadPromise: Promise<DisplaySettings> | null = null;
const listeners = new Set<() => void>();

function setSnapshot(next: DisplaySettings) {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function subscribeDisplaySettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getDisplaySettings(): DisplaySettings {
  return snapshot;
}

/** The tree's custom name formats as of the last loadDisplaySettings();
 * empty until then, or when the tree has none (the usual case). */
export function getLoadedCustomNameFormats(): CustomNameFormat[] {
  return customNameFormats;
}

/** Loads once per page; later calls share the first one's promise. A failed
 * load (offline, older server without /trees/-/config) keeps the defaults
 * and is retried on the next call. */
export function loadDisplaySettings(): Promise<DisplaySettings> {
  if (!loadPromise) {
    loadPromise = (async () => {
      const token = await getToken();
      // Custom formats are optional -- a failure just leaves the built-ins.
      const [config, custom] = await Promise.all([
        fetchTreeConfig(token),
        fetchCustomNameFormats().catch(() => [] as CustomNameFormat[]),
      ]);
      const settings = normalizeDisplaySettings(config.display);
      customNameFormats = custom;
      setSnapshot(settings);
      return settings;
    })();
    loadPromise.catch(() => {
      loadPromise = null;
    });
  }
  return loadPromise;
}

/** Read-modify-write: re-GETs the blob right before the PUT so every other
 * key in it survives, then replaces only `display`. */
export async function saveDisplaySettings(next: DisplaySettings): Promise<void> {
  const token = await getToken();
  const config = await fetchTreeConfig(token);
  const normalized = normalizeDisplaySettings(next);
  await putTreeConfig(token, { ...config, display: normalized });
  loadPromise = Promise.resolve(normalized);
  setSnapshot(normalized);
}

/** Sets the format, by name, for the citations of every source from
 * `repository` (a handle), or takes it away for "". Changes only that in
 * the settings as they are on the server now, so an older copy of them on
 * this page can't undo what someone else set. */
export async function saveRepositoryFormat(repository: string, name: string): Promise<void> {
  const settings = normalizeDisplaySettings((await fetchTreeConfig(await getToken())).display);
  const byRepository = settings.citation.byRepository.filter((e) => e.repository !== repository);
  if (name) {
    const { choice, unknown } = chooseCitationFormat(settings, name);
    if (unknown) throw new Error(t("This tree has no template named {name} any more.").replace("{name}", unknown));
    byRepository.push({ repository, formatter: choice.template?.id ?? choice.formatter ?? "legacy" });
  }
  await saveDisplaySettings({ ...settings, citation: { ...settings.citation, byRepository } });
}

/** The tree's ages as they are on the server now. What's stored for the
 * whole tree goes by these: this page's own copy may be older than someone
 * else's change to them. */
export async function fetchLivingSettings(): Promise<LivingSettings> {
  return normalizeDisplaySettings((await fetchTreeConfig(await getToken())).display).living;
}

/** Current settings, triggering the one-time load on first use. */
export function useDisplaySettings(): DisplaySettings {
  useEffect(() => {
    loadDisplaySettings().catch(() => {});
  }, []);
  return useSyncExternalStore(subscribeDisplaySettings, getDisplaySettings);
}
