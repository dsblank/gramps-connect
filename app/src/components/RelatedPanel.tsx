import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Alert, Anchor, Badge, Box, Button, Group, Loader, ScrollArea, Stack, Text, Title, Tooltip, UnstyledButton } from "@mantine/core";
import { getToken } from "../auth/auth";
import { BOARD_KEY, formatHash } from "../hash";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { startLeadFromMedia } from "../store/board/leadFromMedia";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { fetchObjectExtended, getCachedObjectDetail, setCachedObjectDetail, zipRefs } from "../store/objectDetail";
import type { ObjectDetail } from "../store/objectDetail";
import { fetchPlainObject } from "../store/objectsApi";
import { subscribeTreeChange } from "../store/treeChangeBus";
import { useDisplayFormatVersion } from "../store/placeIndex";
import { getDisplaySettings } from "../store/displaySettings";
import { CASE_STATUS_LABELS, SOURCE_VIEW, type ViewConfig } from "../store/views";
import { RELATED_CONFIG } from "./related/config";
import { DetailFields } from "./related/DetailFields";
import { MediaMissingNotice } from "./related/MediaMissingNotice";
import { MediaThumbnail } from "./related/MediaThumbnail";
import { lightboxHandles } from "./related/mediaPreviewKind";
import { PlaceMapPicture } from "./related/PlaceMapPicture";
import { NoteText } from "./related/NoteText";
import { SECTION_COMPONENTS } from "./related/sections";
import { summaryLine } from "./related/summary";
import { gtkColorToCss } from "./related/color";
import { AddButton } from "./related/AddButton";
import { GeneratedItemActions } from "./related/GeneratedItemActions";
import { MediaMapButton } from "./related/MediaMapButton";
import { IdentifyPeopleButton } from "./related/IdentifyPeopleButton";
import { MediaViewButton } from "./related/MediaViewButton";
import { MediaKmlEditButton } from "./related/MediaKmlEditButton";
import { MakeOverlayButton } from "./related/MakeOverlayButton";
import { MediaGrampletEditButton } from "./related/MediaGrampletEditButton";
import { MediaEditButton } from "./related/MediaEditButton";
import { DiscussButton } from "./related/DiscussButton";
import { DuplicateButton } from "./related/DuplicateButton";
import { EditButton } from "./related/EditButton";
import { BookmarkStar } from "./related/BookmarkStar";
import { EditTopicButton } from "./related/EditTopicButton";
import { DeleteButton } from "./related/DeleteButton";
import { FilterByRelativesButton } from "./related/FilterByRelativesButton";
import { HistoryButton } from "./related/HistoryButton";
import { VisualButtons } from "./related/VisualButtons";
import { ViewButton } from "./related/ViewButton";
import { TopicLinksSection } from "./related/TopicLinksSection";
import { LinkObjectControl } from "./related/LinkObjectControl";
import { parseTopicSpec } from "../store/topicsApi";
import { parseCaseFile, type CaseFile, type CaseStatus } from "../store/board/caseFile";
import { recordLinkedJson, type StyledText } from "../store/styledText";
import { CaseFileSection } from "./related/CaseFileSection";
import { getTopicActivityVersion, openTopicWindow, subscribeTopicActivity } from "../store/topicWindows";
import { StoryActions } from "./related/StoryActions";
import { SimplePageContext } from "./related/SimplePageContext";
import { HowRelated } from "./related/HowRelated";
import { FamilyInBrief, LifeInBrief } from "./related/LifeInBrief";
import { ReadAbout } from "./related/ReadAbout";
import { simpleSections, useViewMode } from "../store/viewMode";
import { BlogActions, isArticleSource } from "./related/BlogActions";
import { isCurrentPage, useCurrentPage } from "./related/CurrentPageContext";
import type { OnNavigate, OnViewGallery } from "./related/types";
import type { UseDraftStack } from "../store/draftStack";
import { t } from "../i18n/i18n";

