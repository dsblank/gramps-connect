// Birth/death/marriage dates (and places) for chart labels (Tree, Fan, Family graph) and search
// snippets, formatted per the tree's display settings rather than taken
// from gramps-web-api's `profile.birth.date` -- that string is formatted
// with the *server's* preferences.date-format, which no request can change.
//
// The person JSON those callers already have carries the raw event refs
// (event_ref_list + birth_ref_index/death_ref_index), and the Events cache
// has each event's raw date, so the date can be re-formatted locally. The
// event is picked the way the profile picks it -- gramps' own
// get_birth_or_fallback/get_death_or_fallback (gen/utils/db.py): the
// birth/death ref, else the first primary-role fallback event (baptism,
// christening, burial, ...). When that event isn't cached (Events not
// loaded yet, or not reached by a background fill), the server's string is
// used as before.
import { Calendar, gregorianYmd, parseDate, type GrampsDate } from "@gramps-connect/gramps-date";
import { getViewStore } from "./registry";
import { displayPlaceTitle, formatDisplayDate, parseDisplayDate } from "./placeIndex";

// gen/lib/eventtype.py / eventroletype.py values.
const MARRIAGE = 1;
const BIRTH_FALLBACK = new Set([45, 15, 22]); // STILLBIRTH, BAPTISM, CHRISTEN
const DEATH_FALLBACK = new Set([45, 19, 24, 20, 39]); // STILLBIRTH, BURIAL, CREMATION, CAUSE_DEATH, PROBATE
const MARRIAGE_FALLBACK = new Set([6, 10]); // ENGAGEMENT, MARR_ALT
const ROLE_PRIMARY = 1, ROLE_FAMILY = 8;

type Which = "birth" | "death" | "marriage";

interface ObjectWithEvents {
  event_ref_list?: { ref?: string; role?: { value?: number } | number }[];
  birth_ref_index?: number;
  death_ref_index?: number;
  profile?: Partial<Record<Which, { date?: string; place?: string }>>;
}

interface CachedEvent {
  date: GrampsDate | null;
  type: number | null;
  place: string | null;
  /** The place's name, when `place` may not be in the Places cache (an
   * unsaved place on the Evidence Board). */
  placeTitle?: string;
}

/** An event the caller holds itself, ahead of the Events cache -- the
 * Evidence Board's records, which may have unsaved changes or not be
 * saved at all. `undefined` for one it doesn't hold. */
export type LocalEvent = CachedEvent;
export type EventLookup = (handle: string) => LocalEvent | undefined;

let eventLoadRequested = false;

function roleValue(role: { value?: number } | number | undefined): number | undefined {
  return typeof role === "number" ? role : role?.value;
}

function readEvent(handle: string): CachedEvent | null {
  const row = getViewStore("event").readRowByHandle(handle, ["date", "event_type", "place"]);
  if (!row) return null;
  const [dateJson, typeJson, place] = row as [string | null, string | null, string | null];
  try {
    return {
      date: dateJson ? (JSON.parse(dateJson) as GrampsDate) : null,
      type: typeJson ? ((JSON.parse(typeJson) as { value?: number }).value ?? null) : null,
      place: place || null,
    };
  } catch {
    return null;
  }
}

/** The event the server's profile shows for `which`, read from the Events
 * cache -- `null` when that can't be determined locally (the caller keeps
 * the server's text), `"none"` when the object has no such event. */
