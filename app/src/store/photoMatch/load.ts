// Gathers what match.ts ranks: what a photo is attached to, and the family
// of the people marked in it. The server walks the family from those people
// only (its ancestors()/descendants()/siblings_of()/spouses_of() query
// functions), so this costs the same on a large tree as on a small one.
import { gregorianYmd, type GrampsDate } from "@gramps-connect/gramps-date";
import { API_BASE } from "../../config";
import { parseErrorMessage } from "../api";
import { apiFetch } from "../apiFetch";
import { storedOn, type StoredEstimate } from "../lifeEstimate/attributes";
import { formatDisplayName } from "../nameDisplay";
import { fetchObjectExtended } from "../objectDetail";
import { EVENT_VIEW, MEDIA_VIEW } from "../views";
import { typeName } from "../board/view";
import { coupleSince, joinedFamily, type FamilyLink } from "./family";
import { NOT_AN_OCCASION } from "./imageFacts";
import { CLOSENESS, dateSpan, OPEN_YEARS, type Candidate, type FamilyEvent, type MatchPerson, type Span } from "./match";

/** Marked people whose family is looked up, and relatives considered. */
export const MAX_MARKED = 6;
export const MAX_RELATIVES = 300;
/** Events asked for at a time. */
const CHUNK = 500;

export interface PhotoContext {
  /** What the image is called, or else its file's name. */
  title: string;
  /** The date on the image's own record. */
  own: GrampsDate | null;
  /** The photo's date, or else that of an event it's attached to. */
  date: GrampsDate | null;
  /** Places it belongs to: its own, and its events'. */
  places: string[];
  /** Those with the photo on their own record. */
  ownPlaces: { handle: string; title: string }[];
  /** People who have the photo, with no part of it marked as them. */
  attached: string[];
  /** The events it belongs to. */
  events: FamilyEvent[];
}

interface MediaUser {
  handle: string;
  type?: string;
  date?: GrampsDate;
  place?: string;
  title?: string;
  name?: { value?: string };
  media_list?: { ref: string; rect?: number[] }[];
}

/** What the photo's own record and the records it's attached to say. */
export async function loadPhotoContext(token: string, media: string, signal?: AbortSignal): Promise<PhotoContext> {
  const detail = (await fetchObjectExtended(token, MEDIA_VIEW, media, signal)) as unknown as {
    desc?: string;
    path?: string;
    date?: GrampsDate;
    extended?: { backlinks?: Record<string, MediaUser[]> };
  } | null;
  const uses = detail?.extended?.backlinks ?? {};
  const events = uses.event ?? [];
  const places = [...(uses.place ?? []).map((p) => p.handle), ...events.map((e) => e.place ?? "")].filter(Boolean);
  const attached = (uses.person ?? [])
    .filter((p) => (p.media_list ?? []).some((m) => m.ref === media) && !p.media_list!.some((m) => m.ref === media && m.rect?.length === 4 && m.rect[2] > m.rect[0]))
    .map((p) => p.handle);
  return {
    title: detail?.desc?.trim() || (detail?.path ?? "").split(/[\\/]/).pop()!,
    own: detail?.date ?? null,
    date: [detail?.date, ...events.map((e) => e.date)].find((d) => dateSpan(d)) ?? null,
    places: [...new Set(places)],
    ownPlaces: (uses.place ?? []).map((p) => ({ handle: p.handle, title: p.title || p.name?.value || "" })),
    attached,
    events: events.map((e) => ({ handle: e.handle, type: e.type ?? "", date: e.date ?? null, place: e.place || null, people: [] })),
  };
}

/** An event with who took part, from the people and families that have it. */
export async function loadEvent(token: string, handle: string, signal?: AbortSignal): Promise<FamilyEvent | null> {
  const detail = (await fetchObjectExtended(token, EVENT_VIEW, handle, signal)) as unknown as {
    type?: string;
    date?: GrampsDate;
    place?: string;
    extended?: { place?: { title?: string; name?: { value?: string } }; backlinks?: { person?: { handle: string }[]; family?: { father_handle?: string; mother_handle?: string }[] } };
  } | null;
  if (!detail) return null;
  const { person = [], family = [] } = detail.extended?.backlinks ?? {};
  const people = [...person.map((p) => p.handle), ...family.flatMap((f) => [f.father_handle ?? "", f.mother_handle ?? ""])].filter(Boolean);
  return { handle, type: detail.type ?? "", date: detail.date ?? null, place: detail.place || null, placeTitle: detail.extended?.place?.title || detail.extended?.place?.name?.value || "", people: [...new Set(people)] };
}

