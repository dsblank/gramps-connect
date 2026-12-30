// What lifeInBrief.ts needs beyond the person's own page: their parents and
// partners, and the events those and their families point at. Two small
// requests, asking only for the fields used.
import { getToken } from "../auth/auth";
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
