// Tools > Estimate Birth and Death Dates...: works out everyone's estimate
// (estimate.ts) in this browser and stores what changed on each person.
//
// Saved as a series of transactions, so a large tree needs no huge request
// and holds the server's lock only briefly each time. Stopping partway is
// safe: running it again does the rest, since only differences are written.
// Undo writes back the estimates each person had, over every batch.
import { getToken } from "../../auth/auth";
import { API_BASE } from "../../config";
import { parseErrorMessage } from "../api";
import { apiFetch } from "../apiFetch";
import { batchMessage } from "./messages";
import { loadRecords } from "../board/records";
import { postTransaction, TransactionConflictError, type TransactionItem } from "../transactionsApi";
import { notFuture, sameEstimates, settled, storedOn, toStore, withEstimates, type StoredEstimate } from "./attributes";
import { shownBy, smallCitation, type CitationFacts, type SmallCitation } from "./alive";
import { estimateLives } from "./estimate";
import { lifeFamily, lifePerson, smallEvent, smallFamily, smallPerson, yesterday, type EventFacts, type FamilyFacts, type PersonFacts, type SmallEvent } from "./facts";
import type { LivingSettings } from "./limits";

const PAGE = 1000;
/** People saved in one transaction. */
export const BATCH = 500;

const FIELDS = {
  people: ["handle", "gramps_id", "change", "private", "birth_ref_index", "death_ref_index", "event_ref_list", "attribute_list"],
  families: ["handle", "change", "private", "father_handle", "mother_handle", "child_ref_list", "event_ref_list"],
  events: ["handle", "change", "private", "type", "date"],
  citations: ["handle", "change", "private", "date", "attribute_list"],
};
type Kind = keyof typeof FIELDS;

export type Targets = Map<string, StoredEstimate[]>;

/** What estimates are worked out from, for a whole tree. */
export interface TreeFacts {
  people: Map<string, PersonFacts>;
  families: Map<string, FamilyFacts>;
  events: Map<string, SmallEvent>;
  /** Those with an "Alive" or "Deceased" fact. */
  citations: Map<string, SmallCitation>;
  /** People with any estimate, and what it is. */
  stored: Targets;
  /** The latest `change` stamp seen, to ask for what's new since. */
  since: Record<Kind, number>;
}

/** The tree has more people than was asked for. */
export class TooManyPeopleError extends Error {}

/** Every record of a kind that meets `where`, a page at a time, handed
 * over as it arrives so only what's needed is kept. */