async function query<T>(token: string, path: string, select: string[], where: string, limit: number, signal?: AbortSignal): Promise<T[]> {
  const res = await apiFetch(`${API_BASE}/api/${path}/query/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ select, where_expr: where, limit }),
    signal,
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return ((await res.json()) as { items: T[] }).items;
}

/** Which of `among` are one of `places` or lie inside it, at any depth (a
 * cemetery in the town chosen): each with the one of `places` it's in. */
export async function placesWithin(token: string, places: readonly string[], among: readonly string[], signal?: AbortSignal): Promise<Map<string, string>> {
  const within = new Map(places.map((p) => [p, p]));
  const others = among.filter((h) => !within.has(h));
  const chunks: string[][] = [];
  for (let i = 0; i < others.length; i += CHUNK) chunks.push(others.slice(i, i + CHUNK));
  const inside = await Promise.all(places.flatMap((place) => chunks.map(async (chunk) => {
    const rows = await query<{ handle: string }>(token, "places", ["handle"], `handle in ${JSON.stringify(chunk)} and handle in enclosed_by(handle=${JSON.stringify(place)})`, CHUNK, signal);
    return rows.map((row) => [row.handle, place] as const);
  })));
  for (const [handle, place] of inside.flat()) if (!within.has(handle)) within.set(handle, place);
  return within;
}

/** One person's family in three circles, nearest first (see CLOSENESS). */
export function familyCircles(handle: string): string[] {
  const self = JSON.stringify([handle]);
  const parents = `ancestors(handle=${self}, generations=1)`;
  const siblings = `siblings_of(handle=${self}, half=True)`;
  const spouses = `spouses_of(handle=${self})`;
  const aunts = `siblings_of(handle=${parents}, half=True)`;
  const anyOf = (...groups: string[]) => groups.map((g) => `handle in ${g}`).join(" or ");
  return [
    anyOf(parents, `descendants(handle=${self}, generations=1)`, spouses, siblings),
    anyOf(
      `ancestors(handle=${self}, generations=2, min_generations=2)`,
      `descendants(handle=${self}, generations=2, with_spouses=True)`,
      aunts,
      `descendants(handle=${siblings}, generations=1)`,
      `spouses_of(handle=${siblings})`,
      `ancestors(handle=${spouses}, generations=1)`,
      `siblings_of(handle=${spouses}, half=True)`,
    ),
    anyOf(`spouses_of(handle=${aunts})`, `descendants(handle=${aunts}, generations=1)`),
  ];
}

interface PersonRow {
  handle: string;
  gender: number;
  primary_name: Extract<Parameters<typeof formatDisplayName>[0], object>;
  event_ref_list: { ref?: string; role?: { value?: number } | number }[] | null;
  birth_ref_index: number | null;
  death_ref_index: number | null;
  family_list: string[] | null;
  parent_family_list: string[] | null;
  attribute_list?: unknown;
}
interface FamilyRow {
  handle: string;
  father_handle: string | null;
  mother_handle: string | null;
  child_ref_list: { ref?: string }[] | null;
  event_ref_list: { ref?: string }[] | null;
}
interface EventRow {
  handle: string;
  date: GrampsDate | null;
  type: { value?: number; string?: string } | null;
  place: string | null;
}

const PERSON_FIELDS = ["handle", "gender", "primary_name", "event_ref_list", "birth_ref_index", "death_ref_index", "family_list", "parent_family_list", "attribute_list"];
const FAMILY_FIELDS = ["handle", "father_handle", "mother_handle", "child_ref_list", "event_ref_list"];
// gen/lib/eventroletype.py and eventtype.py values. Baptism stands in for a
// missing birth and burial for a death, as in Gramps' own lists.
const ROLE_PRIMARY = 1;
const NEAR_BIRTH = new Set([15, 22]); // BAPTISM, CHRISTEN
const NEAR_DEATH = new Set([19, 24]); // BURIAL, CREMATION

const WEDDING = new Set([1, 10]); // MARRIAGE, MARR_ALT
const NEAR_WEDDING = new Set([2, 3, 4, 5]); // settlement, license, contract, banns

/** A stored estimate (Tools > Estimate Birth and Death Dates) in years. A
 * birth with one limit gets another; a death can stay open. */
export function estimateSpan(estimates: readonly StoredEstimate[], what: "birth" | "death"): Span | null {
  const at = (end: "min" | "max"): number | null => {
    const day = Number(estimates.find((e) => e.name === `${what}_est_${end}`)?.value);
    if (!day) return null;
    const [year, month] = gregorianYmd(day);
    return year + (month - 1) / 12;
  };
  const today = new Date();
  const now = today.getFullYear() + today.getMonth() / 12;
  const latest = at("max");
  const min = at("min");
  // Nobody in a photo is yet to be born.
  const max = what === "birth" && latest !== null ? Math.max(min ?? latest, Math.min(latest, now)) : latest;
  if (min === null && max === null) return null;
  if (min !== null && max !== null) return { min, max, estimated: true };
  const reach = what === "birth" ? OPEN_YEARS : Infinity;
  return { min: min ?? max! - reach, max: max ?? min! + reach, estimated: true, open: true };
}

function toPerson(row: PersonRow, events: ReadonlyMap<string, EventRow>): MatchPerson {
  const refs = row.event_ref_list ?? [];
  const own = refs
    .filter((r) => (typeof r.role === "number" ? r.role : r.role?.value) === ROLE_PRIMARY)
    .map((r) => events.get(r.ref ?? ""))
    .filter((e): e is EventRow => !!e);
  const life = (index: number | null, near: Set<number>): Span | null => {
    const main = index !== null && index >= 0 ? dateSpan(events.get(refs[index]?.ref ?? "")?.date) : null;
    return main ?? own.filter((e) => near.has(e.type?.value ?? -1)).map((e) => dateSpan(e.date)).find((d) => d !== null) ?? null;
  };
  const estimates = storedOn(row.attribute_list);
  return {
    handle: row.handle,
    // "Surname, Given" leaves its comma behind when there's no surname.
    name: formatDisplayName(row.primary_name).replace(/^,\s*/, ""),
    given: row.primary_name.call || row.primary_name.first_name || formatDisplayName(row.primary_name),
    gender: row.gender,
    birth: life(row.birth_ref_index, NEAR_BIRTH) ?? estimateSpan(estimates, "birth"),
    death: life(row.death_ref_index, NEAR_DEATH) ?? estimateSpan(estimates, "death"),
    places: new Set(own.map((e) => e.place ?? "").filter(Boolean)),
  };
}

export interface PhotoPeople {
  marked: MatchPerson[];
  candidates: Candidate[];
  families: FamilyLink[];
  /** What they took part in that a picture might show, the closest to the
   * people in the photo first. */
  events: FamilyEvent[];
}

/** The people marked in a photo, and who else could be in it: those who
 * have the photo (`attached`), those who took part in what it shows
 * (`hosts`), and the family of all of them. */
export async function loadPeople(token: string, marked: string[], attached: string[], signal?: AbortSignal, hosts: string[] = []): Promise<PhotoPeople> {
  const inPhoto = [...new Set([...marked, ...hosts, ...attached])];
  if (!inPhoto.length) return { marked: [], candidates: [], families: [], events: [] };
  const from = inPhoto.slice(0, MAX_MARKED);
  const [known, ...circles] = await Promise.all([
    query<PersonRow>(token, "people", PERSON_FIELDS, `handle in ${JSON.stringify(inPhoto)}`, 1000, signal),
    ...from.flatMap((handle) =>
      familyCircles(handle).map((where) => query<PersonRow>(token, "people", PERSON_FIELDS, where, MAX_RELATIVES, signal)),
    ),
  ]);

  const rows = new Map(known.map((row) => [row.handle, row]));
  const kin = new Map<string, Map<string, number>>();
  circles.forEach((circle, i) => {
    const relative = from[Math.floor(i / CLOSENESS.length)];
    const weight = CLOSENESS[i % CLOSENESS.length];
    for (const row of circle) {
      if (row.handle === relative) continue;
      if (!rows.has(row.handle)) rows.set(row.handle, row);
      const of = kin.get(row.handle) ?? new Map<string, number>();
      // Someone can be in two circles; the nearer counts.
      of.set(relative, Math.max(of.get(relative) ?? 0, weight));
      kin.set(row.handle, of);
    }
  });

  const isMarked = new Set(marked);
  const isAttached = new Set(attached);
  const total = (handle: string) => [...(kin.get(handle)?.values() ?? [])].reduce((a, b) => a + b, 0);
  const others = [...rows.keys()]
    .filter((h) => !inPhoto.includes(h))
    .sort((a, b) => total(b) - total(a))
    .slice(0, MAX_RELATIVES);
  const wanted = [...inPhoto.filter((h) => rows.has(h)), ...others];

  const chunked = async <T>(path: string, fields: string[], handles: string[]): Promise<T[]> => {
    const all = [...new Set(handles)].filter(Boolean);
    const chunks: string[][] = [];
    for (let i = 0; i < all.length; i += CHUNK) chunks.push(all.slice(i, i + CHUNK));
    return (await Promise.all(chunks.map((c) => query<T>(token, path, fields, `handle in ${JSON.stringify(c)}`, CHUNK, signal)))).flat();
  };
  const familyRows = await chunked<FamilyRow>("families", FAMILY_FIELDS, wanted.flatMap((h) => [...(rows.get(h)!.family_list ?? []), ...(rows.get(h)!.parent_family_list ?? [])]));
  const events = new Map(
    (await chunked<EventRow>("events", ["handle", "date", "type", "place"], [
      ...wanted.flatMap((h) => (rows.get(h)!.event_ref_list ?? []).map((r) => r.ref ?? "")),
      ...familyRows.flatMap((f) => (f.event_ref_list ?? []).map((r) => r.ref ?? "")),
    ])).map((e) => [e.handle, e]),
  );

  const people = wanted.map((h) => toPerson(rows.get(h)!, events));
  // An estimate may itself come from the wedding or the children.
  const births = new Map(people.map((p) => [p.handle, p.birth?.estimated ? null : p.birth]));
  const families = familyRows.map((f): FamilyLink => {
    const children = (f.child_ref_list ?? []).map((c) => c.ref ?? "").filter(Boolean);
    const dated = (types: Set<number>) =>
      (f.event_ref_list ?? []).map((r) => events.get(r.ref ?? "")).filter((e) => e && types.has(e.type?.value ?? -1)).map((e) => dateSpan(e!.date)).find((d) => d !== null) ?? null;
    const birth = (h: string | null) => births.get(h ?? "") ?? null;
    return {
      father: f.father_handle || null,
      mother: f.mother_handle || null,
      children,
      since: coupleSince(dated(WEDDING) ?? dated(NEAR_WEDDING), children.map(birth), [birth(f.father_handle), birth(f.mother_handle)]),
    };
  });
  const joined = new Map(from.map((h) => [h, joinedFamily(families, h)]));

  const took = new Map<string, FamilyEvent>();
  const takesPart = (ref: string | undefined, who: (string | null)[]) => {
    const e = events.get(ref ?? "");
    const type = e ? typeName(e.type, "EventType") : "";
    if (!e || !type || type.startsWith("_") || NOT_AN_OCCASION.has(type)) return;
    const known = took.get(e.handle) ?? { handle: e.handle, type, date: e.date, place: e.place || null, people: [] };
    known.people = [...new Set([...known.people, ...who.filter((h): h is string => !!h)])];
    took.set(e.handle, known);
  };
  // Nearest people first, so the first to bring up an event ranks it.
  for (const h of wanted) rows.get(h)!.event_ref_list?.forEach((r) => takesPart(r.ref, [h]));
  for (const f of familyRows) f.event_ref_list?.forEach((r) => takesPart(r.ref, [f.father_handle, f.mother_handle]));
  const closeness = new Map(wanted.map((h) => [h, inPhoto.includes(h) ? inPhoto.length + 1 : total(h)]));
  const near = (e: FamilyEvent) => e.people.reduce((sum, h) => sum + (closeness.get(h) ?? 0), 0);

  return {
    marked: people.filter((p) => isMarked.has(p.handle)),
    candidates: people
      .filter((p) => !isMarked.has(p.handle))
      .map((p) => {
        const of = kin.get(p.handle) ?? new Map<string, number>();
        return { ...p, kin: of, joined: new Map([...of.keys()].map((h) => [h, joined.get(h)?.get(p.handle) ?? null])), attached: isAttached.has(p.handle) };
      }),
    families,
    events: [...took.values()].sort((a, b) => near(b) - near(a)),
  };
}
