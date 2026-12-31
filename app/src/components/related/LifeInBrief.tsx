// "About Frederick": their life in a few sentences on their page, first in
// Viewer mode and above the first section in Researcher mode. Written from the records
// each time (store/lifeInBrief.ts); each person, place, date and family in
// it opens the record it came from. A family's page has the same about the
// couple (store/familyInBrief.ts).
import { Fragment, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Paper, Skeleton, Text } from "@mantine/core";
import { getI18nSnapshot, subscribe as subscribeI18n, t } from "../../i18n/i18n";
import { getDisplaySettings } from "../../store/displaySettings";
import { grampsSentence, grampsSentencesReady, isEnglish, loadGrampsSentences, yearsStandAlone } from "../../store/grampsSentences";
import { yesterday } from "../../store/lifeEstimate/facts";
import { coupleNames, familyInBrief, type FamilyRecords } from "../../store/familyInBrief";
import { lifeInBrief, type LifeRecords, type Part, type Sentence } from "../../store/lifeInBrief";
import { loadFamilyRecords, loadLifeRecords } from "../../store/lifeInBriefApi";
import { shortGivenName, type RawName } from "../../store/nameDisplay";
import type { ObjectDetail } from "../../store/objectDetail";
import { displayPlaceTitle, formatDisplayDate, shortPlaceTitle, useDisplayFormatVersion } from "../../store/placeIndex";
import classes from "./LifeInBrief.module.css";
import type { OnNavigate } from "./types";

interface EventProfile {
  place?: string;
  place_name?: string;
}

/** The server's own names for the places of events, for while the Places
 * cache is still loading. */
function serverPlaces(detail: ObjectDetail): Map<string, EventProfile> {
  const found = new Map<string, EventProfile>();
  const add = (refs: unknown, profiles: unknown) =>
    ((refs as { ref: string }[] | undefined) ?? []).forEach(({ ref }, i) => {
      const profile = (profiles as EventProfile[] | undefined)?.[i];
      if (profile) found.set(ref, profile);
    });
  add(detail.event_ref_list, detail.profile?.events);
  const families = (detail.extended?.families ?? []) as { handle?: string; event_ref_list?: unknown }[];
  const profiles = (detail.profile?.families ?? []) as { handle?: string; events?: unknown }[];
  for (const family of families) add(family?.event_ref_list, profiles.find((p) => p.handle === family?.handle)?.events);
  return found;
}

/** The start of a date or place after a Hebrew prefix letter, as Gramps'
 * reports write it (libnarrate.py's convert_prefix). */
export function hebrewPrefixed(word: string): string {
  if (word.length < 2) return word;
  let out = word[0] === "ו" && word[1] !== "ו" ? `ו${word}` : word;
  if (out[0] === "ה") out = out.slice(1);
  return out[0] < "א" || out[0] > "ת" ? `־${out}` : out;
}

/** "66", or "66 Jahre" where the sentence needs the word. */
function ageText(years: number, about: boolean, lang: string, words = false): string {
  if (isEnglish(lang) && !words) return about ? `about ${years}` : String(years);
  return (about ? t("about {count} years") : t("{count} years")).replace("{count}", String(years));
}

/** Whether there's wording for a sentence: a language Gramps or the app
 * hasn't translated it into goes without, rather than mixing in English. */
function wordingOf({ english, gramps, parts }: Sentence, lang: string): string | null {
  if (gramps) {
    if (parts.age && !isEnglish(lang) && t("{count} years") === "{count} years") return null;
    return grampsSentence(english, lang);
  }
  const text = t(english);
  return text === english && !isEnglish(lang) ? null : text;
}

/** "A, B and C" as the language joins them. */
function listed(items: ReactNode[], lang: string): ReactNode {
  const places = items.map((_, i) => String(i));
  let pieces: { type: string; value: string }[];
  try {
    pieces = new Intl.ListFormat(lang.replace("_", "-"), { type: "conjunction" }).formatToParts(places);
  } catch {
    pieces = places.flatMap((value, i) => [...(i ? [{ type: "literal", value: ", " }] : []), { type: "element", value }]);
  }
  return pieces.map((p, i) => <Fragment key={i}>{p.type === "element" ? items[Number(p.value)] : p.value}</Fragment>);
}

/** About how many letters the paragraph will have, from what the page already
 * knows, so its place can be held while the rest loads. */
export function expectedLength(detail: ObjectDetail): number {
  const own = (detail.extended?.events ?? []) as ({ type?: string } | null)[];
  const has = (type: string) => own.some((e) => e?.type === type);
  const families = ((detail.extended?.families ?? []) as ({ child_ref_list?: unknown[] } | null)[]).filter(Boolean);
  const parents = (detail.extended?.parent_families ?? []).some(Boolean);
  const told = (has("Birth") || has("Baptism") || has("Christening") ? 75 : 0) + (parents ? 100 : 0) + (has("Death") ? 75 : 0) + (has("Burial") ? 60 : 0);
  const homes = own.some((e) => e?.type === "Residence" || e?.type === "Census") ? 80 : 0;
  return told + homes + (has("Occupation") ? 60 : 0) + families.reduce((sum, f) => sum + 60 + (f?.child_ref_list?.length ? 28 : 0), 0);
}

function expectedFamilyLength(detail: ObjectDetail): number {
  if (!detail.father_handle || !detail.mother_handle) return 0;
  const children = (detail.child_ref_list as unknown[] | undefined)?.length ?? 0;
  const events = (detail.event_ref_list as unknown[] | undefined)?.length ?? 0;
  return 60 + (events ? 120 : 0) + (children ? 28 + 16 * Math.min(children, 12) : 0);
}

