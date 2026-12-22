import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Anchor, Group, Loader, Stack, Text } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { attachRefListEntry, detachRefListEntry } from "../../../store/refListApi";
import { fetchCitationsWithSources, getCachedCitations, type CitationWithSource } from "../../../store/citationsApi";
import { isEmptyDate } from "../../../store/placeDisplay";
import { STORAGE_KEYS } from "../../../store/storageKeys";
import { CITATION_VIEW } from "../../../store/views";
import { compareCitations, compareSources, type CitationSortKey } from "../../../store/citationSort";
import { AttachControl } from "../AttachControl";
import { CitationPasteDialog } from "../CitationPasteDialog";
import { collectCitations, type CollectedCitation, type CitationVia } from "../citationSources";
import { displayDate, summaryLine } from "../summary";
import { SectionShell, RefRow, LINK_STYLE } from "./shared";
import type { OnNavigate, SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

import { thisOne, fromThis, toThis } from "../../../i18n/typePhrases";
const CONFIDENCE_LABELS = ["Very Low", "Low", "Normal", "High", "Very High"];
const CONF_NORMAL = 2;

function readOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.citationsSectionOpen) === "1";
  } catch {
    return false;
  }
}

function writeOpen(open: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEYS.citationsSectionOpen, open ? "1" : "0");
  } catch {
    // Private window or blocked storage: the section just starts closed.
  }
}

/** Page, date and confidence (when it isn't Normal) -- the source title is
 * already the group heading above. */
export function citationLabel(c: CitationWithSource): string {
  const parts: string[] = [];
  if (c.page) parts.push(c.page);
  if (c.date && !isEmptyDate(c.date as GrampsDate)) {
    const text = displayDate(c.date);
    if (text) parts.push(text);
  }
  if (typeof c.confidence === "number" && c.confidence !== CONF_NORMAL) {
    parts.push(t(CONFIDENCE_LABELS[c.confidence] ?? ""));
  }
  return parts.join(" · ") || c.gramps_id || t("(citation)");
}

interface Group_ {
  key: string;
  title: string;
  sourceHandle?: string;
  repository: string | null;
  repositoryHandle: string | null;
  /** The source's other repositories: it's listed under the first one. */
  otherRepositories: { name: string; handle: string }[];
  rows: { citation: CitationWithSource; collected: CollectedCitation }[];
}

function sortKey(group: Group_, citation?: CitationWithSource): CitationSortKey {
  return {
    repository: group.repository,
    repositoryHandle: group.repositoryHandle,
    sourceHandle: group.sourceHandle ?? null,
    sourceTitle: group.title,
    sortval: (citation?.date as GrampsDate | undefined)?.sortval,
    page: citation?.page,
  };
}

function groupBySource(collected: CollectedCitation[], citations: CitationWithSource[]): Group_[] {
  const byHandle = new Map(citations.map((c) => [c.handle, c]));
  const groups = new Map<string, Group_>();
  for (const entry of collected) {
    const citation = byHandle.get(entry.handle);
    // Gone since, or private to this user: the endpoint leaves it out.
    if (!citation) continue;
    const source = citation.extended?.source;
    const key = source?.handle ?? citation.source_handle ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        title: source?.title || t("(no source)"),
        sourceHandle: source?.handle ?? undefined,
        repository: source?.repositoryName || null,
        repositoryHandle: source?.repositoryName ? source.repositoryHandle ?? null : null,
        otherRepositories: source?.repositoryName ? source.otherRepositories ?? [] : [],
        rows: [],
      };
      groups.set(key, group);
    }
    group.rows.push({ citation, collected: entry });
  }
  // By repository, source, date, page -- the same order as a Gramplet's
  // bibliography() (citationSort.ts).
  const sorted = [...groups.values()].sort((a, b) => compareSources(sortKey(a), sortKey(b)));
  for (const group of sorted) {
    group.rows.sort((a, b) => compareCitations(sortKey(group, a.citation), sortKey(group, b.citation)));
  }
  return sorted;
}

