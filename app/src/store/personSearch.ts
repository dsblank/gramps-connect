import { goqlLikeTerm } from "./goqlText";
import { groupSearchClauses, loadGroupAsIndex } from "./nameGroups";

/** Fields checked for each word of a person search query: the flat person
 * columns, plus the primary name's nickname, which has no column of its
 * own (read from json_data per row; slower, but people expect "Bud" to
 * find a person known as Bud). The call name needs no entry: it is one of
 * the given names, already in given_name. */
const SEARCH_FIELDS = ["given_name", "surname", "gramps_id", "primary_name.nick"];

/** Builds PERSON_VIEW's where_expr from free text: commas are dropped, the
 * rest is split into words, and each word must appear in at least one of
 * SEARCH_FIELDS (its per-word clauses are OR'd); the per-word clauses are
 * then AND'd together, so "john smith" requires both words to be found,
 * each in any field, rather than assuming which word is the given name vs.
 * surname. Backslashes are dropped and quotes escaped (goqlLikeTerm()), so
 * "O'Neil" finds O'Neil.
 *
 * Leading+trailing wildcard per word -- see simpleSearch.ts's own doc
 * comment for the full story of why the prefix-only rule (discussion #4,
 * F8) was reverted: given_name/surname/gramps_id are flat, secondary-
 * indexed columns on person, but neither backend actually uses that index
 * for a `like()` here (SQLite's case-insensitive-by-default LIKE can't seek
 * a binary-collated index; Postgres's index is composite and this data's
 * skew makes a sequential scan cheaper anyway) -- so prefix vs. infix cost
 * was within noise either way, and prefix-only was pure recall loss ("ith"
 * no longer finding "Smith") for no measured speed benefit.
 *
 * Each word also matches a person whose surname *group* contains it --
 * a Smyth grouped as Smith, tree-wide or by that name's own Group as --
 * via nameGroups.ts's groupSearchClauses() (indexed `in [...]` lists, not
 * a path search). */
export function buildPersonSearchExpr(query: string): string | null {
  const trimmed = query.replace(/,/g, " ").trim();
  if (trimmed.length < 2) return null;
  // The names with their own Group as take a full scan to look up, so
  // only once someone actually searches; a search already showing re-runs
  // when they land (useNameGroupsVersion).
  loadGroupAsIndex().catch(() => {});

  const words = trimmed
    .split(/\s+/)
    .map((w) => w.replace(/\\/g, ""))
    .filter(Boolean);
  if (words.length === 0) return null;

  return words
    .map((word) => {
      const term = goqlLikeTerm(word);
      return `(${[...SEARCH_FIELDS.map((field) => `like(${field}, '%${term}%')`), ...groupSearchClauses(word)].join(" or ")})`;
    })
    .join(" and ");
}
