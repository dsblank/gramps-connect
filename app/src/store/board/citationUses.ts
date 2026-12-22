// What a citation supports, for the Evidence Board's "What it says" (#82):
// the events that cite it (their dates and places are the facts offered
// first) and the people it could be about, whether or not any of them is
// pinned. A record doesn't know who cites it, so this asks the server for
// its backlinks.
import { getToken } from "../../auth/auth";
import { API_BASE } from "../../config";
import { apiFetch } from "../apiFetch";
import { factsOf } from "./facts";
import { loadRecords, NAMESPACE, type GrampsClass, type GrampsRecord, type Records } from "./records";

/** One citation can support hundreds of records (a whole census page or
 * book). These are only suggestions, so the first ones do. */
const MOST_RECORDS = 100;
/** Each event's people take a request of their own. */
const MOST_EVENTS_ASKED = 20;

type Backlinks = Record<string, string[]>;

async function backlinksOf(cls: GrampsClass, handle: string): Promise<Backlinks> {
  const res = await apiFetch(`${API_BASE}/api/${NAMESPACE[cls]}/${encodeURIComponent(handle)}?backlinks=1`, {
    headers: { Authorization: `Bearer ${await getToken()}` },
  });
  if (!res.ok) return {};
  return ((await res.json()) as { backlinks?: Backlinks }).backlinks ?? {};
}

/** The people with these Gramps IDs, by handle. */
async function peopleById(ids: string[]): Promise<string[]> {
  const res = await apiFetch(`${API_BASE}/api/people/query/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ select: ["handle"], where_expr: `gramps_id in ${JSON.stringify(ids)}`, limit: ids.length }),
  });
  if (!res.ok) return [];
  return ((await res.json()) as { items: { handle: string }[] }).items.map((i) => i.handle);
}

/** The people with these Gramps IDs: whom the write-up's facts name. */
export async function loadPeopleById(ids: string[]): Promise<Records> {
  const handles = await peopleById(ids);
  return handles.length ? loadRecords("Person", handles) : {};
}

/** The events and people behind `citation`, leaving out what's in `known`:
 * those citing it, the people and couples whose events cite it, and the
 * people its facts name. */
export async function loadCitationUses(citation: GrampsRecord, known: Records): Promise<Records> {
  const named = [...new Set(factsOf(citation).flatMap((f) => f.fact.people))];
  const [uses, namedPeople] = await Promise.all([backlinksOf("Citation", citation.handle), named.length ? peopleById(named) : []]);
  const events = (uses.event ?? []).slice(0, MOST_RECORDS);
  const people = new Set([...namedPeople, ...(uses.person ?? [])]);
  const families = new Set(uses.family ?? []);
  for (const links of await Promise.all(events.slice(0, MOST_EVENTS_ASKED).map((e) => backlinksOf("Event", e)))) {
    for (const h of links.person ?? []) people.add(h);
    for (const h of links.family ?? []) families.add(h);
  }
  const load = (cls: GrampsClass, handles: Iterable<string>) => {
    const wanted = [...new Set(handles)].filter((h) => !known[h]).slice(0, MOST_RECORDS);
    return wanted.length ? loadRecords(cls, wanted) : Promise.resolve({} as Records);
  };
  const [foundEvents, foundFamilies] = await Promise.all([load("Event", events), load("Family", families)]);
  for (const h of families) {
    const family = known[h] ?? foundFamilies[h];
    for (const p of [family?.father_handle, family?.mother_handle]) if (typeof p === "string" && p) people.add(p);
  }
  return { ...foundEvents, ...foundFamilies, ...(await load("Person", people)) };
}
