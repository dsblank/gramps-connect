// "<Format> writes this citation exactly as pasted": for a citation shown
// "As pasted", the tree's formats that write the very same text from its
// fields, so it can be formatted instead (and its source's other
// citations with it) without changing how it reads. The pasted text stays
// on the citation either way.
import { blank, type GrampsRecord, type Records } from "./board/records";
import { CITATION_TEMPLATE_ATTRIBUTE, SAME_AS_SOURCE } from "./citationFormat";
import { normalizeCitationText } from "./citationPaste";
import { linesToText, type CitationTemplate } from "./citationTemplateSyntax";
import { getDisplaySettings, newTemplateId, saveDisplaySettings, type TreeCitationTemplate } from "./displaySettings";
import { loadTemplateRecords, templateLines } from "./templateLocal";
import { postTransaction, type TransactionItem } from "./transactionsApi";

/** How a website may join its source part to its citation part. */
const JOINS = [" ", ", ", ". ", "; ", ": "];

/** Does `template`, written in memory from `records`, give `pasted`?
 * Only templates that can be written in memory are tried (the paths
 * pasted citations are read into are all such paths). */
export function writesAsPasted(
  template: CitationTemplate,
  pasted: string,
  citation: string,
  source: string | null,
  records: Records,
): boolean {
  const lines = templateLines(template, { source, citation }, (h) => records[h]);
  if (!lines?.length) return false;
  const want = normalizeCitationText(pasted);
  const texts = lines.map((l) => linesToText([l]));
  if (texts.length === 1) return normalizeCitationText(texts[0]) === want;
  return JOINS.some((join) => normalizeCitationText(texts.join(join)) === want);
}

/** The formats among `templates` that write citation `citation` exactly
 * as `pasted`, loading the records they read. */
export async function formatsWritingAsPasted<T extends CitationTemplate>(
  templates: T[],
  pasted: string,
  citation: string,
  source: string | null,
): Promise<T[]> {
  if (!pasted.trim() || templates.length === 0) return [];
  const records = await loadTemplateRecords([citation], source ? [source] : []);
  return templates.filter((tpl) => writesAsPasted(tpl, pasted, citation, source, records));
}

type StoredAttribute = { type?: { string?: string } | string; value?: string };
const nameOf = (a: StoredAttribute) => (typeof a.type === "string" ? a.type : a.type?.string ?? "");

/** `record` (as stored) with its "Citation template" set to `value`. */
function withFormat(record: GrampsRecord, value: string): GrampsRecord {
  const list = ((record.attribute_list as StoredAttribute[] | undefined) ?? []).filter((a) => nameOf(a) !== CITATION_TEMPLATE_ATTRIBUTE);
  list.push(blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: CITATION_TEMPLATE_ATTRIBUTE }, value }));
  return { ...record, attribute_list: list };
}

/** Uses format `name` for every citation of `source`, this one included:
 * the source asks for it, and the citation, which has pasted text, follows
 * its source. One transaction, so one Undo. Resolves to it as recorded. */
export async function useFormatForSource(citation: string, source: string, name: string, message: string): Promise<TransactionItem[]> {
  const records = await loadTemplateRecords([citation], [source]);
  const c = records[citation];
  const s = records[source];
  if (!c || !s) throw new Error("This citation or its source is no longer there.");
  return postTransaction(
    [
      { type: "update", _class: "Source", handle: source, old: s, new: withFormat(s, name) },
      { type: "update", _class: "Citation", handle: citation, old: c, new: withFormat(c, SAME_AS_SOURCE) },
    ],
    { message },
  );
}

/** The tree's format named like `template`, adding a copy of it to the
 * tree's formats first when there is none (a built-in one, such as a
 * website's). A tree setting, not a record: removed again in Preferences. */
export async function treeTemplateFor(template: CitationTemplate & { name: string }): Promise<TreeCitationTemplate> {
  const settings = getDisplaySettings();
  const same = (n: string) => n.trim().toLowerCase() === template.name.trim().toLowerCase();
  const found = settings.citation.templates.find((tpl) => same(tpl.name));
  if (found) return found;
  const added: TreeCitationTemplate = { id: newTemplateId(), name: template.name, source: template.source, citation: template.citation };
  await saveDisplaySettings({ ...settings, citation: { ...settings.citation, templates: [...settings.citation.templates, added] } });
  return added;
}