interface RelatedPanelProps {
  view: ViewConfig;
  handle: string;
  /** Owned by App.tsx, threaded down through AsideSplit/ReferenceDetail --
   * optional because not every mount of this component (e.g. a future one
   * with no edit affordance planned) needs it; EditButton itself renders
   * nothing when it's absent. */
  draftStack?: UseDraftStack;
  /** ViewStore's selectedRevision -- bumped only when a live-sync
   * notification's handle matches this exact `handle`, so the effect
   * below re-fetches when a poll picks up a change to *this* row, not
   * every time any other row in the table gets live-patched (that used
   * to be table-wide `revision`, which fired the loading-flash below for
   * unrelated rows too). */
  revision: number;
  onNavigate: OnNavigate;
  /** For a photo opened from another record: that record's photos (see
   * OnNavigate), for its full-size view's Previous/Next. */
  gallery?: string[];
  /** Omitted entirely for the bottom pane's own nested RelatedPanel (see
   * AsideSplit) -- MediaSection falls back to a plain count when this
   * isn't provided, since there's no third pane to hand a gallery off to
   * from there. */
  onViewGallery?: OnViewGallery;
  /** True only for the top pane's mounting (see AsideSplit) -- the bottom
   * pane shows a *preview*, not a navigation, so it must never touch
   * document.title (browser history should only ever reflect what's
   * actually in the URL hash, which the bottom pane deliberately doesn't
   * change). */
  updateDocumentTitle?: boolean;
  /** Size to content instead of filling a fixed-height container with a
   * scrollbar of its own. Set by the narrow, stacked layout (App.tsx),
   * where the panes sit in Main's normal flow under the table and the
   * *page* is what scrolls -- nesting a scroller inside a scroller there
   * just hides content behind a second, easily-missed scrollbar. */
  flow?: boolean;
  /** False for a pane mounted inside a 2-selected split view
   * (SelectionMergeView.tsx) -- there, the header's action slot
   * (Edit/Delete/Message) is replaced by a single shared "Merge" button
   * above both panes, so each individual pane must not also offer its own.
   * Defaults to true (today's only behavior: every other mount keeps its
   * own action row). */
  actions?: boolean;
  /** False in the lower Reference-detail pane (ReferenceDetail.tsx): "Add
   * a <type>" makes a new, unrelated record, which belongs with the list
   * above, not with a record you reached by following a link. Edit,
   * Delete and the rest stay. */
  addButton?: boolean;
  /** Shown right under the action row, above the title -- on People, the
   * sentence saying how the person is related to the Home person
   * (SelectionDetailView.tsx), so the buttons above it never move. */
  belowActions?: ReactNode;
}

type LoadState =
  | { status: "loading" }
  // `plain` is a best-effort fallback fetch (see the effect below) -- null
  // only when even that failed (the record is genuinely gone, not merely
  // un-extendable). Carrying it lets the error view still offer Edit/
  // Delete instead of leaving the user with nothing but a red box and no
  // way to act on the very record causing the failure (e.g. a Place whose
  // own placeref_list points at a since-deleted parent -- extend/profile
  // trips over that dangling reference server-side, but the plain GET and
  // a PUT that fixes or removes it don't need to resolve it at all).
  | { status: "error"; message: string; plain: ObjectDetail | null }
  // The record itself 404s: deleted (here, or by someone else) while it was
  // still selected. Not an error -- the list's own reload clears the
  // selection soon after (issue #46: a red "Failed to load Media" flashed
  // after every Media delete).
  | { status: "gone" }
  | { status: "ready"; detail: ObjectDetail };

// Discussion #4, F7: `handle` changes on every row DataTable's arrow-key
// handler moves the selection to, one keydown per row at OS key-repeat
// rate -- holding the key down used to fire one fetchObjectExtended()
// (the heaviest object endpoint this app calls) per row passed over, with
// only the last one's result ever used. Debouncing the fetch itself (not
// the "show a spinner" transition below, which still happens immediately)
// collapses a fast run of changes into the one the user actually lands on.
const SELECTION_FETCH_DEBOUNCE_MS = 200;

const SEX_SYMBOL: Record<string, string> = { M: "♂", F: "♀", X: "⚧", U: "" };

const CASE_STATUS_COLORS: Record<CaseStatus, string> = { open: "blue", cold: "gray", closed: "green" };

/** This *record's own* private flag -- distinct from RefBadges' private
 * indicator, which is about a *reference's* private flag (a ChildRef,
 * EventRef, ...). Every primary object type has one; shown next to the ID
 * line in every PanelHeader branch since it applies uniformly. */
function PrivateIndicator({ detail }: { detail: ObjectDetail }) {
  if (!detail.private) return null;
  return (
    <Tooltip label={t("Marked private")} withArrow>
      <Text component="span" size="sm">🔒</Text>
    </Tooltip>
  );
}

/** Tag.color as an actual swatch (not just the hex text DetailFields would
 * show) -- the same color every TagsSection badge elsewhere already
 * renders with, just bigger, next to the tag's own name when it's the
 * type being viewed rather than referenced from another record. */
function TagSwatch({ color }: { color: string | undefined }) {
  const css = gtkColorToCss(color);
  if (!css) return null;
  return (
    <span
      style={{
        display: "inline-block",
        width: 14,
        height: 14,
        borderRadius: "50%",
        background: css,
        border: "1px solid var(--mantine-color-default-border)",
      }}
    />
  );
}

