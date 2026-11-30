// A person's years at a glance, for telling same-named people apart in a
// picker: "(1820 – 1870)", "(? – 1870)", "(~1820 – <1871)". Years only --
// a picker row has no room for full dates, and a year is what someone
// remembers about a relative.
import { Modifier, Quality, type GrampsDate } from "@gramps-connect/gramps-date";

/** A date as it comes in a list row: the Date object, or its JSON text. */
function asDate(value: unknown): GrampsDate | null {
  if (typeof value === "string") {
    if (!value) return null;
    try {
      return JSON.parse(value) as GrampsDate;
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" ? (value as GrampsDate) : null;
}

/** One date as a short year: "1870", "~1870" (about, estimated or
 * calculated), "<1870" (before), ">1870" (after), "1870/1871" (between or
 * from-to, when the years differ). "" when there's no year. */
export function shortYear(value: unknown): string {
  const date = asDate(value);
  if (!date || date.modifier === Modifier.TEXTONLY) return "";
  const dateval = (date.dateval ?? []) as number[];
  const year = dateval[2];
  if (!year) return "";
  if (date.modifier === Modifier.RANGE || date.modifier === Modifier.SPAN) {
    const end = dateval[6];
    return end && end !== year ? `${year}/${end}` : String(year);
  }
  if (date.modifier === Modifier.BEFORE) return `<${year}`;
  if (date.modifier === Modifier.AFTER) return `>${year}`;
  if (date.modifier === Modifier.ABOUT || date.quality === Quality.ESTIMATED || date.quality === Quality.CALCULATED) return `~${year}`;
  return String(year);
}

/** "(birth – death)" in short years, "?" for the unknown end; "" when
 * neither has a year. */
export function lifeYears(birth: unknown, death: unknown): string {
  const born = shortYear(birth);
  const died = shortYear(death);
  if (!born && !died) return "";
  return `(${born || "?"} – ${died || "?"})`;
}