interface RepositoryGroup {
  key: string;
  name: string | null;
  handle: string | null;
  sources: Group_[];
}

/** The sorted source groups, split by repository: sorting puts each
 * repository's sources next to each other, and those without one last. */
function groupByRepository(sources: Group_[]): RepositoryGroup[] {
  const result: RepositoryGroup[] = [];
  for (const source of sources) {
    const key = source.repository ? `${source.repository}\u0000${source.repositoryHandle ?? ""}` : "";
    const last = result[result.length - 1];
    if (last && last.key === key) last.sources.push(source);
    else result.push({ key, name: source.repository, handle: source.repositoryHandle, sources: [source] });
  }
  return result;
}

function ViaLine({ direct, via, onNavigate }: { direct: boolean; via: CitationVia[]; onNavigate: OnNavigate }) {
  if (via.length === 0) return null;
  return (
    <Text size="xs" c="dimmed" pl={18}>
      {direct ? t("also on") : t("on")}{" "}
      {via.map((v, i) => (
        <Fragment key={`${v.label}:${v.handle ?? ""}`}>
          {i > 0 && "; "}
          {v.type && v.handle ? (
            <Anchor component="button" type="button" size="xs" c="dimmed" underline="always" style={LINK_STYLE}
              onClick={() => onNavigate(v.type!, v.handle!)}>
              {v.label}
            </Anchor>
          ) : v.label}
        </Fragment>
      ))}
    </Text>
  );
}

/** "Also at:" under a source kept in more than one repository: it's
 * grouped under the first, and this names the rest. */
function AlsoAtLine({ repositories, onNavigate }: { repositories: { name: string; handle: string }[]; onNavigate: OnNavigate }) {
  if (repositories.length === 0) return null;
  return (
    <Text size="xs" c="dimmed" pl={18}>
      {t("Also at:")}{" "}
      {repositories.map((r, i) => (
        <Fragment key={r.handle}>
          {i > 0 && "; "}
          <Anchor component="button" type="button" size="xs" c="dimmed" underline="always" style={LINK_STYLE}
            onClick={() => onNavigate("repository", r.handle)}>
            {r.name}
          </Anchor>
        </Fragment>
      ))}
    </Text>
  );
}

/** Every citation on this record and on the things that belong to it (a
 * person's names, events, addresses, associations...; a family's events
 * and children -- see citationSources.ts), grouped by source, the way
 * Gramps desktop's Citations gramplet shows them, and the sources grouped
 * under their first repository (when any source has one), with an "Also
 * at:" line naming any others; sorted by
 * repository, source, date and page (citationSort.ts).
 *
 * The record's own detail request only carries citations without their
 * source, so showing them takes one more request. The section therefore
 * starts closed with just a count (worked out from data already loaded),
 * fetches only while open, and remembers open/closed per browser. "−"
 * removes only the record's own citations; one on an event belongs to that
 * event and is removed from its page. */
