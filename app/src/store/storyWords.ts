// The words a generated story starts with, in the interface language: English
// from storyText.ts, other languages from Gramps' own sentences (births,
// baptisms, deaths and burials) and the app's translations.
//
// Any other event is named rather than told ("Auswanderung von Anna Meyer,
// 1880, Hamburg."), with commas, since how a date or place joins a sentence
// differs by language and by event.
//
// A story is all in one language. In one the app has no translation for, it's
// in English, as Gramps' few sentences among English ones would read badly.
import { getI18nSnapshot, lowerFirst, t } from "../i18n/i18n";
import { N_ } from "../i18n/marker";
import { grampsSentence, isEnglish, loadGrampsSentences, yearsStandAlone } from "./grampsSentences";
import { capitalizeFirst, describeMoment as inEnglish, ensureSentence, isSubjectRole, storyDescription, storyPlaceName, type Moment } from "./storyText";

const TITLE = N_("The Story of {name}");

/** The language a story made now is written in, as the app names it. */
export function storyLanguage(): string {
  const { lang } = getI18nSnapshot();
  return isEnglish(lang) || t(TITLE) === TITLE ? "en" : lang;
}

/** Gramps' verb and names for the date and place, by event type. */
const TOLD: Record<string, { verb: string; day: string; other: string; place: string; end: string }> = {
  Birth: { verb: "was born", day: "birth_date", other: "modified_date", place: "birth_place", end: "." },
  Baptism: { verb: "was baptized", day: "baptism_date", other: "modified_date", place: "baptism_place", end: "%(endnotes)s." },
  Christening: { verb: "was christened", day: "christening_date", other: "modified_date", place: "christening_place", end: "%(endnotes)s." },
  Death: { verb: "died", day: "death_date", other: "death_date", place: "death_place", end: "." },
  Burial: { verb: "was buried", day: "burial_date", other: "modified_date", place: "burial_place", end: "%(endnotes)s." },
};
const NAME_KEYS = ["female_name", "male_name", "unknown_gender_name"];

/** Gramps' English for an event of one person. */
function grampsEnglish(type: string, gender: number | undefined, when: "" | "on" | "in" | "other", where: boolean): string {
  const { verb, day, other, place, end } = TOLD[type];
  const date = { "": "", on: ` on %(${day})s`, in: " in %(month_year)s", other: ` %(${other})s` }[when];
  return `%(${NAME_KEYS[gender ?? 2] ?? NAME_KEYS[2]})s ${verb}${date}${where ? ` in %(${place})s` : ""}${end}`;
}

/** Every sentence of Gramps' a story can use. */
export function storySentences(): string[] {
  return Object.keys(TOLD).flatMap((type) => [0, 1, 2].flatMap((gender) =>
    (["", "on", "in", "other"] as const).flatMap((when) => [true, false].flatMap((where) => (when || where ? [grampsEnglish(type, gender, when, where)] : [])))));
}

/** Before a story is made: fetches the sentences it may need. Without them
 * (the request failed) every event is named instead. */
export async function loadStoryWords(): Promise<void> {
  if (storyLanguage() !== "en") await loadGrampsSentences(storySentences()).catch(() => {});
}

const MARRIED = {
  on: [N_("{names} were married on {date} in {place}."), N_("{names} were married on {date}.")],
  in: [N_("{names} were married in {date} in {place}."), N_("{names} were married in {date}.")],
  other: [N_("{names} were married {date} in {place}."), N_("{names} were married {date}.")],
  "": [N_("{names} were married in {place}."), N_("{names} were married.")],
};

/** How a relative is related, by themselves. "father", "mother" and "child"
 * are Gramps' own words. */
export const KIN = [N_("parents"), N_("parent"), N_("brother"), N_("sister"), N_("sibling"), N_("husband"), N_("wife"), N_("spouse"), N_("son"), N_("daughter")];

const fill = (text: string, parts: Record<string, string>) =>
  text.replace(/%\(([a-z_]+)\)s|\{([a-zA-Z]+)\}/g, (_, a?: string, b?: string) => parts[(a ?? b)!] ?? "");

