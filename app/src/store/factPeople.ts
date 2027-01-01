// Facts on citations name people by Gramps ID (store/board/facts.ts), which
// Gramps knows nothing about: when two people are merged, the facts naming
// the removed one are changed here to name the kept one.
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { factsOf, withFact } from "./board/facts";
import { loadRecords, type GrampsRecord } from "./board/records";
import { postTransaction, type TransactionItem } from "./transactionsApi";

const PAGE = 1000;

/** `list` with its facts naming `kept` instead of `removed`; null when none
 * named them. */
export function withKeptPerson(citation: GrampsRecord, removed: string, kept: string): unknown[] | null {
  let list: unknown[] | null = null;
  for (const { index, fact } of factsOf(citation)) {
    if (!fact.people.includes(removed)) continue;
    const people = [...new Set(fact.people.map((id) => (id === removed ? kept : id)))];
    list = withFact(list ?? citation.attribute_list, index, { ...fact, people });
  }
  return list;
}

/** Resolves to what was changed, in one transaction, for Undo. */
export async function renamePersonInFacts(removed: string, kept: string): Promise<TransactionItem[]> {
  const handles: string[] = [];
  let after: string | null = null;
  do {
    const res: Response = await apiFetch(`${API_BASE}/api/citations/query/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
      body: JSON.stringify({ select: ["handle", "attribute_list"], where_expr: "any(a.type == 'Fact' for a in attribute_list)", limit: PAGE, ...(after ? { after } : {}) }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    const page = (await res.json()) as { items: GrampsRecord[]; next_after: string | null };
    for (const c of page.items) if (withKeptPerson(c, removed, kept)) handles.push(c.handle);
    after = page.next_after;
  } while (after);
  if (!handles.length) return [];
  const items = Object.values(await loadRecords("Citation", handles)).flatMap((old): TransactionItem[] => {
    const attribute_list = withKeptPerson(old, removed, kept);
    return attribute_list ? [{ type: "update", _class: "Citation", handle: old.handle, old, new: { ...old, attribute_list } }] : [];
  });
  return items.length ? postTransaction(items, { message: `Facts about ${removed} now name ${kept}` }) : [];
}