export function CitationsSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const collected = useMemo(() => collectCitations(detail), [detail]);
  const handles = useMemo(() => collected.map((c) => c.handle), [collected]);
  const handlesKey = handles.join(",");
  const canAttach = hasPermissions("EditObject");
  const canCreate = canAttach && hasPermissions("AddObject");
  const [pasting, setPasting] = useState(false);
  const [open, setOpen] = useState(readOpen);
  const [citations, setCitations] = useState<CitationWithSource[] | null>(() => getCachedCitations(handles, true) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open || handles.length === 0) return;
    const cached = getCachedCitations(handles, true);
    if (cached) {
      setCitations(cached);
      setError(null);
      return;
    }
    setCitations(null);
    setError(null);
    const controller = new AbortController();
    (async () => {
      try {
        const token = await getToken();
        const result = await fetchCitationsWithSources(token, handles, controller.signal, true);
        if (!controller.signal.aborted) setCitations(result);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => controller.abort();
    // handlesKey stands in for `handles` (a new array on every detail fetch).
  }, [open, handlesKey, retry]);

  if (collected.length === 0 && !canAttach) return null;

  function attached() {
    if (!open) {
      setOpen(true);
      writeOpen(true);
    }
    onRefetch?.();
  }

  function toggle() {
    setOpen((o) => {
      writeOpen(!o);
      return !o;
    });
  }

  async function handleRemove(handle: string, target: unknown) {
    const summary = summaryLine("citation", target) || thisOne("citation");
    if (!(await confirmDialog(t("Remove {item} {from}? This does not delete the citation itself.").replace("{item}", summary).replace("{from}", fromThis(view.key))))) return;
    const token = await getToken();
    await detachRefListEntry(token, view, detail.handle, "citation_list", handle);
    onRefetch?.();
  }

  let body: ReactNode = null;
  if (open && collected.length > 0) {
    if (error) {
      body = (
        <Group gap="xs">
          <Text size="sm" c="red">{error}</Text>
          <Anchor component="button" type="button" size="sm" onClick={() => setRetry((n) => n + 1)}>{t("Retry")}</Anchor>
        </Group>
      );
    } else if (!citations) {
      body = <Loader size="xs" />;
    } else {
      const renderSource = (group: Group_) => (
        <Stack key={group.key} gap={4}>
          <Stack gap={0}>
            {group.sourceHandle ? (
              <RefRow type="source" handle={group.sourceHandle} obj={null} label={group.title} onNavigate={onNavigate} />
            ) : (
              <Text size="md" c="dimmed">{group.title}</Text>
            )}
            <AlsoAtLine repositories={group.otherRepositories} onNavigate={onNavigate} />
          </Stack>
          <Stack gap={4} pl="md">
            {group.rows.map(({ citation, collected: entry }) => (
              <Stack key={citation.handle} gap={0}>
                <RefRow
                  type="citation"
                  handle={citation.handle}
                  obj={citation}
                  label={citationLabel(citation)}
                  onNavigate={onNavigate}
                  onRemove={canAttach && entry.direct ? () => handleRemove(citation.handle, citation) : undefined}
                />
                <ViaLine direct={entry.direct} via={entry.via} onNavigate={onNavigate} />
              </Stack>
            ))}
          </Stack>
        </Stack>
      );
      const sources = groupBySource(collected, citations);
      const repositories = groupByRepository(sources);
      // Repository headings only when some source has one: a tree that
      // doesn't record repositories keeps the plain source list.
      body = repositories.some((r) => r.name)
        ? repositories.map((repo) => (
            <Stack key={repo.key || "(none)"} gap={4}>
              {repo.handle ? (
                <RefRow type="repository" handle={repo.handle} obj={null} label={repo.name ?? ""} onNavigate={onNavigate} />
              ) : (
                <Text size="md" c="dimmed">{repo.name ?? t("(no repository)")}</Text>
              )}
              <Stack gap={4} pl="md">{repo.sources.map(renderSource)}</Stack>
            </Stack>
          ))
        : sources.map(renderSource);
    }
  }

  return (
    <SectionShell
      label={t("Citations")}
      // Nothing to show or hide: a plain label (with just the "+").
      open={open}
      onToggle={collected.length > 0 ? toggle : undefined}
      count={collected.length}
      action={canAttach && (
        <>
          <AttachControl
            targetView={view}
            targetHandle={detail.handle}
            pickerView={CITATION_VIEW}
            listField="citation_list"
            itemLabel="a citation"
            createType="citation"
            extraCreateActions={canCreate ? [{ label: t("Paste a citation…"), glyph: "❝", onClick: () => setPasting(true) }] : undefined}
            onAttached={attached}
          />
          {canCreate && (
            <CitationPasteDialog
              opened={pasting}
              onClose={() => setPasting(false)}
              afterSave={{
                run: async (handle) => {
                  const token = await getToken();
                  await attachRefListEntry(token, view, detail.handle, "citation_list", handle);
                  attached();
                },
                failureTitle: t("Saved, but couldn't add it {to}.").replace("{to}", toThis(view.key)),
              }}
            />
          )}
        </>
      )}
    >
      {body}
    </SectionShell>
  );
}