/** "A, B und C". */
function joined(names: string[], lang: string): string {
  try {
    return new Intl.ListFormat(lang.replace("_", "-"), { type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/** A moment's heading and sentence. */
export function describeMoment(moment: Moment): { title: string; text: string } {
  const lang = storyLanguage();
  if (lang === "en") return inEnglish(moment);
  const { type, kin, gender, dateText, datePreposition } = moment;
  const subjects = moment.subjects.filter(Boolean);
  const place = storyPlaceName(moment.placeTitle);
  const event = t(type || "Event");
  const own = isSubjectRole(moment.role);
  const names = joined(subjects, lang);
  const who = names && kin ? `${names} (${lowerFirst(t(kin))})` : names;
  const named = (whose: string) => (whose ? fill(t("{event} of {names}"), { event, names: whose }) : event);
  const title = own ? named(names) : `${event} (${t(moment.role!)})`;

  const bareYear = yearsStandAlone(lang) && datePreposition === "in" && /^\d+$/.test(dateText);
  const when = !dateText ? "" : bareYear ? "other" : datePreposition || "other";
  let sentence: string | null = null;
  if (own && subjects.length === 1 && TOLD[type] && (when || place)) {
    const told = grampsSentence(grampsEnglish(type, gender, when, !!place), lang);
    const { day, other, place: placeKey } = TOLD[type];
    sentence = told && fill(told, {
      ...Object.fromEntries(NAME_KEYS.map((key) => [key, who])),
      [day]: dateText, [other]: dateText, month_year: dateText, [placeKey]: place,
    });
  } else if (own && subjects.length === 2 && (type === "Marriage" || type === "Alternate Marriage")) {
    sentence = fill(t(MARRIED[when][place ? 0 : 1]), { names: who, date: dateText, place });
  }
  // Someone at another person's event isn't who it's "of".
  const subject = own ? named(who) : names ? `${event}: ${names} (${t(moment.role!)})` : title;
  sentence ??= ensureSentence([subject, dateText, place].filter(Boolean).join(", "));

  const extra = storyDescription(moment.description);
  const adds = extra && extra.toLowerCase() !== type.toLowerCase() && extra.toLowerCase() !== event.toLowerCase() && !sentence.includes(extra);
  return { title, text: adds ? `${sentence} ${ensureSentence(capitalizeFirst(extra))}` : sentence };
}

export function storyTitle(name: string): string {
  return fill(storyLanguage() === "en" ? TITLE : t(TITLE), { name });
}

/** "1895–1952", "born 1895", "died 1952" or "". */
export function lifeSpanText(born: number | null, died: number | null): string {
  if (born !== null && died !== null) return `${born}–${died}`;
  const say = (text: string) => (storyLanguage() === "en" ? text : t(text));
  if (born !== null) return fill(say(N_("born {year}")), { year: String(born) });
  if (died !== null) return fill(say(N_("died {year}")), { year: String(died) });
  return "";
}

/** The opening card: "13 moments from the life of Anna and Hans and their 2
 * children." `span` is their years, for one person. */
export function storyOpening(count: number, name: string, { span = "", children = 0 }: { span?: string; children?: number } = {}): string {
  const whose = span ? `${name} (${span})` : name;
  if (storyLanguage() === "en") {
    const family = children > 0 ? ` and their ${children === 1 ? "child" : `${children} children`}` : "";
    return `${count} moment${count === 1 ? "" : "s"} from the life of ${whose}${family}.`;
  }
  const text = count === 1 ? N_("One moment from the life of {name}.")
    : children === 0 ? N_("{count} moments from the life of {name}.")
    : children === 1 ? N_("{count} moments from the life of {name} and their child.")
    : N_("{count} moments from the life of {name} and their {children} children.");
  return fill(t(text), { count: String(count), name: whose, children: String(children) });
}

/** What a family with neither parent recorded is called. */
export const unnamedFamily = (): string => (storyLanguage() === "en" ? "this family" : t(N_("this family")));