async function eachRecord<T>(kind: Kind, where: string | null, use: (item: T) => void, signal?: AbortSignal): Promise<void> {
  let after: string | null = null;
  do {
    const res: Response = await apiFetch(`${API_BASE}/api/${kind}/query/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
      body: JSON.stringify({ select: FIELDS[kind], limit: PAGE, ...(where ? { where_expr: where } : {}), ...(after ? { after } : {}) }),
      signal,
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    const page = (await res.json()) as { items: T[]; next_after: string | null };
    page.items.forEach(use);
    after = page.next_after;
  } while (after);
}

async function readInto(facts: TreeFacts, onlyNew: boolean, maxPeople: number, signal?: AbortSignal): Promise<void> {
  const { since } = facts;
  const start = { ...since };
  const seen = (kind: Kind, change: number) => {
    since[kind] = Math.max(since[kind], change);
  };
  const from = (kind: Kind) => (onlyNew ? `change >= ${start[kind]}` : null);
  const people = eachRecord<PersonFacts & { change: number; attribute_list?: unknown }>("people", from("people"), (p) => {
    seen("people", p.change);
    facts.people.set(p.handle, smallPerson(p));
    const has = storedOn(p.attribute_list);
    if (has.length) facts.stored.set(p.handle, has);
    else facts.stored.delete(p.handle);
    if (facts.people.size > maxPeople) throw new TooManyPeopleError();
  }, signal);
  await Promise.all([
    people,
    eachRecord<EventFacts & { change: number }>("events", from("events"), (e) => {
      seen("events", e.change);
      facts.events.set(e.handle, smallEvent(e));
    }, signal),
    eachRecord<FamilyFacts & { change: number }>("families", from("families"), (f) => {
      seen("families", f.change);
      facts.families.set(f.handle, smallFamily(f));
    }, signal),
    // At first only the few with facts on them; later any that changed,
    // since one may have lost its facts.
    eachRecord<CitationFacts & { change: number }>("citations", from("citations") ?? "any(a.type == 'Fact' for a in attribute_list)", (c) => {
      seen("citations", c.change);
      const small = smallCitation(c);
      if (small) facts.citations.set(c.handle, small);
      else facts.citations.delete(c.handle);
    }, signal),
  ]);
  // Those left out at first needn't be read next time.
  if (!onlyNew) since.citations = Math.max(...Object.values(since));
}

export async function loadFacts({ signal, maxPeople = Infinity }: { signal?: AbortSignal; maxPeople?: number } = {}): Promise<TreeFacts> {
  const facts: TreeFacts = { people: new Map(), families: new Map(), events: new Map(), citations: new Map(), stored: new Map(), since: { people: 0, families: 0, events: 0, citations: 0 } };
  const stop = new AbortController();
  signal?.addEventListener("abort", () => stop.abort());
  try {
    await readInto(facts, false, maxPeople, stop.signal);
  } catch (err) {
    // The others needn't finish.
    stop.abort();
    throw err;
  }
  return facts;
}

/** Brings `facts` up to date with what's been saved since, `gone` being the
 * records deleted. */
export async function refreshFacts(facts: TreeFacts, gone: string[] = []): Promise<void> {
  for (const h of gone) {
    facts.people.delete(h);
    facts.families.delete(h);
    facts.events.delete(h);
    facts.citations.delete(h);
    facts.stored.delete(h);
  }
  await readInto(facts, true, Infinity);
}

export interface EstimatePlan {
  people: number;
  /** What to store, for the people it changes for. */
  changes: Targets;
  /** What those people have now, for Undo. */
  before: Targets;
  /** Of `changes`: new, different, and taken away. */
  added: number;
  updated: number;
  removed: number;
  /** People with any estimate now. */
  stored: Targets;
}

const inOrder = <T>(map: ReadonlyMap<string, T>): T[] => [...map.keys()].sort().map((h) => map.get(h)!);

/** What storing everyone's estimate would change. In a fixed order: where
 * records contradict each other, the order decides which is believed. */
export function planEstimates({ people, families, events, citations, stored }: TreeFacts, limits: LivingSettings): EstimatePlan {
  const latest = yesterday();
  const shown = shownBy(inOrder(citations));
  const lives = estimateLives(inOrder(people).map((p) => lifePerson(p, events, shown)), inOrder(families).map((f) => lifeFamily(f, events)), { yesterday: latest, limits });
  const plan: EstimatePlan = { people: people.size, changes: new Map(), before: new Map(), added: 0, updated: 0, removed: 0, stored: new Map(stored) };
  for (const [handle, life] of lives) {
    const now = stored.get(handle) ?? [];
    const next = settled(now, notFuture(toStore(life), latest + 1), latest);
    if (sameEstimates(now, next)) continue;
    plan.changes.set(handle, next);
    plan.before.set(handle, now);
    if (!now.length) plan.added++;
    else if (!next.length) plan.removed++;
    else plan.updated++;
  }
  return plan;
}

/** Stores one batch as one transaction; people gone since are skipped. */
async function storeBatch(targets: Targets, handles: string[], message: string): Promise<string[]> {
  for (let attempt = 0; ; attempt++) {
    const records = await loadRecords("Person", handles);
    const items: TransactionItem[] = [];
    for (const handle of handles) {
      const old = records[handle];
      const next = targets.get(handle)!;
      if (!old || sameEstimates(storedOn(old.attribute_list), next)) continue;
      items.push({ type: "update", _class: "Person", handle, old, new: { ...old, attribute_list: withEstimates(old.attribute_list, next) } });
    }
    if (!items.length) return [];
    try {
      await postTransaction(items, { message, estimates: true });
      return items.map((i) => i.handle);
    } catch (err) {
      // Someone saved one of them just now: read them again.
      if (!(err instanceof TransactionConflictError) || attempt >= 2) throw err;
    }
  }
}

/** Stores `targets` in batches. Resolves to the people changed; stops
 * between batches when `signal` says so. `onBatch` hears of each batch as
 * it's saved, so a failure later on still leaves those undoable. */
export async function storeEstimates(
  targets: Targets,
  message: string,
  { signal, onBatch }: { signal?: AbortSignal; onBatch?: (saved: string[], done: number) => void } = {},
): Promise<void> {
  const handles = [...targets.keys()];
  const batches = Math.ceil(handles.length / BATCH);
  for (let i = 0; i < batches && !signal?.aborted; i++) {
    const part = handles.slice(i * BATCH, (i + 1) * BATCH);
    const saved = await storeBatch(targets, part, batchMessage(message, i + 1, batches));
    onBatch?.(saved, Math.min(handles.length, (i + 1) * BATCH));
  }
}
