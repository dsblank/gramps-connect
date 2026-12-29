// What an article's `{{card: …}}` shows (styledText.ts's parseCardBlock): a
// person or family's photo, name, main dates and places. Read from the tree
// when the article is shown or turned into a PDF, so a correction shows up
// and each reader gets only what the server lets them see.
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { t } from "../i18n/i18n";
import { displayDate, personName } from "../components/related/summary";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { displayPlaceTitle } from "./placeIndex";
import { pointPhotos } from "./storyBuilder";
import { IMAGE_PLACEHOLDER, MEDIA_LINK_RE, type StyledText } from "./styledText";

export interface CardPhoto {
  handle: string;
  rect?: number[];
  private: boolean;
}

/** "Birth: 26 Nov 1847, Copenhagen", in parts so that the private ones can
 * be left out of a PDF. */
export interface CardFact {
  type: string;
  date: string;
  place: string;
  private: boolean;
  placePrivate: boolean;
}

export interface CardPerson {
  handle: string;
  name: string;
  private: boolean;
  photo: CardPhoto | null;
  facts: CardFact[];
}

export interface ArticleCard {
  type: "person" | "family";
  handle: string;
  private: boolean;
  /** The person, or the family's partners. */
  people: CardPerson[];
  /** The family's marriage; a person's facts are their own. */
  facts: CardFact[];
  /** Whether each child, or their link to the family, is private. */
  children: boolean[];
}

type Raw = Record<string, any>;

