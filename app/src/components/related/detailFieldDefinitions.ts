// Flat, non-reference fields that were only visible in the table column for
// that type and never made it into the detail panel -- unlike
// RELATED_CONFIG's sections (which are always references to *other*
// objects), these are plain facts about the primary object itself: a
// Source's author, a Citation's confidence, a Place's type. Same "data,
// not code" shape as RELATED_CONFIG/views.ts, since there's no reason
// these six types' handful of fields need six bespoke components.
import type { ComponentType } from "react";
import type { ObjectDetail } from "../../store/objectDetail";
import { MediaFolderField } from "../MoveToFolder";
import { displayConfidence } from "../../store/views";
import { displayDate } from "./summary";
import { formatDisplayName, nameFormatFor, type RawName } from "../../store/nameDisplay";
import { t, N_ } from "../../i18n/i18n";
import { getNameGroup } from "../../store/nameGroups";

interface Name extends RawName {
  type?: string;
  date?: unknown;
  group_as?: string;
}

function formatName(name: Name): string {
  const full = formatDisplayName(name);
  return name.type ? `${full} (${t(name.type)})` : full;
}

/** A record's type ("Birth", "Parish") in the app's language; a type
 * someone made up shows as written. */
function typeText(type: unknown): string {
  return typeof type === "string" && type ? t(type) : "";
}

export interface DetailField {
  label: string;
  value: (detail: ObjectDetail) => string;
  /** Renders the value itself, in place of `value`'s text, for a fact that
   * comes with an action (the Media pane's Folder line and its Move...).
   * Always shown: `value` isn't used to hide it. */
  render?: ComponentType<{ detail: ObjectDetail }>;
}

/** Whether the primary name's display format (nameFormatFor) already shows
 * one of these codes -- case-insensitively, since %N is just %n upper-cased. */
function formatShows(name: Name, ...codes: string[]): boolean {
  const format = nameFormatFor(name).toLowerCase();
  return codes.some((code) => format.includes(`%${code}`));
}

/** A part of the person's primary name, shown only when the title above
 * (the name in its display format) leaves it out -- so a nickname, call
 * name, title etc. entered in the name editor is visible somewhere without
 * repeating what the title already says. %x ("common": nickname, else call
 * name) counts as showing whichever of the two it picks. */
function primaryNamePart(
  label: string,
  key: "title" | "suffix" | "call" | "nick" | "famnick",
  codes: string[],
): DetailField {
  return {
    label,
    value: (d) => {
      const name = (d.primary_name as Name | undefined) ?? {};
      const value = name[key]?.trim() ?? "";
      if (!value || formatShows(name, ...codes)) return "";
      if (formatShows(name, "x") && (key === "nick" || (key === "call" && !name.nick))) return "";
      return value;
    },
  };
}

export const DETAIL_FIELDS: Record<string, DetailField[]> = {
  person: [
    primaryNamePart("Title", "title", ["t"]),
    primaryNamePart("Suffix", "suffix", ["s"]),
    primaryNamePart("Call name", "call", ["c"]),
    primaryNamePart("Nickname", "nick", ["n"]),
    primaryNamePart("Family nickname", "famnick", ["g"]),
    {
      // Birth Name is the usual case and goes unsaid, as in the name editor.
      label: N_("Name type"),
      value: (d) => {
        const type = (d.primary_name as Name | undefined)?.type ?? "";
        return type && type !== "Birth Name" ? t(type) : "";
      },
    },
    { label: N_("Name date"), value: (d) => displayDate((d.primary_name as Name | undefined)?.date) },
    {
      // The surname group (nameGroups.ts) when it isn't just the surname:
      // the name's own Group as, else the tree-wide mapping. The mapping
      // only shows once it has loaded (with the People list, or the name
      // editor) -- the name's own Group as always does.
      label: N_("Grouped as"),
      value: (d) => {
        const name = (d.primary_name as Name | undefined) ?? {};
        const list = name.surname_list ?? [];
        const surname = ((list.find((s) => s.primary) ?? list[0])?.surname ?? "").trim();
        const group = name.group_as?.trim() || (surname ? getNameGroup(surname) : null) || "";
        return group && group !== surname ? group : "";
      },
    },
    {
      label: N_("Also Known As"),
      value: (d) => (((d.alternate_names as Name[] | undefined) ?? []).map(formatName).filter(Boolean).join("; ")),
    },
  ],
  place: [
    { label: N_("Type"), value: (d) => typeText(d.place_type) },
    {
      label: N_("Also Known As"),
      value: (d) => (((d.alt_names as { value?: string }[] | undefined) ?? []).map((n) => n.value).filter(Boolean).join("; ")),
    },
    { label: N_("Coordinates"), value: (d) => [d.lat, d.long].filter(Boolean).join(", ") },
  ],
  repository: [
    { label: N_("Type"), value: (d) => typeText(d.type) },
  ],
  source: [
    { label: N_("Author"), value: (d) => (d.author as string | undefined) ?? "" },
    { label: N_("Publication info"), value: (d) => (d.pubinfo as string | undefined) ?? "" },
    { label: N_("Abbreviation"), value: (d) => (d.abbrev as string | undefined) ?? "" },
  ],
  citation: [
    { label: N_("Page"), value: (d) => (d.page as string | undefined) ?? "" },
    { label: N_("Date"), value: (d) => displayDate(d.date) },
    { label: N_("Confidence"), value: (d) => t(displayConfidence(d.confidence)) },
  ],
  event: [
    { label: N_("Type"), value: (d) => typeText(d.type) },
    { label: N_("Date"), value: (d) => displayDate(d.date) },
    { label: N_("Description"), value: (d) => (d.description as string | undefined) ?? "" },
  ],
  media: [
    { label: N_("Date"), value: (d) => displayDate(d.date) },
    // Where the folders view shows the file, with Move... (MoveToFolder.tsx).
    { label: N_("Folder"), value: () => "", render: MediaFolderField },
    { label: N_("Path"), value: (d) => (d.path as string | undefined) ?? "" },
    { label: N_("MIME type"), value: (d) => (d.mime as string | undefined) ?? "" },
  ],
  // See config.ts's RELATED_CONFIG.generated -- same underlying object
  // type as "media", same facts worth showing.
  generated: [
    { label: N_("Path"), value: (d) => (d.path as string | undefined) ?? "" },
    { label: N_("MIME type"), value: (d) => (d.mime as string | undefined) ?? "" },
  ],
  // Tag's color already gets its own swatch next to the title (see
  // RelatedPanel's TagSwatch) -- priority is the one field with nowhere
  // else to live.
  tag: [
    { label: N_("Order priority"), value: (d) => (typeof d.priority === "number" ? String(d.priority) : "") },
  ],
  note: [
    { label: N_("Type"), value: (d) => typeText(d.type) },
  ],
};
