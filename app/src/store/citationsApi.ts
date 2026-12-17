// Citations looked up by handle with their Source attached, for the details
// pane's Citations section (CitationsSection.tsx). A record's own detail
// request (extend=all) only resolves one level, so its citations arrive
// without their source; this is the follow-up request that adds it (plus
// one or two for the sources' repositories, which the list is grouped and
// sorted by), and
// the section only makes them when it's open.
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { subscribeTreeChange } from "./treeChangeBus";
import { selectForHandles } from "./citationTemplate";
import { REPOSITORY_VIEW, SOURCE_VIEW } from "./views";

export interface CitationWithSource {
  handle: string;
  gramps_id?: string;
  page?: string;
  date?: unknown;
  confidence?: number;
  private?: boolean;
  source_handle?: string;
  extended?: {
    source?: {
      handle?: string;
      title?: string;
      author?: string;
      /** The source's first repository's name (citationSort.ts). */
      repositoryName?: string | null;
      /** That repository's handle, for linking to it. */
      repositoryHandle?: string | null;
      /** The source's other repositories, in order ("Also at:"). Ones
       * this user can't see are left out. */
      otherRepositories?: { name: string; handle: string }[];
    } | null;
  };
}

/** About 2.5 KB of URL per request (see treeData.ts). */
const HANDLES_PER_REQUEST = 100;
const CACHE_LIMIT = 50;

// Keyed by the sorted handle list: a record whose citations haven't changed
// reuses its entry; attaching or removing one changes the key. Edits to the
// citations or sources themselves clear it via live sync below.
const cache = new Map<string, CitationWithSource[]>();

subscribeTreeChange((n) => {
  if (n.table === "citation" || n.table === "source" || n.table === "repository") cache.clear();
});

function cacheKey(handles: string[], withRepositories: boolean): string {
  return `${withRepositories ? "r" : ""}:${[...handles].sort().join(",")}`;
}

export function getCachedCitations(handles: string[], withRepositories = false): CitationWithSource[] | undefined {
  return cache.get(cacheKey(handles, withRepositories));
}

/** Each source's first repository's name and handle, and its other
 * repositories, filled in on `extended.source`. Only used for the
 * repository headings, their order and the "Also at:" lines, so if a
 * lookup fails the list still shows, without them. The other repositories'
 * names take one more request, made only when some source has more than
 * one repository. */
async function addRepositoryNames(citations: CitationWithSource[], signal?: AbortSignal): Promise<void> {
  const sourceHandles = [...new Set(citations.map((c) => c.extended?.source?.handle).filter((h): h is string => !!h))];
  const names = new Map<string, { name: string | null; handle: string | null; others: string[] }>();
  try {
    for (let i = 0; i < sourceHandles.length; i += HANDLES_PER_REQUEST) {
      const part = await selectForHandles(SOURCE_VIEW.endpoint, sourceHandles.slice(i, i + HANDLES_PER_REQUEST), ["repositories[0].name", "reporef_list"], signal);
      for (const [h, v] of part) {
        const refs = repositoryRefs(v.get("reporef_list"));
        names.set(h, {
          name: (v.get("repositories[0].name") as string | null | undefined) ?? null,
          handle: refs[0] ?? null,
          others: refs.slice(1),
        });
      }
    }
  } catch (e) {
    if (signal?.aborted) throw e;
    return;
  }
  const otherNames = await repositoryNamesFor([...new Set([...names.values()].flatMap((n) => n.others))], signal);
  for (const c of citations) {
    const source = c.extended?.source;
    const repo = source?.handle ? names.get(source.handle) : undefined;
    if (source && repo) {
      source.repositoryName = repo.name;
      source.repositoryHandle = repo.handle;
      source.otherRepositories = repo.others
        // The same repository twice (two call numbers) is listed once.
        .filter((h, i, all) => h !== repo.handle && all.indexOf(h) === i)
        .flatMap((h) => {
          const name = otherNames.get(h);
          return name ? [{ name, handle: h }] : [];
        });
    }
  }
}

/** The repository handles of a selected `reporef_list`, in order. */
function repositoryRefs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((r) => (r && typeof r === "object" && typeof (r as { ref?: unknown }).ref === "string" ? [(r as { ref: string }).ref] : []));
}

/** Repository names by handle; ones the server doesn't return (private,
 * deleted) are missing. Empty if the lookup fails. */
async function repositoryNamesFor(handles: string[], signal?: AbortSignal): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  try {
    for (let i = 0; i < handles.length; i += HANDLES_PER_REQUEST) {
      const part = await selectForHandles(REPOSITORY_VIEW.endpoint, handles.slice(i, i + HANDLES_PER_REQUEST), ["name"], signal);
      for (const [h, v] of part) {
        const name = v.get("name");
        if (typeof name === "string" && name) result.set(h, name);
      }
    }
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  return result;
}

/** GET /api/citations/?handles=…&extend=source_handle, in batches. Handles
 * that no longer exist (or that this user can't see) are left out, as the
 * endpoint does. `withRepositories` also fills in each source's
 * `repositoryName` and `repositoryHandle`, for a list grouped by repository
 * (one more request). */
export async function fetchCitationsWithSources(
  token: string,
  handles: string[],
  signal?: AbortSignal,
  withRepositories = false,
): Promise<CitationWithSource[]> {
  const key = cacheKey(handles, withRepositories);
  const hit = cache.get(key);
  if (hit) return hit;
  const chunks: string[][] = [];
  for (let i = 0; i < handles.length; i += HANDLES_PER_REQUEST) chunks.push(handles.slice(i, i + HANDLES_PER_REQUEST));
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      const url = `${API_BASE}/api/citations/?handles=${chunk.map(encodeURIComponent).join(",")}&extend=source_handle`;
      const res = await apiFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal });
      if (!res.ok) throw new Error(await parseErrorMessage(res));
      return (await res.json()) as CitationWithSource[];
    }),
  );
  const result = pages.flat();
  if (withRepositories) await addRepositoryNames(result, signal);
  cache.delete(key);
  cache.set(key, result);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return result;
}
