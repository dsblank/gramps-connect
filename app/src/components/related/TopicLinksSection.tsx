import { useEffect, useState } from "react";
import { Alert } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { fetchObjectExtended, getBacklinks, type ObjectDetail } from "../../store/objectDetail";
import { detachRefListEntry } from "../../store/refListApi";
import { parseTopicSpec, removeTopicAbout, type TopicAbout } from "../../store/topicsApi";
import { bumpTopicActivity } from "../../store/topicWindows";
import { VIEWS } from "../../store/views";
import { useSection } from "./useSection";
import { SectionShell, RefRow } from "./sections/shared";
import type { OnNavigate } from "./types";
import { t, N_ } from "../../i18n/i18n";

const TYPE_LABELS: Record<string, string> = {
  person: N_("People"), family: N_("Families"), event: N_("Events"), place: N_("Places"),
  repository: N_("Repositories"), source: N_("Sources"), citation: N_("Citations"),
  media: N_("Media"), note: N_("Notes"), tag: N_("Tags"),
};

const VIEW_BY_KEY = new Map(VIEWS.map((v) => [v.key, v]));

/** The records `detail` (a topic) names in its own note (TopicSpec.about)
 * that aren't linked to it already. */
export function unlinkedAbout(detail: ObjectDetail): TopicAbout[] {
  const spec = parseTopicSpec((detail.text as { string?: string } | undefined)?.string);
  const linked = getBacklinks(detail);
  return (spec.about ?? []).filter(
    ({ type, handle }) => VIEW_BY_KEY.has(type) && !(linked[type] as { handle: string }[] | undefined)?.some((o) => o.handle === handle),
  );
}

/** Those records themselves. One that has since been deleted is left out. */
function useAboutRecords(detail: ObjectDetail): { type: string; record: ObjectDetail }[] {
  const [records, setRecords] = useState<{ type: string; record: ObjectDetail }[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const about = unlinkedAbout(detail);
      const token = about.length > 0 ? await getToken() : "";
      const found = await Promise.all(about.map(async ({ type, handle }) => {
        try {
          return [{ type, record: await fetchObjectExtended(token, VIEW_BY_KEY.get(type)!, handle) }];
        } catch {
          return [];
        }
      }));
      if (!cancelled) setRecords(found.flat());
    })().catch((err) => console.warn("discussions: couldn't read what this one is about", err));
    return () => {
      cancelled = true;
    };
  }, [detail]);
  return records;
}

/** A Topic's "Linked objects" panel -- the same grouped-by-type backlink
 * rows BacklinksSection.tsx renders everywhere else (this topic note's
 * handle sits in each linked record's own note_list, so getBacklinks() on
 * the topic note finds them all, same mechanism, no new endpoint), but with
 * a "−" remove per row. Kept as its own component rather than a mode added
 * to BacklinksSection: a plain backlink is deliberately read-only
 * everywhere else (it isn't owned by the object displaying it), but a
 * Topic's links genuinely are something this page manages. Removing
 * unlinks the record from this topic (detaches the topic note's own handle
 * from *that record's* note_list) -- it never deletes the linked record
 * itself. Mounted from both RelatedPanel's own management page and
 * FloatingTopicWindow.tsx's collapsible section for the same discussion --
 * see LinkObjectControl.tsx's own doc comment for why `onRefetch` alone
 * (each mounting's own local refetch) isn't enough to keep the other one
 * in sync, and bumpTopicActivity() is. `collapsible` on the management
 * page; the floating window has its own toggle around the whole thing. */
export function TopicLinksSection({ detail, onNavigate, onRefetch, collapsible }: {
  detail: ObjectDetail; onNavigate: OnNavigate; onRefetch: () => void; collapsible?: boolean;
}) {
  const section = useSection("topics", "links");
  const [error, setError] = useState<string | null>(null);
  const backlinks = { ...getBacklinks(detail) };
  for (const { type, record } of useAboutRecords(detail)) {
    const listed = (backlinks[type] ?? []) as { handle: string }[];
    if (!listed.some((o) => o.handle === record.handle)) backlinks[type] = [...listed, record];
  }
  const types = Object.keys(backlinks).filter((type) => backlinks[type].length > 0);
  const total = types.reduce((sum, type) => sum + backlinks[type].length, 0);
  const canRemove = hasPermissions("EditObject");

  async function handleRemove(type: string, handle: string) {
    const view = VIEW_BY_KEY.get(type);
    if (!view) return;
    setError(null);
    try {
      const token = await getToken();
      const linked = getBacklinks(detail)[type] as { handle: string }[] | undefined;
      if (linked?.some((o) => o.handle === handle)) {
        await detachRefListEntry(token, view, handle, "note_list", detail.handle);
      }
      await removeTopicAbout(token, detail.handle, view, handle);
      bumpTopicActivity();
      onRefetch();
    } catch (err: any) {
      setError(err.message ?? String(err));
    }
  }

  return (
    <SectionShell label={t("Linked objects")} {...(collapsible ? section.shell(total) : {})}>
      {types.length === 0 && <Alert color="gray">{t("Nothing linked to this discussion yet.")}</Alert>}
      {types.map((type) => (
        <div key={type}>
          <div style={{ fontWeight: 500, fontSize: "var(--mantine-font-size-sm)", opacity: 0.7 }}>
            {TYPE_LABELS[type] ? t(TYPE_LABELS[type]) : type}
          </div>
          {(backlinks[type] as { handle: string }[]).map((obj) => (
            <RefRow
              key={obj.handle}
              type={type}
              handle={obj.handle}
              obj={obj}
              onNavigate={onNavigate}
              onRemove={canRemove ? () => handleRemove(type, obj.handle) : undefined}
            />
          ))}
        </div>
      ))}
      {error && <Alert color="red">{error}</Alert>}
    </SectionShell>
  );
}
