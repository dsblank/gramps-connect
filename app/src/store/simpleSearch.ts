import { goqlLikeTerm, goqlTextValue } from "./goqlText";

/** More conditions a list's plain search ORs in for the text typed (its
 * Gramps type, Media's kind of file), beyond its fields. */
export type SearchExtra = (text: string) => string[];

/** Builds a FilterBar "plain text" search-mode where_expr: an OR of
 * `like(field, 'query%')` across the given field paths (a path can cross a
 * relationship, e.g. "father.surname" -- see gramps-object-query-language's
 * dotted-path support, already relied on by searchHelp.ts's own examples).
 * Returns null under the same "too short" rule as personSearch.ts's
 * buildPersonSearchExpr, so an empty or 1-character box clears the filter
 * rather than running a query that would match everything.
 *
 * Leading+trailing wildcard (reverted from the prefix-only rule discussion
 * #4/F8 introduced): benchmarked against the 100k-row bench fixtures
 * (gramps-web-api session 2026-08-31) and a leading wildcard turned out not
 * to be the actual cost driver. Measured prefix vs. infix cost on the same
 * field was within noise (e.g. person.surname: 47ms vs. 47ms on SQLite,
 * 64ms vs. 66ms on Postgres, for 101,518 rows) -- NOT because `count: true`
 * defeats the index (that was the first theory here and it's wrong: forcing
 * SQLite's `case_sensitive_like` pragma on, so the index becomes usable,
 * keeps the windowed count fast too, ~1ms), but because the secondary index
 * isn't actually being used for either pattern in the first place, for two
 * different reasons per backend, both confirmed with EXPLAIN:
 *   - SQLite: `LIKE` is case-insensitive by default, but the index sorts by
 *     the default binary (case-sensitive) collation, so the planner can't
 *     turn `col LIKE 'Sm%'` into an index range seek without risking missed
 *     rows -- it falls back to `SCAN person`, a full table scan, for both
 *     patterns. (Flipping `case_sensitive_like` on does switch the plan to
 *     `SEARCH ... USING INDEX person_surname (surname>? AND surname<?)` and
 *     cuts cost ~40x -- confirming the index itself is fine, just unusable
 *     under case-insensitive semantics.)
 *   - PostgreSQL: the index is composite, `(treeid, surname)`, not `surname`
 *     alone, and this bench fixture's data is dominated by one tree (94% of
 *     rows) -- the planner correctly prefers `Seq Scan` over an index scan
 *     that would still touch nearly the whole table either way.
 * So a "flat, secondary-indexed column" being fast here (person.surname,
 * place.title, source.title, ...) versus a JSON-embedded or
 * relationship-crossing one being slow (family.father.surname: 116-275ms on
 * 46,315 rows; Note/Message/Story's text.string has no flat-column
 * alternative at all -- Gramps' note table carries no plain text column,
 * only json_data) has nothing to do with index seeks either -- it's that
 * comparing a plain TEXT column during a full scan is cheap, while
 * extracting a nested value from JSON (or crossing a relationship) per row
 * isn't. "Indexed" was a red herring; "flat column" was the real variable.
 * (A genuinely index-seek-backed prefix search is possible -- case-sensitive
 * matching or a NOCASE index would get there -- just not what's happening
 * today, and it'd trade back the "ith" no longer finding "Smith" recall
 * loss this revert undid.) The field lists below already do the
 * load-bearing work; the prefix-only rule bought nothing measurable.
 *
 * Person is the one view that doesn't use this: a name search wants its
 * given/surname split into two fields rather than OR-ed as one match, so
 * it keeps its own builder in personSearch.ts. */
export function buildSimpleSearchExpr(fields: string[], extra?: SearchExtra): (query: string) => string | null {
  return (query: string) => {
    const trimmed = query.replace(/\\/g, "").trim();
    if (trimmed.length < 2) return null;
    const term = goqlLikeTerm(trimmed);
    return [...fields.map((field) => `like(${field}, '%${term}%')`), ...(extra?.(trimmed) ?? [])].join(" or ");
  };
}

function words(text: string): string[] {
  return text.toLocaleLowerCase().split(/[\s/-]+/).filter(Boolean);
}

/** Whether the words of `text` appear whole, in order, in `name`:
 * "census" in Census, "marriage" and "marriage banns" in Marriage Banns,
 * "service" in Military Service -- but not "mar", so a search for Margaret
 * doesn't also bring every Married family. Case doesn't matter. */
export function matchesWholeWords(name: string, text: string): boolean {
  const have = words(name);
  const want = words(text);
  if (want.length === 0) return false;
  for (let i = 0; i + want.length <= have.length; i++) {
    if (want.every((word, j) => have[i + j] === word)) return true;
  }
  return false;
}

/** A plain search's matches on a Gramps type field (`type`, `place_type`):
 * the standard types whose name the text names in whole words, in
 * English or as the app shows it (`label`, the translation), and a custom
 * type typed out whole. `names` is the type's grampsTypeTables entry;
 * "Custom" itself is left out (it stands for every custom type). */
export function grampsTypeSearch(
  field: string,
  names: Readonly<Record<string, number>>,
  label: (name: string) => string,
): SearchExtra {
  return (text) => {
    const matched = Object.keys(names).filter(
      (name) => name !== "Custom" && (matchesWholeWords(name, text) || matchesWholeWords(label(name), text)),
    );
    return [
      ...(matched.length > 0 ? [`${field} in [${matched.map((name) => `'${goqlTextValue(name)}'`).join(", ")}]`] : []),
      // A custom type keeps its own name as text. like() with no wildcard
      // matches it whole in any case; `${field} == '...'` would need its
      // exact case.
      `like(${field}.string, '${goqlLikeTerm(text)}')`,
    ];
  };
}

/** The "starts with" version of a search where_expr: every
 * `like(<field>, '%term%')` contains-match rewritten to `like(<field>,
 * 'term%')`. Pickers (RecordPicker.tsx) use it to list prefix matches ahead
 * of mere substring matches, so a short exact name (e.g. "USA") isn't
 * pushed past the result cap by alphabetically earlier places that only
 * contain it. Works on any builder's output (buildSimpleSearchExpr,
 * buildPersonSearchExpr, a picker's own wrapper adding extra clauses)
 * since they all emit that same like() literal shape, their terms escaped
 * by goqlLikeTerm() (so a `\'` inside one is part of the term). Null when
 * there's no contains-match to rewrite. */
export function prefixSearchExpr(expr: string | null): string | null {
  if (!expr) return null;
  let found = false;
  const out = expr.replace(/'%((?:[^'%\\]|\\.)+)%'/g, (_m, term: string) => {
    found = true;
    return `'${term}%'`;
  });
  return found ? out : null;
}
