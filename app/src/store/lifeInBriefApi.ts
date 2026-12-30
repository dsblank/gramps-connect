// What lifeInBrief.ts needs beyond the person's own page: their parents and
// partners, and the events those and their families point at. Two small
// requests, asking only for the fields used.
import { getI18nSnapshot } from "../i18n/i18n";
import { getToken } from "../auth/auth";
import type { BriefEvent, BriefFamily, BriefPerson, LifeRecords } from "./lifeInBrief";
import type { ObjectDetail } from "./objectDetail";
import { fetchObjectsByHandle } from "./objectsByHandle";
import { fetchTranslations } from "./translationsApi";

const PERSON_KEYS = ["handle", "gender", "primary_name", "event_ref_list", "birth_ref_index", "death_ref_index", "attribute_list"];
const EVENT_KEYS = ["handle", "type", "date", "place"];

const present = <T extends { handle?: string }>(list: unknown): T[] => ((list as (T | null)[] | undefined) ?? []).filter((x): x is T => !!x?.handle);

export async function loadLifeRecords(detail: ObjectDetail, signal?: AbortSignal): Promise<LifeRecords> {
  const person = detail as unknown as BriefPerson;
  const parentFamilies = present<BriefFamily>(detail.extended?.parent_families);
  const families = present<BriefFamily>(detail.extended?.families);
  const events = new Map(present<BriefEvent>(detail.extended?.events).map((e) => [e.handle, e]));
  const token = await getToken();

  const wanted = new Set([...parentFamilies, ...families].flatMap((f) => [f.father_handle, f.mother_handle]));
  wanted.delete(person.handle);
  const people = (await fetchObjectsByHandle(token, "person", [...wanted].filter((h): h is string => !!h), { keys: PERSON_KEYS, signal })) as unknown as Map<string, BriefPerson>;

  const eventHandles = new Set(families.flatMap((f) => (f.event_ref_list ?? []).map((r) => r.ref)));
  // The parents' own events too: when they were born, and whether they died.
  for (const family of parentFamilies) {
    for (const handle of [family.father_handle, family.mother_handle]) {
      for (const { ref } of (handle && people.get(handle)?.event_ref_list) || []) eventHandles.add(ref);
    }
  }
  const found = await fetchObjectsByHandle(token, "event", [...eventHandles].filter((h) => !events.has(h)), { keys: EVENT_KEYS, signal });
  for (const [handle, event] of found) events.set(handle, event as BriefEvent);
  return { person, parentFamilies, families, people, events };
}

/** Gramps' translations of its sentences, by language and English text; null
 * for one it doesn't have. Kept here rather than among the app's strings:
 * t() would take the "_" out of "%(birth_date)s". */
const translated = new Map<string, Map<string, string | null>>();

export const isEnglish = (lang: string): boolean => lang === "en" || lang.startsWith("en_");

export function grampsSentence(english: string, lang: string): string | null {
  return isEnglish(lang) ? english : translated.get(lang)?.get(english) ?? null;
}

/** Asks for any of these sentences not looked up yet. */
export async function loadGrampsSentences(sentences: string[]): Promise<void> {
  const { lang } = getI18nSnapshot();
  if (isEnglish(lang)) return;
  const known = translated.get(lang) ?? new Map<string, string | null>();
  translated.set(lang, known);
  const missing = sentences.filter((s) => !known.has(s));
  if (!missing.length) return;
  const answer = await fetchTranslations(missing, lang);
  // Nothing at all may be a failed request: asked again the next time.
  if (!Object.keys(answer).length) return;
  for (const s of missing) known.set(s, answer[s] ?? null);
}
