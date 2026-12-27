// Reads an age typed the way dates are: "35", "about 35", "before 40",
// "between 30 and 45", in the words of the language the app is shown in.
// It goes through the app's own date reader, which takes a bare number as a
// year; here that number is years of age.
import { getStopDate, isCompound, Modifier, type GrampsDate } from "@gramps-connect/gramps-date";
import { parseDisplayDate } from "../placeIndex";
import type { AgeRange } from "./match";

const OLDEST = 110;

/** The ages a typed "date" means, or null when it isn't an age (words only,
 * a month or a day, a year such as 1921). */
export function ageRange(date: GrampsDate): AgeRange | null {
  const [day, month, age] = date.dateval;
  if (date.modifier === Modifier.TEXTONLY || day || month || age < 1 || age > OLDEST) return null;
  if (isCompound(date)) {
    const [stopDay, stopMonth, stop] = getStopDate(date);
    return stopDay || stopMonth || stop < age || stop > OLDEST ? null : { min: age, max: stop };
  }
  if (date.modifier === Modifier.BEFORE || date.modifier === Modifier.TO) return { min: 0, max: age };
  if (date.modifier === Modifier.AFTER || date.modifier === Modifier.FROM) return { min: age, max: OLDEST };
  // A few years for a grown-up, one for a small child.
  const loose = date.modifier === Modifier.ABOUT || date.quality ? Math.max(1, Math.round(age * 0.15)) : 0;
  return { min: Math.max(0, age - loose), max: age + loose };
}

export function parseAge(text: string): AgeRange | null {
  return text.trim() ? ageRange(parseDisplayDate(text.trim())) : null;
}
