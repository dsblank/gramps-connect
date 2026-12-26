// Thin wrappers around gramps-web-api's existing exporters endpoints
// (resources/exporters.py) -- the *front* of the export pipeline, whose
// back half has been in place since the reports work: jobsPoll.ts already
// maps the `export_db` task to a JobKind, jobsPromote.ts already turns its
// result file into an "export"-tagged Media object, and the Output view
// already lists and downloads the result. Nothing new server-side; same
// shape as reportsApi.ts's wrappers around the report endpoints.
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { jobResultMessages } from "./jobsPromote";
import { apiFetch } from "./apiFetch";
import type { GoqlEnv } from "./goqlEnvNames";

import { N_ } from "../i18n/i18n";
export interface ExporterSummary {
  /** Plugin display name, still carrying its GTK mnemonic marker
   * ("GE_DCOM", "_vCard") -- run it through jobsPromote.ts's
   * stripMnemonic() before showing it. */
  name: string;
  description: string;
  /** Default file extension -- also this exporter's id in every URL
   * below, since the API keys exporters by extension rather than by
   * module. */
  extension: string;
  module: string;
}

/** GET /api/exporters/ -- the installed exporter plugins, minus any the
 * server disables (DISABLED_EXPORTERS in gramps_webapi.const, currently
 * `gpkg`). Eight formats on a stock install. */
export async function listExporters(token: string): Promise<ExporterSummary[]> {
  const res = await apiFetch(`${API_BASE}/api/exporters/`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return res.json();
}

export type RunExportResult =
  | { kind: "task"; taskId: string }
  | { kind: "done"; url: string; messages: string[] };

/** POST /api/exporters/<extension>/file?<options>.
 *
 * The same two possible successes runReport() has to handle: 202 with a
 * task to poll when a Celery broker is configured, or 201 with the
 * finished file's own `url` when run_task() fell back to running it
 * inline. Callers hand the first to trackJob() and the second straight to
 * promoteJob() -- both end at the same tagged Media object.
 *
 * Note the options go in the query string, not a JSON body: unlike the
 * reports endpoint (one `options` parameter holding a JSON blob, because
 * each report's option set is its own), the exporter options are a fixed,
 * flat schema the API declares as query args (ExporterFileQueryArgs). */
export async function runExport(
  token: string,
  extension: string,
  params: Record<string, string>
): Promise<RunExportResult> {
  const query = new URLSearchParams(params);
  const res = await apiFetch(
    `${API_BASE}/api/exporters/${encodeURIComponent(extension)}/file?${query}`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` } },
    { lane: "long" }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const body = await res.json();
  if (res.status === 202) return { kind: "task", taskId: body.task.id };
  return { kind: "done", url: body.url, messages: jobResultMessages(body) };
}

/** How living people are handled, as the API's `living` enum (mapped
 * server-side onto LivingProxyDb's modes in export.py's LIVING_FILTERS).
 * Labels follow desktop Gramps' own export assistant where it offers the
 * same choice (gui/plug/export/_exportoptions.py); FullNameOnly has no
 * desktop equivalent there, so its label is descriptive. */
export const LIVING_MODES: { value: string; label: string }[] = [
  { value: "IncludeAll", label: N_("Include all selected people") },
  { value: "FullNameOnly", label: N_("Keep living people's names, drop their other data") },
  { value: "LastNameOnly", label: N_("Replace given names of living people") },
  { value: "ReplaceCompleteName", label: N_("Replace complete name of living people") },
  { value: "ExcludeAll", label: N_("Do not include living people") },
];

export const DEFAULT_LIVING = "IncludeAll";

/** Who goes into the export: everyone, or the people one of the server's
 * built-in person filters finds from a starting person, sent as `person`
 * plus that person's `handle` (ExporterFileQueryArgs). export.py's
 * set_person_filter() builds the same four rules desktop Gramps' export
 * assistant offers for the active person, each including the starting
 * person themselves. Labels are plain words; Gramps' own names are in the
 * comments. */
export const PEOPLE_FILTERS: { value: string; label: string }[] = [
  { value: "all", label: N_("Everyone") },
  // "Descendants of <name>" (IsDescendantOf)
  { value: "Descendants", label: N_("Descendants") },
  // "Descendant Families of <name>" (IsDescendantFamilyOf)
  { value: "DescendantFamilies", label: N_("Descendants and their spouses") },
  // "Ancestors of <name>" (IsAncestorOf)
  { value: "Ancestors", label: N_("Ancestors") },
  // "People with common ancestor with <name>" (HasCommonAncestorWith)
  { value: "CommonAncestor", label: N_("People who share an ancestor") },
];

export const DEFAULT_PEOPLE = "all";

/** The choice next to PEOPLE_FILTERS that leaves everyone out: the tree's
 * places and the notes, tags, citations, sources, repositories and media
 * records they use, to start another tree with. It goes out as `place_rules`
 * (gramps-web-api#1244). Gramps XML only: GEDCOM keeps no places of its own,
 * and CSV drops most of what a place holds. */
export const PLACES_ONLY = "places";
export const PLACES_ONLY_EXTENSION = "gramps";

/** A `people` value for one of the tree's saved People filters: this plus
 * the filter's id. The filter goes out as GOQL in `person_rules`
 * (gramps-web-api#1244), since the server knows nothing of saved filters. */
export const SAVED_FILTER_PREFIX = "filter:";

/** Which places PLACES_ONLY takes. The server adds the places those are in,
 * so a tagged village comes with its county and country. */
export type PlaceChoice =
  | { kind: "all" }
  | { kind: "tag"; handle: string }
  | { kind: "inside"; handle: string }
  /** A saved Place filter, compiled. */
  | { kind: "filter"; expr: string };

/** The GOQL that finds the places of `choice`; null for all of them. Also
 * what the dialog counts them with. `enclosed_by` needs
 * gramps-web-api#1224; an older server answers either use with an error. */
export function placeChoiceExpr(choice: PlaceChoice): string | null {
  if (choice.kind === "all") return null;
  if (choice.kind === "filter") return choice.expr;
  const handle = `'${choice.handle.replace(/['\\]/g, "")}'`;
  return choice.kind === "tag"
    ? `any(t.handle == ${handle} for t in tags)`
    : `handle == ${handle} or handle in enclosed_by(handle=${handle})`;
}

