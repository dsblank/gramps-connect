// Splitting a saved citation's pasted text into parts again ("paste a
// citation", CITATION_PASTE_PLAN.md). Marks are never stored: opening finds
// each saved part in the text again (marksForParts). Saving writes the
// citation's parts and text back, and its source -- the same one, another
// already in the tree, or a new one -- as one transaction, so one Undo.
// The source it had is never changed: it may have other citations.
import { getToken } from "../auth/auth";
import { blank, type GrampsRecord, type Records } from "./board/records";
import { validateRecords } from "./board/validate";
import { AS_PASTED, CITATION_TEMPLATE_ATTRIBUTE, CITATION_TEXT_ATTRIBUTE, pastedCitationText } from "./citationFormat";
import { marksForParts, partSide, partsOfRecords, type Mark } from "./citationMarks";
import { CONF_NORMAL, confidenceLevel, partTarget, recordsFromParts, type PartKey } from "./citationPaste";
import type { ExistingRepository, ExistingSource } from "./citationPasteSave";
import { assignGrampsIds } from "./grampsIds";
import { createHandle } from "./objectsApi";
import { parseDisplayDate } from "./placeIndex";
import { loadTemplateRecords } from "./templateLocal";
import { postTransaction, type TransactionItem } from "./transactionsApi";

import { t } from "../i18n/i18n";
/** A saved citation, ready to mark up again. */
export interface Reopened {
  text: string;
  marks: Mark[];
  /** The parts found in the text when it was opened: saving only changes
   * these and the ones marked then, never a field the text doesn't have. */
  found: PartKey[];
  sourceHandle: string | null;
}

/** The citation's records: itself, its source and the source's first repository. */
function recordsOf(records: Records, citation: string) {
  const c = records[citation];
  if (!c) throw new Error(t("This citation is no longer there."));
  const s = typeof c.source_handle === "string" && c.source_handle ? records[c.source_handle] ?? null : null;
  const ref = ((s?.reporef_list as { ref?: string }[] | undefined) ?? [])[0];
  const r = ref?.ref ? records[ref.ref] ?? null : null;
  return { c, s, r };
}

export function reopenFrom(records: Records, citation: string): Reopened {
  const { c, s, r } = recordsOf(records, citation);
  const text = pastedCitationText(c.attribute_list);
  const marks = marksForParts(text, partsOfRecords(s, c, r));
  return { text, marks, found: marks.map((m) => m.part), sourceHandle: s ? String(s.handle) : null };
}

/** Loads citation `citation` and marks its pasted text again. */
export async function reopenCitation(citation: string): Promise<Reopened> {
  return reopenFrom(await loadTemplateRecords([citation], []), citation);
}

type StoredAttribute = { type?: { string?: string } | string; value?: string };
const nameOf = (a: StoredAttribute) => (typeof a.type === "string" ? a.type : a.type?.string ?? "");

/** `list` (as stored) with attribute `name` set to `value`, or removed for "". */
function withStoredAttribute(list: unknown, name: string, value: string): unknown[] {
  const rest = ((list as StoredAttribute[] | undefined) ?? []).filter((a) => nameOf(a) !== name);
  if (!value) return rest;
  const existing = ((list as StoredAttribute[] | undefined) ?? []).find((a) => nameOf(a) === name);
  return [...rest, existing ? { ...existing, value } : blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value })];
}

/** The citation as it is after the reopened text and parts are saved. */
export function updatedCitation(
  old: GrampsRecord,
  text: string,
  parts: Map<PartKey, string>,
  found: PartKey[],
  sourceHandle: string | null,
): GrampsRecord {
  const c: GrampsRecord = structuredClone(old);
  // Only the citation's parts that were found or are marked now.
  const touched = new Set([...found, ...parts.keys()].filter((k) => partSide(k) === "citation"));
  for (const key of touched) {
    const target = partTarget(key);
    if (!target || target.record !== "citation") continue;
    const value = (parts.get(key) ?? "").trim();
    if ("attribute" in target) c.attribute_list = withStoredAttribute(c.attribute_list, target.attribute, value);
    else if (target.field === "page") c.page = value;
    else if (target.field === "date") c.date = value ? parseDisplayDate(value) : blank<GrampsRecord>("Citation").date;
    else c.confidence = (value && confidenceLevel(value)) ?? CONF_NORMAL;
  }
  // The text: saving text where there was none shows it as pasted, as
  // writing it by hand does; removing it leaves nothing to show so.
  const had = pastedCitationText(old.attribute_list);
  c.attribute_list = withStoredAttribute(c.attribute_list, CITATION_TEXT_ATTRIBUTE, text.trim());
  const own = ((c.attribute_list as StoredAttribute[]).find((a) => nameOf(a) === CITATION_TEMPLATE_ATTRIBUTE)?.value ?? "").trim();
  if ((!had && text.trim()) || (!text.trim() && own.toLowerCase() === AS_PASTED.toLowerCase())) {
    c.attribute_list = withStoredAttribute(c.attribute_list, CITATION_TEMPLATE_ATTRIBUTE, "");
  }
  if (sourceHandle !== null) c.source_handle = sourceHandle;
  return c;
}

/** Saves a reopened citation: its parts and text, and its source --
 * `existing` (its own or another), or else a new one from the source
 * parts (with a new repository when one is marked, unless it's
 * `repository`, already in the tree). Resolves to the transaction as
 * recorded, for an Undo. */
export async function saveReopened(
  citation: string,
  text: string,
  parts: Map<PartKey, string>,
  found: PartKey[],
  existing: ExistingSource | null,
  message: string,
  repository: ExistingRepository | null = null,
): Promise<TransactionItem[]> {
  const { c } = recordsOf(await loadTemplateRecords([citation], []), citation);
  const adds: GrampsRecord[] = [];
  let sourceHandle: string | null = existing?.handle ?? null;
  if (!existing && parts.get("source:title")) {
    const sourceParts = new Map([...parts].filter(([k]) => partSide(k) === "source"));
    const made = recordsFromParts(sourceParts);
    const source: GrampsRecord = { ...made.source, handle: createHandle() };
    if (made.repository && repository && parts.get("repo:name")) {
      source.reporef_list = (source.reporef_list as Record<string, unknown>[]).map((ref) => ({ ...ref, ref: repository.handle }));
    } else if (made.repository) {
      const repository: GrampsRecord = { ...made.repository, handle: createHandle() };
      source.reporef_list = (source.reporef_list as Record<string, unknown>[]).map((ref) => ({ ...ref, ref: repository.handle }));
      adds.push(repository);
    }
    adds.push(source);
    sourceHandle = source.handle;
  }
  if (adds.length) {
    const { objects } = await assignGrampsIds(await getToken(), adds, { builtInFallback: true });
    const ids = new Map(objects.map((o) => [String(o.handle), String(o.gramps_id)]));
    for (const r of adds) r.gramps_id = ids.get(r.handle) ?? "";
    if (adds.some((r) => !r.gramps_id)) throw new Error(t("No Gramps ID could be picked for the new source."));
  }
  const next = updatedCitation(c, text, parts, found, sourceHandle);
  validateRecords([...adds, next]);
  return postTransaction(
    [
      ...adds.map((r): TransactionItem => ({ type: "add", _class: String(r._class), handle: r.handle, old: null, new: r })),
      { type: "update", _class: "Citation", handle: c.handle, old: c, new: next },
    ],
    { message },
  );
}
