// What lifeInBrief.ts and familyInBrief.ts need beyond the record's own page:
// parents and partners, and the events those, their families or their children
// point at. Small requests, asking only for the fields used.
import { getToken } from "../auth/auth";
import { FIRST_EVENTS, type FamilyRecords } from "./familyInBrief";
import type { BriefEvent, BriefFamily, BriefPerson, LifeRecords } from "./lifeInBrief";
import type { ObjectDetail } from "./objectDetail";
import { fetchObjectsByHandle } from "./objectsByHandle";

const PERSON_KEYS = ["handle", "gender", "primary_name", "event_ref_list", "birth_ref_index", "death_ref_index", "attribute_list"];
const EVENT_KEYS = ["handle", "type", "date", "place", "description"];

const present = <T extends { handle?: string }>(list: unknown): T[] => ((list as (T | null)[] | undefined) ?? []).filter((x): x is T => !!x?.handle);

export async function loadLifeRecords(detail: ObjectDetail, signal?: AbortSignal): Promise<LifeRecords> {
  const person = detail as unknown as BriefPerson;
  const parentFamilies = present<BriefFamily>(detail.extended?.parent_families);
  const families = present<BriefFamily>(detail.extended?.families);
  const events = new Map(present<BriefEvent>(detail.extended?.events).map((e) => [e.handle, e]));
  const token = await getToken();

  const wanted = new Set([...parentFamilies, ...families].flatMap((f) => [f.father_handle, f.mother_handle]));
  wanted.delete(person.handle);
  const people = (await fetchObjectsByHandle(token, "person", [...wanted].filter((h): h is string => !!h), { keys: PERSON_KEYS, signal })) as unknown as Map<string, BriefPerson>;

  const eventHandles = new Set(families.flatMap((f) => (f.event_ref_list ?? []).map((r) => r.ref)));
  // The parents' own events too: when they were born, and whether they died.
  for (const family of parentFamilies) {
    for (const handle of [family.father_handle, family.mother_handle]) {
      for (const { ref } of (handle && people.get(handle)?.event_ref_list) || []) eventHandles.add(ref);
    }
  }
  const found = await fetchObjectsByHandle(token, "event", [...eventHandles].filter((h) => !events.has(h)), { keys: EVENT_KEYS, signal });
  for (const [handle, event] of found) events.set(handle, event as BriefEvent);
  return { person, parentFamilies, families, people, events };
}

export async function loadFamilyRecords(detail: ObjectDetail, signal?: AbortSignal): Promise<FamilyRecords> {
  const family = detail as unknown as BriefFamily;
  const events = new Map(present<BriefEvent>(detail.extended?.events).map((e) => [e.handle, e]));
  const children = present<BriefPerson>(detail.extended?.children);
  const token = await getToken();
  const parents = [family.father_handle, family.mother_handle].filter((h): h is string => !!h);
  // A paragraph is about a couple: without both there is none to load for.
  if (parents.length < 2) return { family, people: new Map(), events };
  const people = (await fetchObjectsByHandle(token, "person", parents, { keys: PERSON_KEYS, signal })) as unknown as Map<string, BriefPerson>;
  const wanted = new Set([...people.values()].flatMap((p) => (p.event_ref_list ?? []).map((r) => r.ref)));
  for (const child of children) {
    people.set(child.handle, child);
    // Only what says when they were born: its place in the list says which
    // event that is, but a baptism has to be looked for.
    const birth = child.event_ref_list?.[child.birth_ref_index ?? -1]?.ref;
    if (birth) wanted.add(birth);
    else for (const { ref } of (child.event_ref_list ?? []).slice(0, FIRST_EVENTS)) wanted.add(ref);
  }
  const found = await fetchObjectsByHandle(token, "event", [...wanted].filter((h) => !events.has(h)), { keys: EVENT_KEYS, signal });
  for (const [handle, event] of found) events.set(handle, event as BriefEvent);
  return { family, people, events };
}