/** The first *image* (not video/PDF -- those make poor static avatars)
 * among this object's own attached media, if any -- MediaSection already
 * lists every attached photo further down; this is just the first one of
 * them, pulled out for the profile-picture treatment. `gallery` is all of
 * them, for the full-size view's Previous/Next. */
function firstImageRef(detail: ObjectDetail): { handle: string; mime?: string; rect?: number[]; gallery: string[] } | null {
  const rows = zipRefs<{ mime?: string }>(detail.media_list, detail.extended?.media);
  const first = rows.find((r) => r.target?.mime?.startsWith("image/"));
  if (!first) return null;
  const gallery = lightboxHandles(rows.map(({ ref, target }) => ({ handle: ref.ref, mime: target?.mime })));
  return { handle: first.ref.ref, mime: first.target?.mime, rect: first.ref.rect, gallery };
}

/** A Title that's also a real clickable element -- `component="button"`
 * keeps the Title's own font-size/weight styling (a wrapped Anchor would
 * need to duplicate that by hand) while rendering an actual `<button>`.
 * Renders as plain (non-interactive) bold text when `onClick` is omitted
 * -- the panel showing its own current-page record (see
 * CurrentPageContext): a link back to the record already on screen would
 * be a pointless round trip, same treatment RefRow gives a self-reference
 * inside a section.
 *
 * Rendered in the link color (var(--mantine-color-anchor)) rather than the
 * default heading color -- the same "blue text = clickable" convention as
 * any web link -- so the bottom (Reference detail) pane's title -- the
 * one case where onClick is ever set -- visibly reads as "leaves this
 * page", not just a preview like the rest of that pane's reference rows. */
