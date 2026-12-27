// Gathers what imageFacts.ts works from. The image's own record already
// carries the people marked in it; this adds their events and their
// families', one record at a time by handle: quick for Guests too, whose
// queries read a whole table.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../../auth/auth";
import { storedOn } from "../lifeEstimate/attributes";
import { API_BASE } from "../../config";
import { parseErrorMessage } from "../api";
import { apiFetch } from "../apiFetch";
import { formatDisplayName } from "../nameDisplay";
import type { ObjectDetail } from "../objectDetail";
import { imageFacts, type FactEvent, type FactPerson, type ImageFacts } from "./imageFacts";

/** A crowd: enough of them to go by. */
export const MAX_PEOPLE = 20;

interface RawEvent {
  handle: string;
  type: string;
  date: GrampsDate | null;
  place?: string;
}
interface RawPerson {
  handle: string;
  primary_name: Parameters<typeof formatDisplayName>[0];
  attribute_list?: unknown;
  family_list?: string[];
  event_ref_list?: { ref: string; role?: string }[];
  birth_ref_index?: number;
  death_ref_index?: number;
  media_list?: { ref: string; rect?: number[] }[];
  extended?: { events?: RawEvent[] };
}
interface RawFamily {
  handle: string;
  father_handle?: string;
  mother_handle?: string;
  extended?: { events?: RawEvent[] };
}

export interface LoadedFacts extends ImageFacts {
  names: ReadonlyMap<string, string>;
  /** Titles of the places mentioned, as the server writes them. */
  titles: ReadonlyMap<string, string>;
  own: GrampsDate | null;
  /** The one event the image belongs to. */
  from: RawEvent | null;
}

const backlinks = (detail: ObjectDetail) => (detail.extended?.backlinks as { person?: RawPerson[]; event?: RawEvent[] } | undefined) ?? {};

/** People with a part of the image marked as them. */
export function markedPeople(detail: ObjectDetail): string[] {
  return (backlinks(detail).person ?? [])
    .filter((p) => p.media_list?.some((m) => m.ref === detail.handle && m.rect?.length === 4 && m.rect[2] > m.rect[0] && m.rect[3] > m.rect[1]))
    .map((p) => p.handle);
}

async function fetchRecord<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const res = await apiFetch(`${API_BASE}/api/${path}`, { headers: { Authorization: `Bearer ${await getToken()}` }, signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()) as T;
}
const all = async <T>(paths: string[], signal: AbortSignal) =>
  (await Promise.all(paths.map((p) => fetchRecord<T>(p, signal)))).filter((r) => r !== null) as T[];

const BURIALS = new Set(["Burial", "Cremation"]);

/** Null when nobody is marked in it. */
export async function loadImageFacts(detail: ObjectDetail, signal: AbortSignal, maxAge: number): Promise<LoadedFacts | null> {
  const marked = markedPeople(detail).slice(0, MAX_PEOPLE);
  if (!marked.length) return null;
  const people = await all<RawPerson>(marked.map((h) => `people/${encodeURIComponent(h)}?extend=event_ref_list`), signal);
  const families = await all<RawFamily>(
    [...new Set(people.flatMap((p) => p.family_list ?? []))].map((h) => `families/${encodeURIComponent(h)}?extend=event_ref_list`), signal);

  const events = new Map<string, FactEvent>();
  const took = (event: RawEvent, who: (string | undefined)[]) => {
    const known = events.get(event.handle) ?? { handle: event.handle, type: event.type, date: event.date, place: event.place || null, people: [] };
    known.people = [...new Set([...known.people, ...who.filter((h): h is string => !!h && marked.includes(h))])];
    events.set(event.handle, known);
  };
  const facts = people.map((p): FactPerson => {
    const byHandle = new Map((p.extended?.events ?? []).map((e) => [e.handle, e]));
    const refs = p.event_ref_list ?? [];
    byHandle.forEach((e) => took(e, [p.handle]));
    const dateAt = (index: number | undefined) => (index !== undefined && index >= 0 ? byHandle.get(refs[index]?.ref)?.date ?? null : null);
    return {
      handle: p.handle,
      name: formatDisplayName(p.primary_name).replace(/^,\s*/, ""),
      birth: dateAt(p.birth_ref_index),
      death: dateAt(p.death_ref_index),
      burial: refs.filter((r) => (r.role ?? "Primary") === "Primary").map((r) => byHandle.get(r.ref)).find((e) => e && BURIALS.has(e.type) && e.date)?.date ?? null,
      estimates: storedOn(p.attribute_list),
    };
  });
  for (const f of families) f.extended?.events?.forEach((e) => took(e, [f.father_handle, f.mother_handle]));

  // The image's own events are listed on its page already.
  const attached = backlinks(detail).event ?? [];
  const from = attached.length === 1 ? attached[0] : null;
  const others = [...events.values()].filter((e) => !attached.some((a) => a.handle === e.handle));
  const own = (detail.date as GrampsDate | undefined) ?? null;
  const found = imageFacts(facts, others, { own, event: from?.date ?? null, maxAge });

  const places = [...new Set([found.place?.handle, ...found.events.map((e) => e.place)].filter((h): h is string => !!h))];
  const titles = (await all<{ handle: string; title?: string; name?: { value?: string } }>(places.map((h) => `places/${encodeURIComponent(h)}`), signal))
    .map((p) => [p.handle, p.title || p.name?.value || ""] as const);
  return { ...found, own, from, names: new Map(facts.map((p) => [p.handle, p.name])), titles: new Map(titles) };
}
