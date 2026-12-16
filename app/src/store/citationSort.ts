// The one order citations are listed in, by the Citations section of a
// record's details (CitationsSection.tsx) and by a Gramplet's
// bibliography() (CitationBibliography.tsx): by repository, then source,
// then the citation's date, then its page. A repository's call number may
// show in the written-out citation but plays no part in the order.

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export interface CitationSortKey {
  /** The source's first repository's name; null when it has none. */
  repository: string | null;
  /** That repository's handle: keeps two repositories with the same name
   * apart, so their sources don't interleave. */
  repositoryHandle?: string | null;
  /** The source's handle; null for a citation with no source. */
  sourceHandle: string | null;
  sourceTitle: string;
  /** The citation date's sortval; 0 (or missing) for no date. */
  sortval?: number;
  page?: string;
}

/** Sources: those with a repository first, by repository name, then by
 * title; a citation without a source last. Two sources with the same
 * repository and title stay apart (by handle), so their citations don't
 * mix. */
export function compareSources(a: CitationSortKey, b: CitationSortKey): number {
  if (!a.sourceHandle !== !b.sourceHandle) return a.sourceHandle ? -1 : 1;
  const ar = a.repository || null;
  const br = b.repository || null;
  if (!ar !== !br) return ar ? -1 : 1;
  return (
    collator.compare(ar ?? "", br ?? "") ||
    (a.repositoryHandle ?? "").localeCompare(b.repositoryHandle ?? "") ||
    collator.compare(a.sourceTitle, b.sourceTitle) ||
    (a.sourceHandle ?? "").localeCompare(b.sourceHandle ?? "")
  );
}

/** Citations of one source: dated ones first, earliest first, then by page
 * ("p. 2" before "p. 10"). */
export function compareCitations(a: CitationSortKey, b: CitationSortKey): number {
  const ad = a.sortval || 0;
  const bd = b.sortval || 0;
  if (!ad !== !bd) return ad ? -1 : 1;
  return ad - bd || collator.compare(a.page ?? "", b.page ?? "");
}

/** Repository, source, date, page. */
export function compareCitationKeys(a: CitationSortKey, b: CitationSortKey): number {
  return compareSources(a, b) || compareCitations(a, b);
}
