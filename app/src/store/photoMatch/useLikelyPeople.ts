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
import { loadPeople, loadPhotoContext, type PhotoContext, type PhotoPeople } from "./load";
import { dateSpan, photoYears, rankPeople, yearSummary, type AgeRange, type FaceGender, type Match } from "./match";

export const SHOWN = 5;
/** A photo dated within this many years gets ages; wider, birth years. */
const DATED_WITHIN = 12;

export interface LikelyPerson {
  handle: string;
  name: string;
  /** "Anna's sister, about 34 in 1921" */
  reason: string;
}

/** Their age then, or when they were born; "" with no birth date. */
export function ageReason(match: Match, when: { year: number; width: number }): string {
  const { birth } = match.person;
  if (!birth) return "";
  const born = Math.floor((birth.min + birth.max) / 2);
  const age = when.year - born;
  if (when.width > DATED_WITHIN || age < 1) return t("born {year}").replace("{year}", String(born));
  return (when.width <= 1 ? t("about {age} in {year}") : t("about {age} around {year}"))
    .replace("{age}", String(age))
    .replace("{year}", String(when.year));
}

const pairKey = (from: string, to: string) => `${from}\n${to}`;

export function useLikelyPeople({ media, marked, ages, age, gender, taken }: {
  media: string;
  marked: string[];
  ages: ReadonlyMap<string, AgeRange>;
  age: AgeRange | null;
  gender: FaceGender;
  /** When someone said the photo was taken: null for "no idea", undefined
   * to go by the photo's own date. Must be the same object until it changes. */
  taken: GrampsDate | null | undefined;
}): {
  likely: LikelyPerson[];
  /** The image's own date, or its event's. */
  date: GrampsDate | null;
  /** Only its own. */
  own: GrampsDate | null;
  /** Everything is in. */
  ready: boolean;
  /** Whether there's anyone to rank, so an age or a date would help. */
  ranks: boolean;
} {
  const { maxAge } = useDisplaySettings().living;
  const markedKey = [...new Set(marked)].sort().join("\n");
  const [loaded, setLoaded] = useState<{ context: PhotoContext; people: PhotoPeople } | null>(null);
  /** Relationship words by pair, "" when there are none. */
  const [relations, setRelations] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null);
    (async () => {
      const token = await getToken();
      const context = await loadPhotoContext(token, media, controller.signal);
      const handles = markedKey ? markedKey.split("\n") : [];
      const attached = context.attached.filter((h) => !handles.includes(h));
      const people = await loadPeople(token, handles, attached, controller.signal);
      if (!controller.signal.aborted) setLoaded({ context, people });
    })().catch((err) => {
      // Only a help: finding someone by name still works.
      if (!controller.signal.aborted) console.error("[photo] no likely people", err);
    });
    return () => controller.abort();
  }, [media, markedKey]);

  const years = useMemo(() => {
    if (!loaded) return null;
    // A photo someone has is likely from their lifetime, marked in it or not.
    const { marked: inPhoto, candidates } = loaded.people;
    return photoYears(
      dateSpan(taken === undefined ? loaded.context.date : taken),
      [...inPhoto, ...candidates.filter((p) => p.attached)],
      ages,
      { sure: !!taken, maxAge },
    );
  }, [loaded, ages, taken, maxAge]);
  const top = useMemo(
    () => (loaded && years ? rankPeople(loaded.people.candidates, years, { age, gender, places: loaded.context.places, maxAge }).slice(0, SHOWN) : []),
    // `age` is a new object on every render.
    [loaded, years, age?.min, age?.max, gender, maxAge],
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

  if (!loaded || !years) return { likely: [], date: null, own: null, ready: false, ranks: false };
  const when = yearSummary(years);
  const given = new Map([...loaded.people.marked, ...loaded.people.candidates].map((p) => [p.handle, p.given]));
  const likely = top.map((match) => {
    const { person, relativeOf, place } = match;
    const relation = relativeOf && relations.get(pairKey(relativeOf, person.handle));
    const title = place && displayPlaceTitle(place);
    const reasons = [
      person.attached ? t("has this image") : relation ? t("{0}'s {1}").replace("{0}", given.get(relativeOf!) ?? "").replace("{1}", relation) : "",
      ageReason(match, when),
      title ? t("was in {place}").replace("{place}", title) : "",
    ];
    return { handle: person.handle, name: person.name, reason: reasons.filter(Boolean).join(", ") };
  });
  return { likely, date: loaded.context.date, own: loaded.context.own, ready: true, ranks: loaded.people.candidates.length > 0 };
}
