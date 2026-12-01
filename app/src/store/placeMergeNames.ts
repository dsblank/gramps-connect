// Whether merging two places should keep the removed place's name as an
// alternate name (MergeDialog.tsx). Gramps' Place.merge always does
// (Place._merge_alt_names): the place that goes away has its main name
// added to the kept place's alternate names unless that exact name (same
// spelling, date and language) is already its main or an alternate name.
// That's right for a real other name ("Lexington" kept with "Fayette
// Courthouse"), wrong for a typo or a stray imported spelling, which then
// stays for good and feeds titles and search. The merge itself runs on
// the server, so the app takes the name back out straight after when the
// person says not to keep it -- a second change, recorded separately in
// History.
//
// Pure, so it can be tested without a server.

type Json = Record<string, unknown>;

/** A JSON value with its object keys sorted, so two names compare equal
 * however the server ordered their fields. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Json).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Json)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Gramps' PlaceName equality: the same value, date and language. */
function sameName(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function nameValue(name: unknown): string {
  const value = name && typeof name === "object" ? (name as Json).value : undefined;
  return typeof value === "string" ? value : "";
}

/** The removed place's main name, when the merge will add it to the kept
 * place's alternate names (null when it won't: no name, or one the kept
 * place already has). */
export function nameMergeWouldAdd(kept: Json, removed: Json): Json | null {
  const name = removed.name;
  if (!nameValue(name).trim()) return null;
  if (sameName(name, kept.name)) return null;
  const alts = Array.isArray(kept.alt_names) ? kept.alt_names : [];
  if (alts.some((alt) => sameName(alt, name))) return null;
  return name as Json;
}

/** Letters and digits only, lower-cased: "Indiana", "indiana" and
 * ", , Indiana" all read the same. */
function looseKey(text: string): string {
  return text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Whether two names are the same apart from capitals, spaces and
 * punctuation -- then the other one isn't worth keeping, so "keep it" starts
 * unticked. */
export function namesLookAlike(a: unknown, b: unknown): boolean {
  return looseKey(nameValue(a)) === looseKey(nameValue(b));
}

/** `altNames` without the entry the merge added for `name` (the last one
 * equal to it: the merge appends), or null when there's none to take out. */
export function withoutMergedName(altNames: unknown, name: Json): unknown[] | null {
  if (!Array.isArray(altNames)) return null;
  for (let i = altNames.length - 1; i >= 0; i--) {
    if (sameName(altNames[i], name)) return [...altNames.slice(0, i), ...altNames.slice(i + 1)];
  }
  return null;
}
