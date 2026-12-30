// Viewer mode: "About Frederick", their life in a few sentences at the top
// of their page, above how they're related to the reader. Written from the
// records each time (store/lifeInBrief.ts); each person, place, date and
// family in it opens the record it came from.
import { Fragment, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Paper, Text } from "@mantine/core";
import { getI18nSnapshot, subscribe as subscribeI18n, t } from "../../i18n/i18n";
import { getDisplaySettings } from "../../store/displaySettings";
import { yesterday } from "../../store/lifeEstimate/facts";
import { lifeInBrief, type LifeRecords, type Part, type Sentence } from "../../store/lifeInBrief";
import { grampsSentence, isEnglish, loadGrampsSentences, loadLifeRecords } from "../../store/lifeInBriefApi";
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
function ageText(years: number, about: boolean, lang: string): string {
  if (isEnglish(lang)) return about ? `about ${years}` : String(years);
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

export function LifeInBrief({ detail, onNavigate }: { detail: ObjectDetail; onNavigate: OnNavigate }) {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  useDisplayFormatVersion();
  const { maxAge } = getDisplaySettings().living;
  const [records, setRecords] = useState<LifeRecords | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    loadLifeRecords(detail, controller.signal)
      .then((loaded) => { if (!controller.signal.aborted) setRecords(loaded); })
      .catch(() => {
        // Aborted, or the server refused: the page has the same facts below.
      });
    return () => controller.abort();
  }, [detail]);

  const sentences = useMemo(() => (records ? lifeInBrief(records, yesterday() + 1, maxAge) : []), [records, maxAge]);
  const [wordsFor, setWordsFor] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    loadGrampsSentences(sentences.filter((s) => s.gramps).map((s) => s.english))
      .catch(() => {})
      .finally(() => { if (!cancelled) setWordsFor([sentences, lang]); });
    return () => {
      cancelled = true;
    };
  }, [sentences, lang]);
  const places = useMemo(() => serverPlaces(detail), [detail]);

  // Until its words are here, nothing: not a sentence in two languages.
  const ready = Array.isArray(wordsFor) && wordsFor[0] === sentences && wordsFor[1] === lang;
  const shown = ready ? sentences.flatMap((s) => {
    const wording = wordingOf(s, lang);
    return wording ? [{ s, wording }] : [];
  }) : [];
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
      case "age": return ageText(part.years, part.about, lang);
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

  const name = shortGivenName((detail.primary_name as RawName | undefined) ?? {});
  return (
    <Paper withBorder p="sm" radius="md">
      <Text fw={600} mb={6}>{name ? t("About {name}").replace("{name}", name) : t("About this person")}</Text>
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