/** Does this server take filters in the request (`place_rules` and
 * `person_rules`, which came together)? Asked for a format that doesn't
 * exist, so nothing is exported either way: a server that knows them gets as
 * far as the format (404), an older one refuses the unknown argument (422).
 * The version can't tell, since our builds add them to a released version. */
export async function supportsExportRules(token: string): Promise<boolean> {
  const res = await apiFetch(`${API_BASE}/api/exporters/none/file?place_rules=x`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.status === 404;
}

// The API's own default (ExporterFileQueryArgs.years_after_death), and the
// value the field is seeded with whenever a living-people restriction is
// switched on.
export const DEFAULT_YEARS_AFTER_DEATH = 0;

/** One boolean export option, as a query arg of ExporterFileQueryArgs.
 * `key` is the arg name sent verbatim. */
export interface ExportToggle {
  key: string;
  label: string;
  description?: string;
  initial: boolean;
}

// Options every exporter honours -- both are proxies applied to the
// database before the exporter ever sees it (export.py's
// ExportOptions.get_proxy), so they're format-independent.
const UNIVERSAL_TOGGLES: ExportToggle[] = [
  {
    key: "private",
    label: N_("Exclude records marked private"),
    initial: false,
  },
  {
    key: "reference",
    label: N_("Exclude records nothing links to"),
    description:
      N_("Keeps every person, and only the events, places, sources and media something refers to."),
    initial: false,
  },
];

// Which extra options actually apply to which format. This map has to
// live here: the API exposes one flat set of query args for every
// exporter and says nothing about which exporter reads which, so the
// pairing is only recoverable from the plugins themselves (exportxml asks
// for get_use_compression(); the CSV writer reads the include_*/
// translate_headers attributes; include_media and include_witnesses exist
// for the third-party ged2 addon, per prepare_options' own comment).
// Anything not listed gets the universal pair alone, which is correct for
// GEDCOM, vCard, vCalendar, GeneWeb, Web Family Tree and JSON.
const FORMAT_TOGGLES: Record<string, ExportToggle[]> = {
  gramps: [
    {
      key: "compress",
      label: N_("Compress the file"),
      description: N_("Gzips the XML. Gramps reads either form."),
      initial: true,
    },
  ],
  csv: [
    { key: "include_individuals", label: N_("Include individuals"), initial: true },
    { key: "include_marriages", label: N_("Include marriages"), initial: true },
    { key: "include_children", label: N_("Include children"), initial: true },
    { key: "include_places", label: N_("Include places"), initial: true },
    {
      key: "translate_headers",
      label: N_("Translate column headers"),
      description: N_("Writes the header row in the server's language rather than in English."),
      initial: true,
    },
  ],
  ged2: [
    { key: "include_media", label: N_("Include media"), initial: true },
    { key: "include_witnesses", label: N_("Include witnesses"), initial: true },
  ],
};

/** Every boolean option that applies to one format, universal ones first.
 * `reference` keeps what people link to, so it has no meaning without
 * people, and the server refuses it with `place_rules`. */
export function togglesFor(extension: string, people: string = DEFAULT_PEOPLE): ExportToggle[] {
  const toggles = [...UNIVERSAL_TOGGLES, ...(FORMAT_TOGGLES[extension] ?? [])];
  return people === PLACES_ONLY ? toggles.filter((toggle) => toggle.key !== "reference") : toggles;
}

/** Every toggle's initial value, across all formats -- the dialog holds
 * one flat map so switching format and back doesn't forget what was
 * ticked, and exportQueryParams() drops whatever doesn't apply. */
export function initialToggleValues(): Record<string, boolean> {
  const values: Record<string, boolean> = {};
  for (const toggle of [...UNIVERSAL_TOGGLES, ...Object.values(FORMAT_TOGGLES).flat()]) {
    values[toggle.key] = toggle.initial;
  }
  return values;
}

export interface ExportOptionState {
  toggles: Record<string, boolean>;
  living: string;
  yearsAfterDeath: number;
  /** A PEOPLE_FILTERS value, PLACES_ONLY, or SAVED_FILTER_PREFIX plus an
   * id; DEFAULT_PEOPLE or omitted for everyone. */
  people?: string;
  /** The handle of the person `people` starts from. */
  startPerson?: string | null;
  /** The compiled GOQL of the saved filter `people` names. */
  filterExpr?: string | null;
  /** Values for the `Env.NAME`s in `filterExpr`, or in a saved Place filter. */
  filterEnv?: GoqlEnv;
  /** Which places, for PLACES_ONLY; all of them if omitted. */
  places?: PlaceChoice;
}

/** gunicorn's --limit-request-line in our Docker images is 8190 bytes, and
 * the options travel in that line; this leaves room for the rest of it. */
const MAX_QUERY_LENGTH = 8000;

/** Too long to send? Only a filter listing a couple of hundred people one by
 * one, or using that many bookmarks, gets there. */
export function exportQueryTooLong(params: Record<string, string>): boolean {
  return new URLSearchParams(params).toString().length > MAX_QUERY_LENGTH;
}

/** Turns dialog state into the query args for one format, sending only
 * the args that format actually reads. Every arg the API declares has a
 * server-side default, so omitting the rest is equivalent to sending them
 * unchanged -- it just keeps the request honest about what was asked for.
 *
 * `years_after_death` rides along only when a living-people restriction is
 * in force, since that's the only case it means anything: it widens who
 * counts as "living" (see LivingProxyDb).
 *
 * A people filter goes out only with the person it starts from: the server
 * refuses `person` without one. PLACES_ONLY has no people, so nothing about
 * people goes out with it.
 *
 * A saved filter must come with its GOQL: leaving it out would export
 * everyone, so that throws. `env` goes out only when it has values, since
 * the server refuses one that no filter uses. */
export function exportQueryParams(
  extension: string,
  state: ExportOptionState
): Record<string, string> {
  const params: Record<string, string> = {};
  if (state.people === PLACES_ONLY) {
    const expr = placeChoiceExpr(state.places ?? { kind: "all" });
    params.place_rules = JSON.stringify({
      rules: [expr ? { name: "MatchesQuery", values: [expr] } : { name: "AllPlaces", values: [] }],
    });
    if (state.filterEnv && Object.keys(state.filterEnv).length > 0) params.env = JSON.stringify(state.filterEnv);
  } else {
    params.living = state.living;
    if (state.living !== "IncludeAll") {
      params.years_after_death = String(state.yearsAfterDeath);
    }
    if (state.people?.startsWith(SAVED_FILTER_PREFIX)) {
      if (!state.filterExpr) throw new Error("a saved filter needs its GOQL");
      params.person_rules = JSON.stringify({ rules: [{ name: "MatchesQuery", values: [state.filterExpr] }] });
      if (state.filterEnv && Object.keys(state.filterEnv).length > 0) params.env = JSON.stringify(state.filterEnv);
    } else if (state.people && state.people !== DEFAULT_PEOPLE && state.startPerson) {
      params.person = state.people;
      params.handle = state.startPerson;
    }
  }
  for (const toggle of togglesFor(extension, state.people)) {
    const value = state.toggles[toggle.key] ?? toggle.initial;
    params[toggle.key] = value ? "true" : "false";
  }
  return params;
}
