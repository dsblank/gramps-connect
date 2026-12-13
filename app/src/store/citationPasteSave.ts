// Step 2 of "paste a citation" (CITATION_PASTE_PLAN.md): the marked parts
// as draft records for the New Citation editor, which is where they are
// reviewed and saved. Source parts go to a source -- an existing one with
// the same title when the tree has it, which is then left unchanged --
// citation parts to the new citation, and the pasted text is kept on the
// citation as where its parts came from. A marked repository is likewise
// one already in the tree with the same name, when there is one.
import { getToken } from "../auth/auth";
import { fetchPage } from "./api";
import { CITATION_TEXT_ATTRIBUTE } from "./citationFormat";
import type { PartKey } from "./citationPaste";
import { confidenceLevel, partTarget } from "./citationPaste";
import { goqlLikeTerm } from "./goqlText";
import { createHandle } from "./objectsApi";
import { parseDisplayDate } from "./placeIndex";
import { REPOSITORY_VIEW, SOURCE_VIEW } from "./views";

/** A source already in the tree. */
export interface ExistingSource {
  handle: string;
  grampsId: string;
  title: string;
}

/** A repository already in the tree. */
export interface ExistingRepository {
  handle: string;
  grampsId: string;
  name: string;
}

/** What the drafts are opened with. */
export interface PasteDrafts {
  /** The New Citation draft's data. Its source_handle is the existing
   * source's, or set by opening `source` as a draft nested in it. */
  citation: Record<string, unknown>;
  /** A new source, or null when an existing one is used. */
  source: Record<string, unknown> | null;
  /** A new repository the new source refers to, saved with it; null when
   * there is none or it refers to `repository` already in the tree. */
  repository: Record<string, unknown> | null;
}

const attribute = (type: string, value: string) => ({ _class: "SrcAttribute", type, value, private: false });

/** The drafts for `parts` marked in `original`: a new source unless
 * `existing` is given (then the source parts aren't used). The new source
 * refers to `repository` when given, rather than a new one. */
export function pasteDrafts(
  original: string,
  parts: Map<PartKey, string>,
  existing: ExistingSource | null,
  repository: ExistingRepository | null = null,
): PasteDrafts {
  const citation: Record<string, unknown> = {};
  const citAttrs: ReturnType<typeof attribute>[] = [];
  const source: Record<string, unknown> = {};
  const srcAttrs: ReturnType<typeof attribute>[] = [];
  let repoName = "";
  let callNumber = "";
  for (const [key, raw] of parts) {
    const value = raw.trim();
    const target = partTarget(key);
    if (!target || !value) continue;
    if (target.record === "citation") {
      if ("attribute" in target) citAttrs.push(attribute(target.attribute, value));
      else if (target.field === "page") citation.page = value;
      else if (target.field === "date") citation.date = parseDisplayDate(value);
      else {
        const level = confidenceLevel(value);
        if (level !== null) citation.confidence = level;
      }
    } else if (target.record === "source") {
      if ("attribute" in target) srcAttrs.push(attribute(target.attribute, value));
      else source[target.field] = value;
    } else if (target.record === "repository") {
      repoName = value;
    } else {
      callNumber = value;
    }
  }
  if (original.trim()) citAttrs.push(attribute(CITATION_TEXT_ATTRIBUTE, original.trim()));
  citation.attribute_list = citAttrs;
  if (existing) {
    citation.source_handle = existing.handle;
    return { citation, source: null, repository: null };
  }
  source.attribute_list = srcAttrs;
  let newRepository: Record<string, unknown> | null = null;
  if (repoName && repository) {
    source.reporef_list = [{ _class: "RepoRef", ref: repository.handle, call_number: callNumber, private: false }];
  } else if (repoName || callNumber) {
    newRepository = { _class: "Repository", handle: createHandle(), name: repoName || callNumber };
    source.reporef_list = [{ _class: "RepoRef", ref: newRepository.handle, call_number: callNumber, private: false }];
  }
  return { citation, source, repository: newRepository };
}

/** Sources whose title is `title`, ignoring case. */
export async function findSourcesByTitle(title: string, signal?: AbortSignal): Promise<ExistingSource[]> {
  const wanted = title.trim();
  if (!wanted) return [];
  const token = await getToken();
  if (signal?.aborted) return [];
  const columns = SOURCE_VIEW.columns.filter((c) => c.key === "gramps_id" || c.key === "title");
  const { page } = await fetchPage(SOURCE_VIEW, token, null, false, `like(title, '${goqlLikeTerm(wanted)}')`, undefined, 20, columns);
  return page.items
    .map((item) => ({ handle: String(item.handle), grampsId: String(item.gramps_id ?? ""), title: String(item.title ?? "") }))
    .filter((s) => s.title.trim().toLowerCase() === wanted.toLowerCase());
}

/** The repository named `name` (ignoring case), or null when the tree has
 * none. The first, by name, when it has several. */
export async function findRepositoryByName(name: string, signal?: AbortSignal): Promise<ExistingRepository | null> {
  const wanted = name.trim();
  if (!wanted) return null;
  const token = await getToken();
  if (signal?.aborted) return null;
  const columns = REPOSITORY_VIEW.columns.filter((c) => c.key === "gramps_id" || c.key === "name");
  const { page } = await fetchPage(REPOSITORY_VIEW, token, null, false, `like(name, '${goqlLikeTerm(wanted)}')`, undefined, 20, columns);
  const found = page.items
    .map((item) => ({ handle: String(item.handle), grampsId: String(item.gramps_id ?? ""), name: String(item.name ?? "") }))
    .find((r) => r.name.trim().toLowerCase() === wanted.toLowerCase());
  return found ?? null;
}