/** What differs between a person's paragraph and a family's. */
interface About<R> {
  load: (detail: ObjectDetail, signal: AbortSignal) => Promise<R>;
  tell: (records: R, today: number, maxAge: number, bareYears: boolean) => Sentence[];
  /** Null while it isn't known yet. */
  title: (detail: ObjectDetail, records: R | null) => string | null;
  length: (detail: ObjectDetail) => number;
}

const PERSON: About<LifeRecords> = {
  load: loadLifeRecords,
  tell: lifeInBrief,
  title: (detail) => {
    const name = shortGivenName((detail.primary_name as RawName | undefined) ?? {});
    return name ? t("About {name}").replace("{name}", name) : t("About this person");
  },
  length: expectedLength,
};

const FAMILY: About<FamilyRecords> = {
  load: loadFamilyRecords,
  tell: familyInBrief,
  title: (_, records) => {
    const names = records && coupleNames(records);
    return names && t("About {father} and {mother}").replace(/\{(father|mother)\}/g, (_match, who: "father" | "mother") => names[who]);
  },
  length: expectedFamilyLength,
};

interface Props {
  detail: ObjectDetail;
  onNavigate: OnNavigate;
}

export const LifeInBrief = (props: Props) => <InBrief about={PERSON} {...props} />;
export const FamilyInBrief = (props: Props) => <InBrief about={FAMILY} {...props} />;

function InBrief<R>({ about, detail, onNavigate }: Props & { about: About<R> }) {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  useDisplayFormatVersion();
  const { maxAge } = getDisplaySettings().living;
  const [records, setRecords] = useState<R | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    about.load(detail, controller.signal)
      .then((loaded) => { if (!controller.signal.aborted) setRecords(loaded); })
      // Refused by the server: the page has the same facts below.
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [about, detail]);

  const sentences = useMemo(() => (records ? about.tell(records, yesterday() + 1, maxAge, yearsStandAlone(lang)) : []), [about, records, maxAge, lang]);
  const needed = useMemo(() => sentences.filter((s) => s.gramps).map((s) => s.english), [sentences]);
  // The words last asked for, whether or not they came.
  const [asked, setAsked] = useState<unknown>(null);
  useEffect(() => {
    if (grampsSentencesReady(needed, lang)) return;
    let cancelled = false;
    loadGrampsSentences(needed)
      .catch(() => {})
      .finally(() => { if (!cancelled) setAsked(needed); });
    return () => {
      cancelled = true;
    };
  }, [needed, lang]);
  const places = useMemo(() => serverPlaces(detail), [detail]);

  const title = about.title(detail, records);
  const heading = title === null
    ? <Skeleton w="40%" mb={6}><Text aria-hidden="true">…</Text></Skeleton>
    : <Text fw={600} mb={6}>{title}</Text>;

  // Until its words are here, only its place: not a sentence in two languages.
  if ((!records && !failed) || !(grampsSentencesReady(needed, lang) || asked === needed)) {
    const length = about.length(detail);
    if (!length) return null;
    return (
      <Paper withBorder p="sm" radius="md" aria-busy="true">
        {heading}
        <Skeleton><Text aria-hidden="true">{"words ".repeat(Math.round(length / 6))}</Text></Skeleton>
      </Paper>
    );
  }
  const shown = sentences.flatMap((s) => {
    const wording = wordingOf(s, lang);
    return wording ? [{ s, wording }] : [];
  });
  if (shown.length === 0) return null;

  const link = (type: string, handle: string, text: ReactNode, title?: string) => (
    <button type="button" className={classes.link} title={title} onClick={() => onNavigate(type, handle)}>{text}</button>
  );
  const prefixed = (text: string) => (lang === "he" ? hebrewPrefixed(text) : text);
  const show = (part: Part): ReactNode => {
    switch (part.kind) {
      case "text": return part.text;
      case "person": return link("person", part.handle, part.name);
      case "date": return link("event", part.event, prefixed(formatDisplayDate(part.date)));
      case "age": return ageText(part.years, part.about, lang, part.words);
      case "list": return listed([
        ...part.items.map(({ what, when }) => (
          <>
            {show(what)}
            {when.length > 0 && <> ({when.map(({ event, date }, i) => <Fragment key={event}>{i > 0 && ", "}{link("event", event, formatDisplayDate(date))}</Fragment>)})</>}
          </>
        )),
        ...(part.more ? [t("{count} more").replace("{count}", String(part.more))] : []),
      ], lang);
      case "place": {
        const server = places.get(part.event);
        const full = displayPlaceTitle(part.handle, part.date) ?? server?.place;
        return link("place", part.handle, prefixed(shortPlaceTitle(part.handle, part.date) || server?.place_name || full || t("(unknown)")), full);
      }
    }
  };
  // Both kinds of placeholder: Gramps' %(name)s and the app's {name}. One
  // with nothing to put in it (Gramps' endnotes) goes.
  const fill = ({ s, wording }: (typeof shown)[number]) =>
    wording.split(/(%\([a-z_]+\)s|\{[a-zA-Z]+\})/).map((piece, i) => {
      const name = i % 2 ? piece.replace(/^%\(|\)s$|[{}]/g, "") : null;
      return <Fragment key={i}>{name === null ? piece : s.parts[name] ? show(s.parts[name]) : ""}</Fragment>;
    });

  return (
    <Paper withBorder p="sm" radius="md">
      {heading}
      <Text>
        {shown.map((item, i) => (
          <Fragment key={i}>
            {i > 0 && " "}
            {item.s.family ? link("family", item.s.family, fill(item)) : fill(item)}
          </Fragment>
        ))}
      </Text>
    </Paper>
  );
}
