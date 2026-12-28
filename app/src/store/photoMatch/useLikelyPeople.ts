// The likely people "Who is this?" offers before anything is typed, each
// with the reason in a few words. Loaded once per photo and set of marked
// people; a typed age or a gender only re-ranks what's already here.
import { useEffect, useMemo, useState } from "react";
import { getToken } from "../../auth/auth";
import { t } from "../../i18n/i18n";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { useDisplaySettings } from "../displaySettings";
import { displayPlaceTitle } from "../placeIndex";
import { fetchRelationshipPaths } from "../relationshipPathsApi";
import { closestFamily } from "./family";
import { NOT_AN_OCCASION } from "./imageFacts";
import { loadEvent, loadPeople, loadPhotoContext, placesWithin, type PhotoContext, type PhotoPeople } from "./load";
import { dateSpan, photoYears, rankPeople, weighFaces, yearSummary, type AgeRange, type FaceGender, type FamilyEvent, type Match, type OccasionFit, type OtherFace, type Span } from "./match";

export const SHOWN = 8;
/** A photo dated within this many years gets ages; wider, birth years. */
const DATED_WITHIN = 12;
/** An estimated birth wider than this says too little to show. */
const WORTH_SAYING = 60;

/** What the image is said to show. */
export type Occasion = { kind: "type"; type: string } | { kind: "event"; handle: string; label: string };

export interface ImagePlace {
  handle: string;
  label: string;
}

/** What the image was said to show. An event has a place of its own, so it's
 * one side or the other; what was picked on the other is kept. Not saved. */
export interface ImageSetting {
  /** Undefined to go by what the image is on already. */
  side?: "occasion" | "location";
  /** Null for none, undefined to go by the event the image belongs to. */
  occasion?: Occasion | null;
  /** The same, by the image's own place. */
  location?: ImagePlace | null;
}

export interface LikelyPerson {
  handle: string;
  name: string;
  /** "Anna's sister, about 34 in 1921" */
  reason: string;
}

/** How old someone was then, by their recorded birth, in whole years; null
 * when that or the image's year isn't known well enough to say. */
export function ageThen(birth: Span | null, when: { year: number; width: number }): number | null {
  if (!birth || birth.open || birth.estimated || when.width > DATED_WITHIN) return null;
  return when.year - Math.floor((birth.min + birth.max) / 2);
}

/** About how old someone marked in the image was: "about 34"; "probably 13–28" by an estimated birth; when they
 * were born if that's no earlier than the image; "" when it can't be said. */
export function markedAge(birth: Span | null, when: { year: number; width: number }, maxAge: number): string {
  if (birth?.estimated) {
    if (birth.open || when.width > DATED_WITHIN || birth.max - birth.min > WORTH_SAYING) return "";
    const from = Math.max(0, when.year - Math.floor(birth.max));
    const to = Math.min(maxAge, when.year - Math.floor(birth.min));
    return to < 1 || from > to ? "" : t("probably {from}–{to}").replace("{from}", String(from)).replace("{to}", String(to));
  }
  const age = ageThen(birth, when);
  if (age === null) return "";
  if (age < 1) return t("born {year}").replace("{year}", String(when.year - age));
  return t("about {age}").replace("{age}", String(age));
}

/** Their age then, or when they were born; "" with nothing to go by. */
export function ageReason(match: Match, when: { year: number; width: number }): string {
  const { birth } = match.person;
  if (!birth || birth.open) return "";
  if (birth.estimated) {
    if (birth.max - birth.min > WORTH_SAYING) return "";
    return t("probably born {from}–{to}").replace("{from}", String(Math.floor(birth.min))).replace("{to}", String(Math.floor(birth.max)));
  }
  const born = Math.floor((birth.min + birth.max) / 2);
  const age = ageThen(birth, when);
  if (age === null || age < 1) return t("born {year}").replace("{year}", String(born));
  return (when.width <= 1 ? t("about {age} in {year}") : t("about {age} around {year}"))
    .replace("{age}", String(age))
    .replace("{year}", String(when.year));
}

const pairKey = (from: string, to: string) => `${from}\n${to}`;

