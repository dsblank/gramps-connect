import { getDisplaySettings } from "./displaySettings";
import { getI18nSnapshot } from "../i18n/i18n";

/** The languages to name places in, best first: the active place format's
 * language (else the interface language), then every other format's, so
 * each format finds a name in its own language (see placeDisplay.ts's
 * nameAt). */
export function placeNameLanguages(): string[] {
  const { formats, active } = getDisplaySettings().place;
  const ui = getI18nSnapshot().lang.split(/[_-]/)[0].toLowerCase() || "en";
  const languages = [(formats[active] ?? formats[0])?.language.trim() || ui];
  for (const format of formats) {
    const lang = format.language.trim();
    if (lang && !languages.includes(lang)) languages.push(lang);
  }
  return languages;
}
