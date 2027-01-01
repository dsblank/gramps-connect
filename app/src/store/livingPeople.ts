// Who a citation shows was living, or had died (#432), set for everyone
// tied to it at once. Kept as its "Alive" and "Deceased" facts
// (board/facts.ts), which name people by Gramps ID.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { ALIVE_FACT, DECEASED_FACT, factsOf, isDoubtful, withFact } from "./board/facts";
import { loadRecords, type GrampsRecord, type Records } from "./board/records";
import { dateDays, type Days } from "./lifeEstimate/estimate";
import { formatDisplayName } from "./nameDisplay";

export type LivingState = "living" | "deceased";
const FACT: Record<LivingState, string> = { living: ALIVE_FACT, deceased: DECEASED_FACT };
const stateOf = (name: string): LivingState | null =>
  name.toLowerCase() === ALIVE_FACT.toLowerCase() ? "living" : name.toLowerCase() === DECEASED_FACT.toLowerCase() ? "deceased" : null;

/** What these attributes say of each person, by Gramps ID. `doubtful` when
 * only marked as probably wrong. */
export function livingOn(list: unknown): Map<string, { state: LivingState; doubtful: boolean }> {
  const out = new Map<string, { state: LivingState; doubtful: boolean }>();
  for (const { fact } of factsOf({ attribute_list: list } as unknown as GrampsRecord)) {
    const state = stateOf(fact.name);
    if (!state) continue;
    const doubtful = isDoubtful(fact);
    for (const id of fact.people) if (!out.has(id) || (out.get(id)!.doubtful && !doubtful)) out.set(id, { state, doubtful });
  }
  return out;
}

/** `list` saying this of the people in `changes` (null: nothing). Everyone
 * else, and how each fact is known, stays as it was. */
export function withLiving(list: unknown, changes: ReadonlyMap<string, LivingState | null>): unknown[] {
  const facts = (from: unknown) => factsOf({ attribute_list: from } as unknown as GrampsRecord).filter(({ fact }) => stateOf(fact.name));
  let next = [...((list as unknown[] | null | undefined) ?? [])];
  // Last first, so taking one out doesn't move those still to come.
  for (const { index, fact } of facts(next).reverse()) {
    const people = fact.people.filter((id) => !changes.has(id));
    if (people.length !== fact.people.length) next = withFact(next, index, people.length ? { ...fact, people } : null);
  }
  for (const state of ["living", "deceased"] as const) {
    const added = [...changes].filter(([, to]) => to === state).map(([id]) => id);
    if (!added.length) continue;
    // Not onto a private one, which would hide them, nor a doubtful one.
    const found = facts(next).find(({ index, fact }) => stateOf(fact.name) === state && !isDoubtful(fact) && !(next[index] as { private?: boolean }).private);
    next = found
      ? withFact(next, found.index, { ...found.fact, people: [...found.fact.people, ...added] })
      : withFact(next, null, { name: FACT[state], people: added, information: "", evidence: "", confidence: "" });
  }
  return next;
}

export interface TiedPerson {
  handle: string;
  /** Gramps ID. */
  id: string;
  name: string;
  birth: GrampsDate | null;
  death: GrampsDate | null;
}

/** Whether the tree's own dates say otherwise: it has them dead before the
 * citation's date, or living after it. */
export function contradicts(state: LivingState | null, death: GrampsDate | null, on: Days | null): boolean {
  const died = dateDays(death);
  if (!state || !died || !on) return false;
  return state === "living" ? died.max < on.min : died.min > on.max;
}

const eventAt = (p: GrampsRecord, index: unknown): string | undefined =>
  (p.event_ref_list as { ref: string }[] | undefined)?.[typeof index === "number" && index >= 0 ? index : -1]?.ref;

async function describe(people: Records): Promise<TiedPerson[]> {
  const all = Object.values(people).filter((p) => p.gramps_id);
  const ends = all.flatMap((p) => [eventAt(p, p.birth_ref_index), eventAt(p, p.death_ref_index)]).filter((h): h is string => !!h);
  const events = ends.length ? await loadRecords("Event", ends) : {};
  const dateOf = (h: string | undefined) => (h ? ((events[h]?.date as GrampsDate | null | undefined) ?? null) : null);
  return all
    .map((p) => ({
      handle: p.handle,
      id: String(p.gramps_id),
      name: formatDisplayName(p.primary_name as Parameters<typeof formatDisplayName>[0]) || String(p.gramps_id),
      birth: dateOf(eventAt(p, p.birth_ref_index)),
      death: dateOf(eventAt(p, p.death_ref_index)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const loadPeople = async (handles: string[]): Promise<TiedPerson[]> => describe(handles.length ? await loadRecords("Person", handles) : {});

/** Handle and name of the people with these Gramps IDs, by ID. */
export async function peopleById(ids: string[]): Promise<Map<string, { handle: string; name: string }>> {
  const out = new Map<string, { handle: string; name: string }>();
  if (!ids.length) return out;
  const res = await apiFetch(`${API_BASE}/api/people/query/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ select: ["handle", "gramps_id", "primary_name"], where_expr: `gramps_id in ${JSON.stringify(ids)}`, limit: ids.length }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const { items } = (await res.json()) as { items: { handle: string; gramps_id: string; primary_name: Parameters<typeof formatDisplayName>[0] }[] };
  for (const p of items) out.set(p.gramps_id, { handle: p.handle, name: formatDisplayName(p.primary_name) || p.gramps_id });
  return out;
}

/** The records citing a citation, by kind. */
export interface Citing {
  person: string[];
  family: string[];
  event: string[];
}

/** From a citation's detail (objectDetail.ts). */
export function citingOf(detail: { extended?: Record<string, unknown> }): Citing {
  const links = (detail.extended?.backlinks ?? {}) as Record<string, { handle?: string }[] | undefined>;
  const of = (type: string) => (links[type] ?? []).flatMap((r) => (r?.handle ? [r.handle] : []));
  return { person: of("person"), family: of("family"), event: of("event") };
}

const EVENT_CHUNK = 50;

/** Everyone tied to a citation: who it's cited on, the parents and children
 * of a family it's cited on, who took part in an event it's cited on (a
 * couple for a family's), and anyone its facts name already. */
export async function peopleTiedTo(citing: Citing, named: string[]): Promise<TiedPerson[]> {
  const people = new Set(citing.person);
  const couples = new Set<string>();
  const token = await getToken();
  for (let i = 0; i < citing.event.length; i += EVENT_CHUNK) {
    const handles = citing.event.slice(i, i + EVENT_CHUNK).map(encodeURIComponent).join(",");
    const res = await apiFetch(`${API_BASE}/api/events/?handles=${handles}&backlinks=1&keys=handle,backlinks`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    for (const e of (await res.json()) as { backlinks?: Record<string, string[]> }[]) {
      e.backlinks?.person?.forEach((h) => people.add(h));
      e.backlinks?.family?.forEach((h) => couples.add(h));
    }
  }
  const whole = new Set(citing.family);
  const families = whole.size || couples.size ? await loadRecords("Family", [...whole, ...couples]) : {};
  for (const f of Object.values(families)) {
    for (const h of [f.father_handle, f.mother_handle]) if (typeof h === "string" && h) people.add(h);
    if (whole.has(f.handle)) for (const c of (f.child_ref_list as { ref: string }[] | undefined) ?? []) people.add(c.ref);
  }
  for (const { handle } of (await peopleById(named)).values()) people.add(handle);
  return loadPeople([...people]);
}