function resolveEvent(obj: ObjectWithEvents, which: Which, lookup?: EventLookup): CachedEvent | "none" | null {
  const refs = obj.event_ref_list;
  // Not in the JSON at all (the caller fetched a subset of keys): nothing
  // to go on locally.
  if (!refs) return null;
  if (!refs.length) return "none";

  const local = refs.map((ref) => (ref.ref && lookup ? lookup(ref.ref) : undefined));
  const store = getViewStore("event");
  if (local.some((event, i) => !event && refs[i].ref) && !store.getSnapshot().loadedCount) {
    if (!eventLoadRequested) {
      eventLoadRequested = true;
      store.ensureLoaded().catch(() => {
        eventLoadRequested = false;
      });
    }
    return null;
  }

  // Every candidate has to be readable, or we can't know which one the
  // server picked -- bail out to its text rather than guess.
  const events: (CachedEvent | null)[] = refs.map((ref, i) => local[i] ?? (ref.ref ? readEvent(ref.ref) : null));
  if (events.some((event, i) => !event && refs[i].ref)) return null;

  if (which === "marriage") {
    // get_marriage_or_fallback: the first MARRIAGE event, else the first
    // primary/family-role ENGAGEMENT or alternate marriage.
    const marriage = events.find((event) => event?.type === MARRIAGE);
    if (marriage) return marriage;
    const fallback = events.find(
      (event, i) =>
        event && event.type !== null && MARRIAGE_FALLBACK.has(event.type) &&
        [ROLE_PRIMARY, ROLE_FAMILY].includes(roleValue(refs[i].role) ?? -1),
    );
    return fallback ?? "none";
  }

  // get_birth_or_fallback / get_death_or_fallback: the birth/death ref,
  // else the first primary-role fallback event.
  const index = which === "birth" ? obj.birth_ref_index : obj.death_ref_index;
  if (index !== undefined && index >= 0 && events[index]) return events[index]!;
  const fallbackTypes = which === "birth" ? BIRTH_FALLBACK : DEATH_FALLBACK;
  const fallback = events.find(
    (event, i) => event && event.type !== null && fallbackTypes.has(event.type) && roleValue(refs[i].role) === ROLE_PRIMARY,
  );
  return fallback ?? "none";
}

/** The server's own formatted date (a profile's, written in the server's
 * date format, usually ISO: "1855-06-21") in the tree's display format, so
 * it reads like every other date while the Events cache is still loading.
 * Profiles come in English or in the interface language, so both are
 * tried; text neither can read is shown as the server wrote it. */
export function displayServerDate(text: string): string {
  if (!text) return "";
  try {
    let date = parseDate(text, { locale: "en" });
    if (date.text) date = parseDisplayDate(text);
    return date.text ? text : formatDisplayDate(date) || text;
  } catch {
    return text;
  }
}

/** The event itself, for working with its date; null when there's none.
 * Until the Events cache can answer, its date is read from the server's
 * text. */
export function lifeEvent(obj: ObjectWithEvents | null | undefined, which: Which): { date: GrampsDate | null } | null {
  if (!obj) return null;
  const event = resolveEvent(obj, which);
  if (event === "none") return null;
  if (event) return { date: event.date };
  const text = obj.profile?.[which]?.date;
  if (!text) return which === "death" && (obj.death_ref_index ?? -1) >= 0 ? { date: null } : null;
  try {
    const date = parseDate(text, { locale: "en" });
    return { date: date.text ? parseDisplayDate(text) : date };
  } catch {
    return { date: null };
  }
}

/** A person's birth/death or a family's marriage date as display text, ""
 * when there's none. */
export function lifeEventDate(obj: ObjectWithEvents | null | undefined, which: Which): string {
  if (!obj) return "";
  const event = resolveEvent(obj, which);
  if (event === null) return displayServerDate(obj.profile?.[which]?.date ?? "");
  return event === "none" ? "" : formatDisplayDate(event.date);
}

/** Same event's place, as the display settings say to title it. */
export function lifeEventPlace(obj: ObjectWithEvents | null | undefined, which: Which, lookup?: EventLookup): string {
  if (!obj) return "";
  const serverText = obj.profile?.[which]?.place ?? "";
  const event = resolveEvent(obj, which, lookup);
  if (event === null) return serverText;
  if (event === "none" || !event.place) return "";
  return displayPlaceTitle(event.place, event.date) ?? (event.placeTitle || serverText);
}

/** The same event's year in the Gregorian calendar, as text ("" when
 * there's none) -- for search terms sent to other sites (store/
 * externalSearch.ts), which want a plain year whatever calendar the date
 * was entered in. A non-Gregorian date is converted through its sortval
 * (a day number); a Gregorian one, or one with no sortval, reads the year
 * straight from dateval. When the events cache can't answer, the first
 * 3-4 digit number in the server's formatted date stands in. */
export function lifeEventYear(obj: ObjectWithEvents | null | undefined, which: Which, lookup?: EventLookup): string {
  if (!obj) return "";
  const event = resolveEvent(obj, which, lookup);
  if (event === null) return obj.profile?.[which]?.date?.match(/\b\d{3,4}\b/)?.[0] ?? "";
  if (event === "none" || !event.date) return "";
  const { dateval, calendar, sortval } = event.date;
  const year = calendar !== Calendar.GREGORIAN && sortval ? gregorianYmd(sortval)[0] : dateval[2];
  return year > 0 ? String(year) : "";
}