function ClickableTitle({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  if (!onClick) return <Title order={4}>{children}</Title>;
  return (
    <Tooltip label={t("Open in its list page")} withArrow>
      <Title
        order={4}
        component="button"
        onClick={onClick}
        style={{
          cursor: "pointer",
          background: "none",
          border: "none",
          padding: 0,
          textAlign: "left",
          color: "var(--mantine-color-anchor)",
        }}
      >
        {children}
      </Title>
    </Tooltip>
  );
}

/** The header block above a type's sections. Two types need something other
 * than summaryLine's compact one-liner (which every *reference row*
 * correctly uses, but is too lossy for the panel's own title):
 * - Note: summaryLine truncates to 80 chars for use inline in a reference
 *   row: fine when a note is *listed*, but means a selected/promoted note's
 *   own full text was never shown anywhere -- shown here in full instead,
 *   not run through summaryLine at all.
 * - Person: summaryLine only has the name; the old PersonDetail.tsx also
 *   showed a sex symbol (profile.sex, "M"/"F"/"U"/"X" -- see the removed
 *   personProfile.ts's PersonProfile interface) next to it.
 * - Media: a large preview above the title -- the same MediaThumbnail
 *   MediaSection uses inline for a media *reference*, just bigger, since
 *   here the media object itself is what's selected.
 * - Everything else with its own attached media (media_list -- Person,
 *   Family, Event, Place, Source, Citation, Repository): the first photo
 *   as a "profile picture" beside the title, the way a social profile
 *   page's header photo sits next to the person's name -- rounded-square
 *   rather than a circular crop, since not every photo (a scanned
 *   document, a group photo, a landscape-oriented shot) survives being
 *   cropped to a circle. Not a second copy of MediaSection's own list
 *   further down, just a preview of its first entry -- and, like the
 *   title, clickable to preview that photo's own details.
 *
 * The title itself (in every branch) and the profile picture both go
 * through `onNavigate` -- previously the header was the one place in a
 * pane with no way to actually select/promote the record it's showing
 * (every *reference* inside a section was clickable, but not the subject
 * of the section list itself). */
function PanelHeader({ view, detail, onNavigate, gallery }: { view: ViewConfig; detail: ObjectDetail; onNavigate: OnNavigate; gallery?: string[] }) {
  const currentPage = useCurrentPage();
  const isSelf = isCurrentPage(currentPage, view.key, detail.handle);
  const navigateToSelf = isSelf ? undefined : () => onNavigate(view.key, detail.handle);

  if (view.key === "media" || view.key === "generated") {
    return (
      <div>
        <MediaThumbnail handle={detail.handle} mime={detail.mime as string | undefined} size={240} zoomable gallery={gallery} />
        <div style={{ marginTop: "var(--mantine-spacing-xs)" }}>
          <ClickableTitle onClick={navigateToSelf}>{summaryLine(view.key, detail) || t(view.label)}</ClickableTitle>
        </div>
        <PrivateIndicator detail={detail} />
      </div>
    );
  }

  if (view.key === "topics") {
    // A topic note's text.string is a JSON-stringified TopicSpec
    // (topicsApi.ts), not free text -- the plain-note branch below would
    // otherwise dump raw JSON here. Same ClickableTitle shape as the story
    // branch just below, for the same reason (a spec's title/description
    // are plain text, no NoteText gramps://... link handling needed).
    const spec = parseTopicSpec((detail.text as { string?: string } | undefined)?.string);
    return (
      <div>
        <Text size="sm" c="dimmed" fw={600}>
          {typeof detail.gramps_id === "string" ? `[${detail.gramps_id}] ` : ""}{t(view.label)} <PrivateIndicator detail={detail} />
        </Text>
        <ClickableTitle onClick={navigateToSelf}>{spec.title}</ClickableTitle>
        {spec.description && <Text c="dimmed">{spec.description}</Text>}
        {spec.participants && spec.participants.length > 0 && (
          <Text size="sm" c="dimmed">{t("With")}: {spec.participants.join(", ")}</Text>
        )}
      </div>
    );
  }

  if (view.key === "story") {
    // A story note's text.string is a JSON-stringified StorySpec
    // (storyBuilder.ts), not free text -- the plain-note branch below
    // would otherwise dump raw JSON here. NoteText's embedded gramps://...
    // link handling doesn't apply (a spec's title and point text are plain
    // text),
    // so ClickableTitle covers the isSelf/navigate distinction on its own
    // without that branch's button-can't-nest-in-button workaround.
    let spec: { title?: string; points?: { text?: string }[] } | null = null;
    try {
      spec = JSON.parse((detail.text as { string?: string } | undefined)?.string ?? "");
    } catch {
      spec = null;
    }
    const intro = spec?.points?.[0]?.text;
    return (
      <div>
        <Text size="sm" c="dimmed" fw={600}>
          {typeof detail.gramps_id === "string" ? `[${detail.gramps_id}] ` : ""}{t(view.label)} <PrivateIndicator detail={detail} />
        </Text>
        <ClickableTitle onClick={navigateToSelf}>{spec?.title || t("(story)")}</ClickableTitle>
        {intro && <Text c="dimmed">{intro}</Text>}
      </div>
    );
  }

  if (view.key === "casefile") {
    // An Evidence Board case file: its text.string is the board's JSON
    // (store/board/caseFile.ts), shown as the case's name, question and
    // summary instead of raw JSON. Read through the same tolerant parser
    // the board opens it with, so a text that isn't a case file shows as an
    // unnamed case. Its pinned records and sticky notes are listed further
    // down (CaseFileSection).
    let file: CaseFile | null = null;
    try {
      file = parseCaseFile(recordLinkedJson(detail.text as StyledText | undefined));
    } catch {
      file = null;
    }
    const cards = file?.cards.length ?? 0;
    return (
      <div>
        <Text size="sm" c="dimmed" fw={600}>
          {typeof detail.gramps_id === "string" ? `[${detail.gramps_id}] ` : ""}{t("Case File")} <PrivateIndicator detail={detail} />
        </Text>
        <ClickableTitle onClick={navigateToSelf}>{file?.name || t("(case file)")}</ClickableTitle>
        {file && (
          <Badge size="sm" variant="light" color={CASE_STATUS_COLORS[file.status]}>{t(CASE_STATUS_LABELS[file.status])}</Badge>
        )}
        {file?.question && <Text>{file.question}</Text>}
        {file?.description && <Text c="dimmed" style={{ whiteSpace: "pre-wrap" }}>{file.description}</Text>}
        {file?.conclusion && (
          <Box mt={4}>
            <Text size="sm" fw={600}>{t("Conclusion")}</Text>
            <Text style={{ whiteSpace: "pre-wrap" }}>{file.conclusion}</Text>
          </Box>
        )}
        <Text size="sm" c="dimmed">
          {[
            file?.startedBy ? t("Started by {name}").replace("{name}", file.startedBy) : "",
            cards === 1 ? t("1 card") : t("{count} cards").replace("{count}", String(cards)),
          ].filter(Boolean).join(" · ")}
        </Text>
      </div>
    );
  }

  if (view.key === "note") {
    const text = (detail.text as { string: string; tags?: { name: string; ranges: [number, number][]; value: string }[] } | undefined) ?? { string: "" };
    return (
      <div>
        <Group gap={4} align="center">
          <Tooltip label={t("Open in its list page")} withArrow disabled={!navigateToSelf}>
            <Text
              size="sm"
              fw={600}
              component={navigateToSelf ? "button" : "span"}
              onClick={navigateToSelf}
              c={navigateToSelf ? "blue" : "dimmed"}
              style={navigateToSelf ? { cursor: "pointer", background: "none", border: "none", padding: 0 } : undefined}
            >
              {typeof detail.gramps_id === "string" ? `[${detail.gramps_id}] ` : ""}{t(view.label)}
            </Text>
          </Tooltip>
          <PrivateIndicator detail={detail} />
          <BookmarkStar type={view.key} handle={detail.handle} />
        </Group>
        {isSelf ? (
          <Box p="sm" style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-md)" }}>
            {text.string ? <NoteText text={text} onNavigate={onNavigate} preformatted={detail.format === 1} /> : "(empty note)"}
          </Box>
        ) : (
          // A plain div, not component="button" -- NoteText's embedded
          // gramps://... links render as real <button>s (via Anchor), and
          // a <button> can't legally nest inside another <button> (the
          // browser would silently break the DOM/click handling). Their
          // own onClick already stops propagation, so a click that lands
          // on a link fires only that link's onNavigate, not this div's.
          <Text
            component="div"
            role="button"
            tabIndex={0}
            onClick={navigateToSelf}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") navigateToSelf?.(); }}
            style={{ cursor: "pointer" }}
          >
            {text.string ? <NoteText text={text} onNavigate={onNavigate} preformatted={detail.format === 1} /> : "(empty note)"}
          </Text>
        )}
      </div>
    );
  }

  const sex = view.key === "person" ? (detail.profile as { sex?: string } | undefined)?.sex : undefined;
  const profilePic = firstImageRef(detail);
  const header = (
    <Group align="center" gap="md" wrap="nowrap">
      {profilePic && (
        <UnstyledButton onClick={() => onNavigate("media", profilePic.handle, undefined, undefined, profilePic.gallery)}>
          <MediaThumbnail handle={profilePic.handle} mime={profilePic.mime} rect={profilePic.rect} size={72} radius="md" zoomable gallery={profilePic.gallery} />
        </UnstyledButton>
      )}
      <div>
        <Group gap={6} align="center">
          {view.key === "tag" && <TagSwatch color={detail.color as string | undefined} />}
          <ClickableTitle onClick={navigateToSelf}>
            {summaryLine(view.key, detail) || t(view.label)}
            {sex && SEX_SYMBOL[sex] ? ` ${SEX_SYMBOL[sex]}` : ""}
          </ClickableTitle>
          <BookmarkStar type={view.key} handle={detail.handle} />
        </Group>
        <PrivateIndicator detail={detail} />
      </div>
    </Group>
  );
  if (view.key === "place") {
    // A place with coordinates shows where it is, below its name, the way
    // a Media item shows its preview.
    return (
      <Stack gap="xs">
        {header}
        <PlaceMapPicture handle={detail.handle} lat={detail.lat} long={detail.long} placeType={detail.place_type} />
      </Stack>
    );
  }
  return header;
}