/** Those of `handles` this user can see, by handle. One request. */
async function fetchMany(token: string, path: string, handles: string[], params: string): Promise<Map<string, Raw>> {
  const wanted = [...new Set(handles)];
  if (!wanted.length) return new Map();
  const res = await apiFetch(`${API_BASE}/api/${path}/?handles=${wanted.map(encodeURIComponent).join(",")}&${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return new Map();
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return new Map(((await res.json()) as Raw[]).map((obj) => [String(obj.handle), obj]));
}

// The events Gramps itself falls back to (gen/utils/db.py).
const BIRTH_FALLBACK = ["Stillbirth", "Baptism", "Christening"];
const DEATH_FALLBACK = ["Stillbirth", "Burial", "Cremation", "Cause Of Death", "Probate"];
const MARRIAGE_FALLBACK = ["Engagement", "Alternate Marriage"];

/** The object's events with their references, by handle: one the user can't
 * see is missing from `extended`, so positions can't be trusted. */
function eventsOf(obj: Raw): { ref: Raw; event: Raw }[] {
  const byHandle = new Map(((obj.extended?.events ?? []) as Raw[]).filter(Boolean).map((e) => [e.handle, e]));
  return ((obj.event_ref_list ?? []) as Raw[]).flatMap((ref) => {
    const event = byHandle.get(ref.ref);
    return event ? [{ ref, event }] : [];
  });
}

function lifeEvents(person: Raw): { ref: Raw; event: Raw }[] {
  const events = eventsOf(person);
  const pick = (index: number, fallback: string[]) => {
    const own = person.event_ref_list?.[index]?.ref;
    return events.find((e) => own && e.event.handle === own)
      ?? events.find((e) => fallback.includes(e.event.type) && e.ref.role === "Primary");
  };
  const found = [pick(person.birth_ref_index, BIRTH_FALLBACK), pick(person.death_ref_index, DEATH_FALLBACK)].filter((e) => !!e);
  return [...new Set(found)];
}

function marriageEvents(family: Raw): { ref: Raw; event: Raw }[] {
  const events = eventsOf(family);
  const found = events.find((e) => e.event.type === "Marriage") ?? events.find((e) => MARRIAGE_FALLBACK.includes(e.event.type));
  return found ? [found] : [];
}

function toFact({ ref, event }: { ref: Raw; event: Raw }, places: Map<string, Raw>): CardFact {
  const place = event.place ? places.get(event.place) : undefined;
  return {
    type: String(event.type ?? ""),
    date: displayDate(event.date),
    place: place ? displayPlaceTitle(event.place, event.date as GrampsDate) ?? (place.title || place.name?.value || "") : "",
    private: Boolean(ref.private || event.private),
    placePrivate: Boolean(place?.private),
  };
}

const PERSON_PARAMS = "extend=event_ref_list&keys=handle,private,primary_name,media_list,event_ref_list,birth_ref_index,death_ref_index,extended";
const FAMILY_PARAMS = "extend=event_ref_list,child_ref_list&keys=handle,private,father_handle,mother_handle,event_ref_list,child_ref_list,extended";

const mediaOf = (person: Raw) => (person.media_list ?? []) as Raw[];

/** A person's photo: the first image in their media, `media` holding the
 * ones this user can see. */
function firstImage(person: Raw, media: Map<string, Raw>): CardPhoto | null {
  const photo = mediaOf(person).find((m) => String(media.get(m.ref)?.mime ?? "").startsWith("image/"));
  return photo
    ? { handle: photo.ref, rect: photo.rect?.length === 4 ? photo.rect : undefined, private: Boolean(photo.private || media.get(photo.ref)?.private) }
    : null;
}

/** The picture on a list's card: a photo, or for a person without one a
 * figure by their gender (PersonFigure.tsx). */
export interface CardPicture {
  photo: CardPhoto | null;
  gender?: number;
}

/** The pictures of several people, by the person's handle; none for someone
 * who's gone or can't be seen. Two requests however many people there are. */
export async function fetchPersonPictures(token: string, handles: string[]): Promise<Map<string, CardPicture>> {
  const people = await fetchMany(token, "people", handles, "keys=handle,gender,media_list");
  const media = await fetchMany(token, "media", [...people.values()].flatMap(mediaOf).map((m) => m.ref), "keys=handle,mime,private");
  return new Map([...people].map(([handle, person]) => [handle, { photo: firstImage(person, media), gender: person.gender ?? 2 }]));
}

/** The first of each record's `refs` that's an image this user can see. */
async function firstImages(token: string, refs: Map<string, Raw[]>): Promise<Map<string, CardPicture>> {
  const media = await fetchMany(token, "media", [...refs.values()].flat().map((m) => m.ref), "keys=handle,mime,private");
  return new Map([...refs].map(([handle, media_list]) => [handle, { photo: firstImage({ media_list }, media) }]));
}

/** Each story's first image, from its opening card on. */
export async function fetchStoryPictures(token: string, handles: string[]): Promise<Map<string, CardPicture>> {
  const notes = await fetchMany(token, "notes", handles, "keys=handle,text");
  return firstImages(token, new Map([...notes].map(([handle, note]) => {
    let points: unknown;
    try {
      points = JSON.parse(note.text?.string ?? "")?.points;
    } catch {
      // Not a story after all: no picture.
    }
    const photos = Array.isArray(points) ? points.filter(Boolean).flatMap(pointPhotos) : [];
    return [handle, photos.map((ref) => ({ ref }))];
  })));
}

/** Each article's lead image (its source's first, BlogPostView.tsx), or
 * else the first picture in its text. */
export async function fetchArticlePictures(token: string, handles: string[]): Promise<Map<string, CardPicture>> {
  const sources = await fetchMany(token, "sources", handles, "keys=handle,media_list,note_list");
  const textOf = (source: Raw) => (source.note_list ?? [])[0] as string | undefined;
  const notes = await fetchMany(token, "notes", [...sources.values()].flatMap((s) => textOf(s) ?? []), "keys=handle,text");
  return firstImages(token, new Map([...sources].map(([handle, source]) =>
    [handle, [...mediaOf(source), ...picturesIn(notes.get(textOf(source) ?? "")?.text)]])));
}

/** The pictures in a note's text, in order (not its links to photos). */
function picturesIn(text: StyledText | undefined): Raw[] {
  // Gramps counts characters, where a string's own index counts an emoji
  // as two.
  const characters = [...(text?.string ?? "")];
  return (text?.tags ?? [])
    .flatMap((tag) => {
      const ref = MEDIA_LINK_RE.exec(String(tag.value))?.[1];
      return ref ? tag.ranges.map(([start]) => ({ ref, start })) : [];
    })
    .filter(({ start }) => characters[start] === IMAGE_PLACEHOLDER)
    .sort((a, b) => a.start - b.start);
}

/** The card's record as it is now, or null when it's gone, can't be seen,
 * or couldn't be read (the card is then left out). */
export async function fetchArticleCard(token: string, type: ArticleCard["type"], handle: string): Promise<ArticleCard | null> {
  try {
    const family = type === "family" ? (await fetchMany(token, "families", [handle], FAMILY_PARAMS)).get(handle) : undefined;
    if (type === "family" && !family) return null;
    const wanted: string[] = family ? [family.father_handle, family.mother_handle].filter(Boolean) : [handle];
    const records = await fetchMany(token, "people", wanted, PERSON_PARAMS);
    const people = wanted.flatMap((h) => records.get(h) ?? []);
    if (!people.length) return null;

    const lives = people.map(lifeEvents);
    const marriage = family ? marriageEvents(family) : [];
    const [places, media] = await Promise.all([
      fetchMany(token, "places", [...lives.flat(), ...marriage].map((e) => e.event.place).filter(Boolean), "keys=handle,title,name,private"),
      fetchMany(token, "media", people.flatMap(mediaOf).map((m) => m.ref), "keys=handle,mime,private"),
    ]);
    const children = new Map(((family?.extended?.children ?? []) as Raw[]).filter(Boolean).map((c) => [c.handle, c]));
    return {
      type,
      handle,
      private: Boolean((family ?? people[0]).private),
      people: people.map((person, i) => {
        const photo = firstImage(person, media);
        return {
          handle: person.handle,
          name: personName(person),
          private: Boolean(person.private),
          photo,
          facts: lives[i].map((e) => toFact(e, places)),
        };
      }),
      facts: marriage.map((e) => toFact(e, places)),
      children: ((family?.child_ref_list ?? []) as Raw[])
        .filter((ref) => children.has(ref.ref))
        .map((ref) => Boolean(ref.private || children.get(ref.ref)?.private)),
    };
  } catch (err) {
    console.warn("[article] couldn't read a card's record", err);
    return null;
  }
}

export async function fetchArticleCardNow(type: ArticleCard["type"], handle: string): Promise<ArticleCard | null> {
  return fetchArticleCard(await getToken(), type, handle);
}

/** A card without what is marked private, or null when nothing is left. */
export function publicCard(card: ArticleCard): ArticleCard | null {
  const facts = (list: CardFact[]) => list.filter((f) => !f.private).map((f) => (f.placePrivate ? { ...f, place: "" } : f));
  const people = card.people
    .filter((p) => !p.private)
    .map((p) => ({ ...p, photo: p.photo?.private ? null : p.photo, facts: facts(p.facts) }));
  if (card.private || !people.length) return null;
  return { ...card, people, facts: facts(card.facts), children: card.children.filter((priv) => !priv) };
}

export function cardTitle(card: ArticleCard): string {
  return card.people.map((p) => p.name).join(" & ");
}

function factLine(fact: CardFact): string {
  const when = [fact.date, fact.place].filter(Boolean).join(", ");
  return when ? `${t(fact.type)}: ${when}` : "";
}

/** The lines under the name. A family's say when the couple married and how
 * many children they had; the partners' own dates are on their own cards. */
export function cardLines(card: ArticleCard): string[] {
  const facts = card.type === "family" ? card.facts : card.people[0]?.facts ?? [];
  const lines = facts.map(factLine).filter(Boolean);
  if (card.children.length) lines.push(`${t("Children")}: ${card.children.length}`);
  return lines;
}
