// Whole sentences from Gramps' own reports (libnarrate.py), such as "He was
// born on %(birth_date)s in %(birth_place)s.", in the interface language.
// Looked up by their exact English.
import { getI18nSnapshot } from "../i18n/i18n";
import { fetchTranslations } from "./translationsApi";

/** Gramps' translations of its sentences, by language and English text; null
 * for one it doesn't have. Kept here rather than among the app's strings:
 * t() would take the "_" out of "%(birth_date)s". */
const translated = new Map<string, Map<string, string | null>>();

export const isEnglish = (lang: string): boolean => lang === "en" || lang.startsWith("en_");

/** Gramps' German puts "im" before a year alone ("im 1811"), which only
 * suits a month. The wording for "about 1811" has no word there, and reads
 * right: "wurde 1811 in Berlin geboren". */
export const yearsStandAlone = (lang: string): boolean => lang.startsWith("de");

export function grampsSentence(english: string, lang: string): string | null {
  return isEnglish(lang) ? english : translated.get(lang)?.get(english) ?? null;
}

/** Whether all of these have been looked up (found or not). */
export function grampsSentencesReady(sentences: string[], lang: string): boolean {
  return isEnglish(lang) || sentences.every((s) => translated.get(lang)?.has(s));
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
