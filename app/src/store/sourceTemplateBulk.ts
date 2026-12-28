// The Sources selection pane's "Template" button: choose the template for
// many sources' citations at once, as the Formatted citation's Template
// dialog does for one source (its "Citation template" attribute).
//
// Saving is ONE transaction through POST /api/transactions/, however many
// sources: one History entry, one Undo. Each source's `old` is the record
// as read just before, so the server refuses the whole batch if someone
// changed one meanwhile (TransactionConflictError).
import { loadRecords } from "./board/records";
import { attributeText, CITATION_TEMPLATE_ATTRIBUTE } from "./citationFormat";
import { withFormat } from "./citationAsPasted";
import { postTransaction, type TransactionItem } from "./transactionsApi";

export interface SourceTemplatesSet {
  /** The change as the server recorded it: what Undo sends back. */
  transaction: TransactionItem[];
  /** How many sources changed (those already set to it are left alone). */
  changed: number;
}

/** Sets every source in `handles` to template `name` ("" removes their
 * own choice, so they use the template for their repository or kind, else the
 * tree's), as one transaction labelled `message`. A source deleted since
 * it was selected is left out. */
export async function setSourceTemplates(handles: string[], name: string, message: string): Promise<SourceTemplatesSet> {
  const records = await loadRecords("Source", handles);
  const items: TransactionItem[] = [];
  for (const handle of new Set(handles)) {
    const old = records[handle];
    if (!old || attributeText(old.attribute_list, CITATION_TEMPLATE_ATTRIBUTE) === name.trim()) continue;
    items.push({ type: "update", _class: "Source", handle, old, new: withFormat(old, name.trim()) });
  }
  if (!items.length) return { transaction: [], changed: 0 };
  return { transaction: await postTransaction(items, { message }), changed: items.length };
}