export function useLikelyPeople({ media, marked, ages, others, age, gender, taken, setting }: {
  media: string;
  marked: string[];
  ages: ReadonlyMap<string, AgeRange>;
  /** Faces with a box but no name yet, other than this one. Must be the
   * same array until they change. */
  others: readonly OtherFace[];
  age: AgeRange | null;
  gender: FaceGender;
  /** When someone said the photo was taken: null for "no idea", undefined
   * to go by the photo's own date. Must be the same object until it changes. */
  taken: GrampsDate | null | undefined;
  setting: ImageSetting;
}): {
  /** The image's. */
  title: string;
  likely: LikelyPerson[];
  /** markedAge() of the people marked in it, by handle. */
  agesThen: ReadonlyMap<string, string>;
  /** What those are: "Age in 1962", so they aren't taken for ages today. */
  agesHeading: string;
  /** What the family took part in, and what to call them. */
  events: readonly FamilyEvent[];
  names: ReadonlyMap<string, string>;
  /** The one event gone by: chosen, or the one the image belongs to. */
  event: FamilyEvent | null;
  /** Which of the two the image goes by, chosen or not. */
  side: "occasion" | "location";
  /** The place gone by, on that side: chosen, or the image's own. */
  location: ImagePlace | null;
  /** The date of the event chosen, else the image's own, or its event's. */
  date: GrampsDate | null;
  /** Only its own. */
  own: GrampsDate | null;
  /** The year the ages point to, when that says more than the date. */
  suggested: number | null;
  /** The events and places the image is on. */
  belongsTo: readonly string[];
  /** Just the events. */
  ownEvents: readonly string[];
  /** Everything is in. */
  ready: boolean;
  /** Whether there's anyone to rank, so an age or a date would help. */
  ranks: boolean;
} {
  const { maxAge } = useDisplaySettings().living;
  const markedKey = [...new Set(marked)].sort().join("\n");
  const [loaded, setLoaded] = useState<{ context: PhotoContext; people: PhotoPeople; event: FamilyEvent | null; key: string } | null>(null);
  // With only a place of its own, that's what there is to go by.
  const side = setting.side ?? (loaded && !loaded.context.events.length && loaded.context.ownPlaces.length ? "location" : "occasion");
  const occasion = side === "location" ? null : setting.occasion;
  const eventKey = setting.side === "location" ? "" : setting.occasion === undefined ? "its own" : setting.occasion?.kind === "event" ? setting.occasion.handle : "";
  /** Relationship words by pair, "" when there are none. */
  const [relations, setRelations] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    const controller = new AbortController();
    // Another occasion keeps the list until the new one is in.
    const key = `${media}\n${markedKey}`;
    setLoaded((known) => (known?.key === key ? known : null));
    (async () => {
      const token = await getToken();
      const context = await loadPhotoContext(token, media, controller.signal);
      const handles = markedKey ? markedKey.split("\n") : [];
      const attached = context.attached.filter((h) => !handles.includes(h));
      const own = context.events.length === 1 && !NOT_AN_OCCASION.has(context.events[0].type) ? context.events[0].handle : "";
      const shows = eventKey === "its own" ? own : eventKey;
      const event = shows ? await loadEvent(token, shows, controller.signal) : null;
      const people = await loadPeople(token, handles, attached, controller.signal, event?.people);
      if (!controller.signal.aborted) setLoaded({ context, people, event, key });
    })().catch((err) => {
      // Only a help: finding someone by name still works.
      if (!controller.signal.aborted) console.error("[photo] no likely people", err);
    });
    return () => controller.abort();
  }, [media, markedKey, eventKey]);

  const kind = occasion?.kind === "type" ? occasion.type : null;
  const chosen = occasion?.kind === "event" && loaded?.event?.handle === occasion.handle ? loaded.event : null;
  const fits = useMemo((): OccasionFit | null => {
    if (!loaded) return null;
    const events = kind ? loaded.people.events.filter((e) => e.type === kind) : loaded.event ? [loaded.event] : [];
    const { families } = loaded.people;
    return events.length ? { events, familyOf: (h) => closestFamily(families, h) } : null;
  }, [loaded, kind]);
  const date = (dateSpan(chosen?.date) && chosen!.date) || loaded?.context.date || null;

  const weighed = useMemo(() => {
    if (!loaded) return null;
    // A photo someone has is likely from their lifetime, marked in it or not.
    const { marked: inPhoto, candidates } = loaded.people;
    // The closer someone who took part is to those in the photo, the more
    // likely it's that wedding.
    const closeness = new Map([...inPhoto.map((p) => [p.handle, 1] as const), ...candidates.map((p) => [p.handle, Math.min(1, Math.max(0, ...p.kin.values()))] as const)]);
    const around = !kind ? [] : (fits?.events ?? []).flatMap((e) => {
      const span = dateSpan(e.date);
      return span ? [{ span, weight: Math.max(0.05, ...e.people.map((h) => closeness.get(h) ?? 0)) }] : [];
    });
    const alone = photoYears(
      dateSpan(taken === undefined ? date : taken),
      [...inPhoto, ...candidates.filter((p) => p.attached)],
      ages,
      { sure: !!taken, maxAge, around },
    );
    return weighFaces(candidates, alone, others, { maxAge, occasion: fits });
  }, [loaded, ages, others, taken, maxAge, fits, kind, date]);
  const years = weighed?.years ?? null;

  const ownPlace = loaded?.context.ownPlaces[0];
  const location = side !== "location" ? null : setting.location !== undefined ? setting.location : ownPlace ? { handle: ownPlace.handle, label: displayPlaceTitle(ownPlace.handle) || ownPlace.title } : null;
  const where = side === "location" ? (location ? [location.handle] : []) : [...(loaded?.context.places ?? []), ...(chosen?.place ? [chosen.place] : [])];
  const whereKey = [...new Set(where)].join("\n");
  /** The places to look for in people's lives, each with the one it's in. */
  const [inside, setInside] = useState<{ key: string; places: ReadonlyMap<string, string> }>({ key: "", places: new Map() });
  useEffect(() => {
    if (!loaded || !whereKey) return;
    const controller = new AbortController();
    const among = [...new Set(loaded.people.candidates.flatMap((p) => [...p.places]))];
    getToken()
      .then((token) => placesWithin(token, whereKey.split("\n"), among, controller.signal))
      .then((places) => !controller.signal.aborted && setInside({ key: whereKey, places }))
      // The place itself still counts.
      .catch((err) => !controller.signal.aborted && console.error("[photo] no places inside", err));
    return () => controller.abort();
  }, [loaded, whereKey]);
  const places = useMemo(() => (inside.key === whereKey ? inside.places : new Map(whereKey.split("\n").filter(Boolean).map((p) => [p, p]))), [inside, whereKey]);

  const top = useMemo(
    () => (loaded && weighed ? rankPeople(loaded.people.candidates, weighed.years, { free: weighed.free, age, gender, places: [...places.keys()], maxAge, occasion: fits }).slice(0, SHOWN) : []),
    // `age` is a new object on every render.
    [loaded, weighed, age?.min, age?.max, gender, maxAge, fits, places],
  );

  // Gramps' own word for each relationship, in the user's language.
  useEffect(() => {
    let cancelled = false;
    for (const { person, relativeOf } of top) {
      if (!relativeOf || relations.has(pairKey(relativeOf, person.handle))) continue;
      fetchRelationshipPaths(relativeOf, person.handle, { maxPaths: 1 })
        .then((paths) => paths[0]?.steps.slice(-1)[0]?.label ?? "", () => "")
        .then((label) => !cancelled && setRelations((known) => new Map(known).set(pairKey(relativeOf, person.handle), label)));
    }
    return () => {
      cancelled = true;
    };
    // Each answer changes `relations`; only a new list needs asking about.
  }, [top]);

  const names = useMemo(() => new Map([...(loaded?.people.marked ?? []), ...(loaded?.people.candidates ?? [])].map((p) => [p.handle, p.given])), [loaded]);
  if (!loaded || !years) return { title: "", likely: [], agesThen: new Map(), agesHeading: "", events: [], names, event: null, side, location, date: null, own: null, suggested: null, belongsTo: [], ownEvents: [], ready: false, ranks: false };
  const when = yearSummary(years);
  const said = dateSpan(taken === undefined ? date : taken);
  const aged = ages.size > 0 || others.some((f) => f.age);
  const suggested = aged && when.width <= DATED_WITHIN && !(said && when.year < said.max && when.year + 1 > said.min) ? when.year : null;
  const likely = top.map((match) => {
    const { person, relativeOf, place, event } = match;
    const relation = relativeOf && relations.get(pairKey(relativeOf, person.handle));
    const at = place && places.get(place);
    const title = at && (displayPlaceTitle(at) || (at === location?.handle ? location.label : ""));
    const reasons = [
      person.attached ? t("has this image") : relation ? t("{0}'s {1}").replace("{0}", names.get(relativeOf!) ?? "").replace("{1}", relation) : "",
      event ? t(event.type) : "",
      ageReason(match, when),
      title ? t("was in {place}").replace("{place}", title) : "",
    ];
    return { handle: person.handle, name: person.name, reason: reasons.filter(Boolean).join(", ") };
  });
  const agesThen = new Map(loaded.people.marked.map((p) => [p.handle, markedAge(p.birth, when, maxAge)] as const));
  const agesHeading = (when.width <= 1 ? t("Age in {year}") : t("Age around {year}")).replace("{year}", String(when.year));
  return { title: loaded.context.title, likely, agesThen, agesHeading, events: loaded.people.events, names, event: occasion === null || kind ? null : loaded.event, side, location, date, own: loaded.context.own, suggested, belongsTo: [...loaded.context.events, ...loaded.context.ownPlaces].map((r) => r.handle), ownEvents: loaded.context.events.map((e) => e.handle), ready: true, ranks: loaded.people.candidates.length > 0 };
}
