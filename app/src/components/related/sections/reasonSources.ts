// The records estimates' reasons name (store/lifeEstimate/attributes.ts):
// what to call each, and its date.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../../../auth/auth";
import type { Reason } from "../../../store/lifeEstimate/attributes";
import { fetchObjectsByHandle } from "../../../store/objectsByHandle";
import { summaryText } from "../summary";

export interface ReasonSource {
  /** The relative's name, the event and its date, or the citation. */
  name: string;
  /** An event's type, in Gramps' English. */
  type?: string;
  /** The event's or citation's date, or the relative's birth or death,
   * whichever the reason goes by. */
  date?: GrampsDate | null;
}

/** One relative can be both reasons: a mother's age and her death. */
export const keyOf = (reason: Reason) => `${reason.rule} ${reason.handle ?? ""}`;
export const diedRule = (reason: Reason) => reason.rule === "mother's death" || reason.rule === "father's death";

/** By keyOf(); without those that are gone, or this person can't see. */
export async function loadReasonSources(reasons: readonly Reason[], signal: AbortSignal): Promise<Map<string, ReasonSource>> {
  const token = await getToken();
  const handles = (type: Reason["type"]) => [...new Set(reasons.flatMap((r) => (r.type === type && r.handle ? [r.handle] : [])))];
  const [people, citations] = await Promise.all([
    fetchObjectsByHandle(token, "person", handles("person"), { keys: ["handle", "primary_name", "event_ref_list", "birth_ref_index", "death_ref_index"], signal }),
    fetchObjectsByHandle(token, "citation", handles("citation"), { keys: ["handle", "page", "date", "source_handle"], signal }),
  ]);
  const dated = new Map<string, string>();
  for (const r of reasons) {
    const p = people.get(r.handle ?? "") as { event_ref_list?: { ref: string }[]; birth_ref_index?: number; death_ref_index?: number } | undefined;
    const event = p?.event_ref_list?.[(diedRule(r) ? p.death_ref_index : p.birth_ref_index) ?? -1]?.ref;
    if (event) dated.set(keyOf(r), event);
  }
  const [events, sources] = await Promise.all([
    fetchObjectsByHandle(token, "event", [...new Set([...handles("event"), ...dated.values()])], { keys: ["handle", "type", "date"], signal }),
    fetchObjectsByHandle(token, "source", [...new Set([...citations.values()].map((c) => String(c.source_handle ?? "")).filter(Boolean))], { keys: ["handle", "title"], signal }),
  ]);
  const out = new Map<string, ReasonSource>();
  const dateOf = (record: unknown) => (record as { date?: GrampsDate | null } | undefined)?.date;
  for (const r of reasons) {
    const record = (r.type === "person" ? people : r.type === "citation" ? citations : events).get(r.handle ?? "");
    if (!record || !r.type) continue;
    out.set(keyOf(r), {
      name: summaryText(r.type, r.type === "citation" ? { ...record, source: sources.get(String(record.source_handle ?? "")) } : record),
      ...(r.type === "event" && { type: String(record.type ?? "") }),
      date: r.type === "person" ? dateOf(events.get(dated.get(keyOf(r)) ?? "")) : dateOf(record),
    });
  }
  return out;
}