/** The upper-right ("Related") pane's per-type dispatcher -- replaces the
 * old DetailPanel.tsx. Fetches the selected row's full extended detail once
 * and renders whichever sections RELATED_CONFIG lists for this view, in
 * order. Also reused, unmodified, inside ReferenceDetail.tsx for the lower
 * pane (mounted for the sub-selected target instead of the main table's
 * selection) -- the only difference between the two mountings is which
 * onNavigate callback AsideSplit wires in. */
export function RelatedPanel({
  view, handle, draftStack, revision, onNavigate, gallery, onViewGallery, updateDocumentTitle, flow, actions = true, addButton = true, belowActions,
}: RelatedPanelProps) {
  // Summaries and detail fields format dates/places per the tree's display
  // settings; re-render the panel (and its sections) when those change.
  useDisplayFormatVersion();
  // Profile names come back in this format (objectDetail.ts), so a change
  // refetches.
  const nameFormat = getDisplaySettings().name.format;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  // Bumped by EditTopicButton/LinkObjectControl/TopicLinksSection after a
  // write that goes through topicsApi.ts/refListApi.ts directly, not
  // through anything that changes `handle` or waits on `revision` (only
  // bumped by a *live-sync* notification matching this handle, which could
  // be up to POLL_INTERVAL_MS away), so without this, the just-made change
  // stays stale in this panel's own display until that next poll tick.
  const [refetchNonce, setRefetchNonce] = useState(0);
  const viewMode = useViewMode();
  // The record whose "Show more" is on.
  const [moreFor, setMoreFor] = useState<string | null>(null);
  // topicWindows.ts's activity counter, global across every discussion --
  // a Topic can be edited/linked/unlinked from here (this panel, the
  // "topics" management page) *or* from its own FloatingTopicWindow, two
  // independent component instances neither of whose own local refetch
  // reaches the other. Scoped to `null` for every view.key besides
  // "topics" (via topicsActivitySignal below) so an unrelated note change
  // anywhere else in the tree doesn't trigger a wasted refetch on every
  // other panel mounted for a Person/Event/... at the same time -- the
  // counter itself is unconditionally bumped for any note change (see
  // App.tsx's onRemoteNoteChange), same "just refetch, don't try to be
  // precise" tradeoff as the draftStack effect below, just narrowed to
  // where it can actually matter.
  const activityVersion = useSyncExternalStore(subscribeTopicActivity, getTopicActivityVersion);
  const topicsActivitySignal = view.key === "topics" ? activityVersion : null;

  // EditButton opens a draft into `draftStack` but has no way to tell this
  // panel when the resulting save actually lands -- saveAll() isn't called
  // from here, it's wired at App.tsx's dialog-shell level, covering every
  // open draft at once, not just this handle's. So: catch the
  // saving-true -> saving-false transition instead, and refetch (same
  // refetchNonce bump the topic-editing controls above use) whenever it resolves
  // without error. Fires for every panel currently mounted regardless of
  // which handle was actually saved -- an extra fetchObjectExtended for an
  // unrelated record is cheap, and it's the same "just refetch, don't try
  // to be precise" tradeoff getViewStore(type).requeryDebounced() already
  // makes for the list caches.
  const wasSavingRef = useRef(false);
  useEffect(() => {
    if (!draftStack) return;
    if (draftStack.saving) {
      wasSavingRef.current = true;
      return;
    }
    if (wasSavingRef.current) {
      wasSavingRef.current = false;
      if (!draftStack.error) setRefetchNonce((n) => n + 1);
    }
  }, [draftStack, draftStack?.saving, draftStack?.error]);

  // viewStore.ts's applyLiveChange() only bumps `revision` for a live-sync
  // notification matching *this panel's own* (view, handle) -- it has no
  // way to know that a Note's text, an Event's date, or any other record
  // this panel's extend=all/backlinks fetch happened to embed just changed
  // under its own, different handle (see objectDetail.ts's cache doc
  // comment on the identical gap for the stale-while-revalidate cache).
  // Subscribing to every tree change here and refetching regardless of
  // table/handle is the same "just refetch, don't try to be precise"
  // tradeoff the draftStack effect above and getViewStore(type).
  // requeryDebounced() already make: correctly refetching only when an
  // embedded handle changes would mean re-deriving which handles are
  // embedded from the last response's own extended/backlinks/ref-list
  // shape, which varies by object type (RELATED_CONFIG) -- not worth it
  // for what is, at most, one extra request per live-sync poll tick.
  useEffect(() => subscribeTreeChange(() => setRefetchNonce((n) => n + 1)), []);

  useDocumentTitle(
    updateDocumentTitle && state.status === "ready"
      ? `${summaryLine(view.key, state.detail) || t(view.label)} — Gramps Connect`
      : undefined
  );

  // Tracks which (view, handle) the currently-held `state` belongs to, so a
  // same-record refetch (revision/refetchNonce bumped by a live-sync poll
  // tick, or by this very panel's own AttachControl/DeleteButton actions)
  // can be told apart from an actual navigation to a different record.
  // Only the latter should reset to the loading spinner below -- swapping
  // it in for a same-record refresh unmounted the ScrollArea and remounted
  // a fresh one once data landed, snapping the user's scroll position back
  // to the top on every poll tick even though nothing they were looking at
  // had moved.
  const loadedForRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const key = `${view.key}:${handle}`;
    const isNewRecord = loadedForRef.current !== key;
    if (isNewRecord) {
      // Stale-while-revalidate: if this record was fetched before (e.g. the
      // user navigated away and back), repaint that last-known detail right
      // away instead of the loading spinner -- the fetch below still runs
      // regardless and silently replaces it once fresh data lands, so this
      // only changes what's on screen for the gap between mount and fetch,
      // never the final result.
      const cached = getCachedObjectDetail(view, handle);
      setState(cached ? { status: "ready", detail: cached } : { status: "loading" });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      (async () => {
        try {
          const token = await getToken();
          try {
            const detail = await fetchObjectExtended(token, view, handle, controller.signal);
            if (!cancelled) {
              loadedForRef.current = key;
              setCachedObjectDetail(view, handle, detail);
              setState({ status: "ready", detail });
            }
          } catch (err: any) {
            // AbortError means a later effect run superseded this one --
            // that run's own catch (or success) already owns `state`, not
            // this one.
            if (cancelled || err.name === "AbortError") return;
            // The extended fetch failed (often a broken reference
            // elsewhere in the tree -- see LoadState's own doc comment) --
            // fall back to the plain object so the error view below can
            // still offer Edit/Delete. A `null` here means this record
            // itself is gone, not merely un-extendable; either way
            // there's nothing more to try.
            let plain: ObjectDetail | null = null;
            try {
              plain = (await fetchPlainObject(token, view, handle)) as ObjectDetail;
            } catch (plainErr: any) {
              if (plainErr?.status === 404) {
                if (!cancelled) setState({ status: "gone" });
                return;
              }
              // otherwise leave plain as null
            }
            if (!cancelled) setState({ status: "error", message: err.message ?? String(err), plain });
          }
        } catch (err: any) {
          if (!cancelled && err.name !== "AbortError") setState({ status: "error", message: err.message ?? String(err), plain: null });
        }
      })();
    }, SELECTION_FETCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [view, handle, revision, refetchNonce, topicsActivitySignal, nameFormat]);

  if (state.status === "loading") {
    return (
      <Group p="md">
        <Loader size="sm" />
      </Group>
    );
  }
  if (state.status === "gone") {
    return (
      <Text size="sm" c="dimmed" p="md">
        {t("This item has been deleted.")}
      </Text>
    );
  }
  if (state.status === "error") {
    return (
      <Stack gap="md" p="md">
        <Alert color="red" title={t("Couldn't load {list}").replace("{list}", t(view.label))}>
          {state.message}
        </Alert>
        {/* Best-effort recovery, not a second attempt at the full view:
            the plain fetch that succeeded here is the same one Edit's own
            dialog and Delete's own confirm already use, so both work
            without ever needing the extended data that failed above --
            e.g. fixing (or removing) a Place whose own enclosing-place
            link is broken, which is exactly what commonly causes this. */}
        {state.plain && (
          <>
            <Text size="sm" c="dimmed">
              {t("The record itself can still be edited or deleted -- that's often what fixes a broken reference like this.")}
            </Text>
            <Group gap="xs">
              {addButton && <AddButton view={view} draftStack={draftStack} />}
              {draftStack && <EditButton view={view} detail={state.plain} draftStack={draftStack} />}
              <DeleteButton view={view} detail={state.plain} />
            </Group>
          </>
        )}
      </Stack>
    );
  }

  const { detail } = state;
  const allSections = RELATED_CONFIG[view.key] ?? [];
  // Viewer mode shows the parts most people come for, the rest on request.
  const few = viewMode === "simple" ? simpleSections(view.key) : undefined;
  const simple = few !== undefined && moreFor !== handle;
  const sections = simple ? few : allSections;
  // A Source tagged Article or Blog is read and edited as an article as well.
  const articleSource = view.key === "blog" || (view.key === "source" && isArticleSource(detail));

  // A person's or couple's life in a few sentences: first in Viewer mode, else
  // above the first section.
  const Brief = view.key === "person" ? LifeInBrief : view.key === "family" ? FamilyInBrief : null;
  const brief = Brief && actions && <Brief key={`brief-${detail.handle}`} detail={detail} onNavigate={onNavigate} />;
  // Always below the paragraph.
  const readAbout = (view.key === "person" || view.key === "family") && <ReadAbout key={`read-${detail.handle}`} detail={detail} onNavigate={onNavigate} />;

  const body = (
    <Stack gap="md" p="md">
      {/* The header's action slot, above the title rather than beside it:
          things that act on the record itself (edit it, delete it, start a
          message about it) rather than ways of looking at it. Its own row
          -- rather than the old side-by-side Group -- is what lets a
          multi-select mount (SelectionMergeView/SelectionBulkView) swap
          this whole row out for Merge/bulk Delete+Tag without disturbing
          the title's own layout, and gives the buttons room to wrap on
          narrow panes without crowding the title. Omitted entirely when
          `actions` is false (see RelatedPanelProps' doc comment). */}
      {actions && (
        <Group gap="xs" wrap="wrap" justify="flex-end">
          {addButton && <AddButton view={view} draftStack={draftStack} />}
          {view.key === "topics" && (
            <EditTopicButton detail={detail} onSaved={() => setRefetchNonce((n) => n + 1)} />
          )}
          {view.key === "media" && !simple && canChangeData() && (
            <Tooltip label={t("A new Evidence Board, with a few questions that turn this file into records that cite it.")} multiline w={260} withArrow>
              <Button size="xs" variant="default" onClick={() => startLeadFromMedia(detail.handle)}>
                {t("Got a lead?")}
              </Button>
            </Tooltip>
          )}
          {view.key === "casefile" && (
            <Button size="xs" component="a" href={formatHash({ viewKey: BOARD_KEY, handle: detail.handle })}>
              {t("Open Evidence Board")}
            </Button>
          )}
          {draftStack && (
            // An article is a Source: its own Edit (below the title) opens the
            // article editor, and this opens the standard Source editor.
            <EditButton
              view={view.key === "blog" ? SOURCE_VIEW : view}
              detail={detail}
              draftStack={draftStack}
              label={articleSource ? t("Edit as a source") : undefined}
            />
          )}
          {!simple && draftStack && <DuplicateButton view={view} detail={detail} draftStack={draftStack} />}
          {view.key === "media" && <MediaEditButton detail={detail} onSaved={() => setRefetchNonce((n) => n + 1)} />}
          {view.key === "media" && !simple && (
            <>
              <MediaKmlEditButton detail={detail} onSaved={() => setRefetchNonce((n) => n + 1)} />
              <MakeOverlayButton detail={detail} onSaved={() => setRefetchNonce((n) => n + 1)} />
              <MediaGrampletEditButton detail={detail} onSaved={() => setRefetchNonce((n) => n + 1)} />
            </>
          )}
          {!simple && <FilterByRelativesButton view={view} handles={[detail.handle]} />}
          {!simple && <DeleteButton view={view} detail={detail} />}
          <DiscussButton view={view} detail={detail} onAttached={() => setRefetchNonce((n) => n + 1)} />
        </Group>
      )}
      {belowActions}
      <PanelHeader view={view} detail={detail} onNavigate={onNavigate} gallery={gallery} />
      {/* Directly under the title, not up in the header slot above: these
          are ways of *viewing* this record rather than actions on it --
          on their own row and at full size they read as an offer, which a
          compact icon tucked into a corner shared with the record's own
          controls did not. Every synthetic "view over another table's
          rows" type (Media/Output's own file, a Discussion's floating chat
          window, a Story's presentation, a Blog post's own reading
          presentation) puts its "View" trigger here, and its Download
          beside it, in the same spot, so they all read as the same
          kind of control rather than each living wherever its own feature
          happened to land historically (confirmed inconsistent live: a
          Discussion's used to sit down past DetailFields, grouped with its
          link-management controls instead). */}
      <VisualButtons view={view} detail={detail} />
      {(view.key === "media" || view.key === "generated") && (
        <MediaViewButton detail={detail} withDownload={view.key === "media"}>
          {view.key === "media" && <IdentifyPeopleButton key={detail.handle} detail={detail} />}
          {view.key === "media" && <MediaMapButton detail={detail} />}
          {view.key === "generated" && <GeneratedItemActions detail={detail} />}
        </MediaViewButton>
      )}
      {view.key === "topics" && (
        <Group gap="xs">
          <ViewButton label={t("View")} onClick={() => openTopicWindow(detail.handle)} />
        </Group>
      )}
      {view.key === "story" && <StoryActions detail={detail} />}
      {articleSource && <BlogActions detail={detail} onNavigate={onNavigate} />}
      {/* First in Viewer mode, also when "Show more" brings back the rest. */}
      {few && brief}
      {view.key === "person" && simple && actions && <HowRelated handle={detail.handle} revision={revision} />}
      {few && readAbout}
      {!simple && <HistoryButton view={view} detail={detail} />}
      {!simple && <DetailFields type={view.key} detail={detail} />}
      {view.key === "media" && <MediaMissingNotice detail={detail} />}
      {/* A Topic's body is bespoke, not SECTION_COMPONENTS-driven (see
          RELATED_CONFIG.topics' own doc comment): the actual chat thread
          lives in a FloatingTopicWindow instead (opened via the "View"
          trigger above, or from DiscussButton/NotesSection elsewhere)
          rather than inline in this shared pane -- a live conversation
          wants to stay open across navigation, which this pane's own
          selection-driven lifetime can't offer. This page is for managing
          the topic itself: its title/description (the header above), and
          the "+ link an object" control plus the linked-objects list those
          links produce. */}
      {view.key === "topics" && (
        <>
          <LinkObjectControl topicHandle={detail.handle} onLinked={() => setRefetchNonce((n) => n + 1)} />
          <TopicLinksSection collapsible detail={detail} onNavigate={onNavigate} onRefetch={() => setRefetchNonce((n) => n + 1)} />
        </>
      )}
      {view.key === "casefile" && <CaseFileSection detail={detail} onNavigate={onNavigate} />}
      <SimplePageContext.Provider value={simple}>
      {sections.map((section, i) => {
        const Section = SECTION_COMPONENTS[section];
        return (
          <Fragment key={section}>
            {i === 0 && !few && brief}
            {i === 0 && !few && readAbout}
            <Section
              type={view.key}
              view={view}
              detail={detail}
              onNavigate={onNavigate}
              onViewGallery={onViewGallery}
              onRefetch={() => setRefetchNonce((n) => n + 1)}
            />
          </Fragment>
        );
      })}
      </SimplePageContext.Provider>
      {few && (
        <Anchor component="button" type="button" size="sm" ta="left" onClick={() => setMoreFor(simple ? handle : null)}>
          {simple ? t("Show more") : t("Show less")}
        </Anchor>
      )}
    </Stack>
  );

  return flow ? body : <ScrollArea h="100%" type="auto">{body}</ScrollArea>;
}
