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
import { loadEvent, loadPeople, loadPhotoContext, type PhotoContext, type PhotoPeople } from "./load";
import { dateSpan, photoYears, rankPeople, weighFaces, yearSummary, type AgeRange, type FaceGender, type FamilyEvent, type Match, type OccasionFit, type OtherFace } from "./match";

export const SHOWN = 8;
/** A photo dated within this many years gets ages; wider, birth years. */
const DATED_WITHIN = 12;
/** An estimated birth wider than this says too little to show. */
const WORTH_SAYING = 60;

/** What the image is said to show. */
export type Occasion = { kind: "type"; type: string } | { kind: "event"; handle: string; label: string };

export interface LikelyPerson {
  handle: string;
  name: string;
  /** "Anna's sister, about 34 in 1921" */
  reason: string;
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
  const age = when.year - born;
  if (when.width > DATED_WITHIN || age < 1) return t("born {year}").replace("{year}", String(born));
  return (when.width <= 1 ? t("about {age} in {year}") : t("about {age} around {year}"))
    .replace("{age}", String(age))
    .replace("{year}", String(when.year));
}

const pairKey = (from: string, to: string) => `${from}\n${to}`;

export function useLikelyPeople({ media, marked, ages, others, age, gender, taken, occasion }: {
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
  /** Null for none, undefined to go by the event the image belongs to. */
  occasion: Occasion | null | undefined;
}): {
  /** The image's. */
  title: string;
  likely: LikelyPerson[];
  /** What the family took part in, and what to call them. */
  events: readonly FamilyEvent[];
  names: ReadonlyMap<string, string>;
  /** The one event gone by: chosen, or the one the image belongs to. */
  event: FamilyEvent | null;
  /** The date of the event chosen, else the image's own, or its event's. */
  date: GrampsDate | null;
  /** Only its own. */
  own: GrampsDate | null;
  /** The year the ages point to, when that says more than the date. */
  suggested: number | null;
  /** The events the image belongs to. */
  belongsTo: readonly string[];
  /** Everything is in. */
  ready: boolean;
  /** Whether there's anyone to rank, so an age or a date would help. */
  ranks: boolean;
} {
  const { maxAge } = useDisplaySettings().living;
  const markedKey = [...new Set(marked)].sort().join("\n");
  const [loaded, setLoaded] = useState<{ context: PhotoContext; people: PhotoPeople; event: FamilyEvent | null; key: string } | null>(null);
  const eventKey = occasion === undefined ? "its own" : occasion?.kind === "event" ? occasion.handle : "";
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
  const top = useMemo(
    () => (loaded && weighed ? rankPeople(loaded.people.candidates, weighed.years, { free: weighed.free, age, gender, places: [...loaded.context.places, ...(chosen?.place ? [chosen.place] : [])], maxAge, occasion: fits }).slice(0, SHOWN) : []),
    // `age` is a new object on every render.
    [loaded, weighed, age?.min, age?.max, gender, maxAge, fits, chosen],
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
  if (!loaded || !years) return { title: "", likely: [], events: [], names, event: null, date: null, own: null, suggested: null, belongsTo: [], ready: false, ranks: false };
  const when = yearSummary(years);
  const said = dateSpan(taken === undefined ? date : taken);
  const aged = ages.size > 0 || others.some((f) => f.age);
  const suggested = aged && when.width <= DATED_WITHIN && !(said && when.year < said.max && when.year + 1 > said.min) ? when.year : null;
  const likely = top.map((match) => {
    const { person, relativeOf, place, event } = match;
    const relation = relativeOf && relations.get(pairKey(relativeOf, person.handle));
    const title = place && displayPlaceTitle(place);
    const reasons = [
      person.attached ? t("has this image") : relation ? t("{0}'s {1}").replace("{0}", names.get(relativeOf!) ?? "").replace("{1}", relation) : "",
      event ? t(event.type) : "",
      ageReason(match, when),
      title ? t("was in {place}").replace("{place}", title) : "",
    ];
    return { handle: person.handle, name: person.name, reason: reasons.filter(Boolean).join(", ") };
  });
  return { title: loaded.context.title, likely, events: loaded.people.events, names, event: occasion === null || kind ? null : loaded.event, date, own: loaded.context.own, suggested, belongsTo: loaded.context.events.map((e) => e.handle), ready: true, ranks: loaded.people.candidates.length > 0 };
}
