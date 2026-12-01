// A citation on the Evidence Board written out the way the rest of the app
// writes it (the Citation panel's "Formatted citation", which follows
// Gramps' citation formatters). Which format, first match wins, as in
// FormattedCitationSection:
// 1. the citation's own manual text (its "Citation text" attribute);
// 2. the format its "Citation template" attribute names, else its source's;
// 3. the tree's citation format (Preferences > Citations).
//
// Legacy and Enhanced are written here from the board's records, so they
// show unsaved board edits too, and so is a tree template whose
// expressions templateLocal.ts can evaluate in memory (the paths templates
// are documented to use). Only a template it can't (a GOQL function, or a
// record the board hasn't loaded) is rendered by the server, from what's
// saved; until a citation like that is saved, the board shows Gramps'
// standard (Legacy) format instead and says so.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import {
  CITATION_TEMPLATE_ATTRIBUTE,
  attributeText,
  formattedCitationLines,
  pastedCitationText,
  type RepositoryFields,
} from "../citationFormat";
import type { TemplateRun } from "../citationTemplateSyntax";
import { chooseCitationFormat, type DisplaySettings, type TreeCitationTemplate } from "../displaySettings";
import { templateLines } from "../templateLocal";
import type { GrampsRecord, Records } from "./records";

export type BoardCitationText =
  /** Typed or pasted by hand, shown as entered. */
  | { kind: "manual"; lines: TemplateRun[][] }
  /** Written from the board's records: Legacy, Enhanced, or a tree
   * template evaluated in memory. */
  | { kind: "written"; lines: TemplateRun[][] }
  /** A tree template: the server renders `template` for the saved
   * citation and source. `lines` is the Legacy text to show until then,
   * or instead when `saved` is false (unsaved board changes or a draft). */
  | { kind: "template"; template: TreeCitationTemplate; saved: boolean; source: string | null; lines: TemplateRun[][] };

const plain = (lines: string[]): TemplateRun[][] => lines.filter(Boolean).map((text) => [{ text }]);

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** The source's first repository, for Enhanced, from the records at hand. */
function repositoryOf(source: GrampsRecord | undefined, records: Records): RepositoryFields | null {
  const first = (Array.isArray(source?.reporef_list) ? source.reporef_list[0] : undefined) as { ref?: string; call_number?: string } | undefined;
  const repo = first?.ref ? records[first.ref] : undefined;
  return repo ? { name: str(repo.name) ?? "", callNumber: first?.call_number || undefined } : null;
}

/** The records a citation's text needs that may not be on the board: its
 * source and that source's first repository (for Enhanced). */
export function citationTextNeeds(citation: GrampsRecord, records: Records): { source: string | null; repository: string | null } {
  const sourceHandle = str(citation.source_handle) || null;
  const source = sourceHandle ? records[sourceHandle] : undefined;
  const first = (Array.isArray(source?.reporef_list) ? source.reporef_list[0] : undefined) as { ref?: string } | undefined;
  return { source: sourceHandle, repository: first?.ref || null };
}

/**
 * How to write citation `handle`. `records` holds the board's records as
 * they are now (with unsaved changes) plus any loaded alongside; `base` the
 * same records as saved, to tell whether the server's template text would
 * still be right.
 */
export function boardCitationText(handle: string, records: Records, base: Records, settings: DisplaySettings): BoardCitationText | null {
  const citation = records[handle];
  if (!citation || citation._class !== "Citation") return null;
  const pasted = pastedCitationText(citation.attribute_list);
  if (pasted) return { kind: "manual", lines: plain([pasted]) };

  const sourceHandle = str(citation.source_handle) || null;
  const source = sourceHandle ? records[sourceHandle] : undefined;
  const requested =
    attributeText(citation.attribute_list, CITATION_TEMPLATE_ATTRIBUTE) || attributeText(source?.attribute_list, CITATION_TEMPLATE_ATTRIBUTE);
  const { choice } = chooseCitationFormat(settings, requested);
  const write = (formatter: "legacy" | "enhanced") =>
    plain(
      formattedCitationLines(
        formatter,
        { page: str(citation.page), date: (citation.date as GrampsDate | undefined) ?? null, confidence: citation.confidence as number | undefined },
        source ? { author: str(source.author), title: str(source.title), pubinfo: str(source.pubinfo), abbrev: str(source.abbrev) } : null,
        formatter === "enhanced" ? repositoryOf(source, records) : null,
      ),
    );
  if (!choice.template) return { kind: "written", lines: write(choice.formatter ?? "legacy") };
  const local = templateLinesLocal(choice.template, citation, records);
  if (local) return { kind: "written", lines: local };
  // The server renders what's saved: right only while the board hasn't
  // changed the citation or its source (unchanged records are the very
  // same objects as the saved ones, see applyChanges).
  const saved = !!base[handle] && base[handle] === citation && (!sourceHandle || !base[sourceHandle] || base[sourceHandle] === source);
  return { kind: "template", template: choice.template, saved, source: sourceHandle, lines: write("legacy") };
}

/** The lines as plain text, one string per line, for a card. */
export function citationLinesText(lines: TemplateRun[][]): string[] {
  return lines.map((runs) => runs.map((r) => r.text).join("")).filter(Boolean);
}

/** A tree template's two lines (the source's, the citation's) for
 * `citation`, written in memory from `records`, or null when the template
 * needs the server (see templateLocal.ts). A citation with no source has
 * no source line. */
export function templateLinesLocal(template: TreeCitationTemplate, citation: GrampsRecord, records: Records): TemplateRun[][] | null {
  return templateLines(template, { source: str(citation.source_handle) || null, citation: citation.handle as string }, (h) => (h === citation.handle ? citation : records[h]));
}
