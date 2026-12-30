// The "Surname guessing" setting (Preferences > Names), Gramps'
// behavior.surname-guessing. Apart from surnameGuess.ts, which uses it, so
// displaySettings.ts can import it without a cycle.
import { N_ } from "../i18n/i18n";

export type SurnameGuessing = "father" | "combined" | "none";

export const SURNAME_GUESSING: { value: SurnameGuessing; label: string }[] = [
  { value: "father", label: N_("Father's surname") },
  { value: "combined", label: N_("Combination of mother's and father's surname") },
  { value: "none", label: N_("None") },
];

/** Gramps' own default. */
export const DEFAULT_SURNAME_GUESSING: SurnameGuessing = "father";

export const isSurnameGuessing = (v: unknown): v is SurnameGuessing => SURNAME_GUESSING.some((o) => o.value === v);

/** Gramps' numbers for them. Its fourth, "Icelandic style", was never
 * written: it leaves the surname empty, as None does. */
export const GRAMPS_SURNAME_GUESSING: readonly SurnameGuessing[] = ["father", "none", "combined", "none"];
