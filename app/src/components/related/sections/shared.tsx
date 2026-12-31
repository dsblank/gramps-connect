// Building blocks every section (generic or type-specific) is built from --
// keeping these in one place is what makes "add a private-flag badge
// everywhere" or "fix how a row's click target works" a one-file change
// instead of an 18-file one.
import { useSimplePage } from "../SimplePageContext";
import type { ReactNode } from "react";
import { Anchor, Box, Group, Image, Stack, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { CardButton } from "../../CardButton";
import { CircleGlyphButton } from "../../CircleGlyphButton";
import { VIEWS } from "../../../store/views";
import { summaryLine } from "../summary";
import { RefMetaRow } from "../RefBadges";
import { isCurrentPage, useCurrentPage } from "../CurrentPageContext";
import type { RefMeta } from "../../../store/objectDetail";
import type { OnNavigate, RefOwner } from "../types";
import { t } from "../../../i18n/i18n";

// Anchor's own "rendered as a button" styles default to a flex-centered,
// full-width control -- overridden back to plain inline text so these read
// as a name/date/title, not a wide centered button (ported from the
// original PersonDetail.tsx's LINK_STYLE). Exported since SelectionBulkView
// wants the exact same look for its own onNavigate-driven rows.
export const LINK_STYLE = { display: "inline", width: "auto", textAlign: "left" } as const;

/** A label over its children. The pane's sections pass useSection.ts's
 * `shell()`: with something to show, the label is a chevron toggle with
 * `count` after it, and the children aren't rendered at all while closed.
 * So a dialog that something on the label's row opens goes in `dialogs`,
 * not among the children. Without `onToggle` (a dialog's own sections, or
 * nothing to show) the label is plain and the children always visible.
 *
 * `action` sits on the label's own row, right after it (not right-aligned:
 * on a wide pane that would strand it far from the label it belongs to) --
 * each section's bare "+" (AttachControl.tsx & co.) goes here rather than
 * as its own "+ Add a child" trailing row inside the list, which in a
 * narrow pane cost a whole row per section, mostly empty space, and on a
 * mostly-empty record roughly doubled the pane's height. The add action's
 * wording survives as that "+"'s own tooltip/aria-label. Children are
 * optional -- a section with nothing to list and only an `action` renders
 * as just its header row, no empty body spacing under it. */
export function SectionShell({ label, action, children, dialogs, open, onToggle, count }: {
  label: string;
  action?: ReactNode;
  children?: ReactNode;
  /** Rendered whether open or closed. */
  dialogs?: ReactNode;
  /** With `onToggle`: whether the body is shown. */
  open?: boolean;
  onToggle?: () => void;
  /** Shown after a toggleable label, e.g. "Citations · 7". */
  count?: number;
}) {
  const shown = !onToggle || open;
  return (
    <div>
      <Group gap="xs" align="center" style={{ rowGap: 4 }}>
        {onToggle ? (
          <UnstyledButton onClick={onToggle} aria-expanded={!!open}>
            <Group gap={4} wrap="nowrap">
              <Text size="sm" c="dimmed" w={12} aria-hidden>{open ? "▾" : "▸"}</Text>
              <Text size="md" fw={600}>{label}</Text>
              {count != null && count > 0 && <Text size="sm" c="dimmed">· {count}</Text>}
            </Group>
          </UnstyledButton>
        ) : (
          <Text size="md" fw={600}>{label}</Text>
        )}
        {action}
      </Group>
      {shown && hasContent(children) && <Stack gap="sm" pl="md" pt={4}>{children}</Stack>}
      {dialogs}
    </div>
  );
}

/** Whether `children` would actually render anything -- false for the
 * `[]`/`false`/`null` a section produces when its list is empty and every
 * conditional child is off, so SectionShell can skip its padded body Stack
 * entirely instead of leaving a blank gap under the header. */
function hasContent(children: ReactNode): boolean {
  if (children == null || typeof children === "boolean" || children === "") return false;
  if (Array.isArray(children)) return children.some(hasContent);
  return true;
}

const TYPE_ICONS = new Map(VIEWS.map((v) => [v.key, { src: v.icon, label: v.label }]));

/** The one visual cue that a row's *target type* isn't necessarily what its
 * label looks like -- e.g. ParentsSection shows "Warner, Allen Carl" (reads
 * like a person) but the row actually navigates to the family he and the
 * viewed person's mother share, not to his own page (see ParentsSection's
 * doc comment). Reuses the same per-type icon set the sidebar already
 * shows, rather than inventing new iconography, so "family" already reads
 * as a familiar symbol by the time it shows up here. */
function TypeIcon({ type }: { type: string }) {
  const entry = TYPE_ICONS.get(type);
  if (!entry) return null;
  return (
    <Tooltip label={entry.label} position="top" withArrow openDelay={300}>
      <Image src={entry.src} alt="" w={14} h={14} style={{ opacity: 0.55, flexShrink: 0 }} />
    </Tooltip>
  );
}

/** One clickable reference row: a summary line for the target object plus
 * (when this ref carries its own metadata) the frel/mrel/role/private/
 * note-and-citation-count badges. Clicking never navigates directly --
 * always through the `onNavigate` callback RelatedPanel was given (or, for
 * a row whose target isn't really "a page to go to" -- NotesSection.tsx's
 * own Topics sub-list, which opens a FloatingTopicWindow instead --
 * `onClick`), so the same row works whether it's mounted in the top pane
 * (sets sub-selection), the bottom pane (promotes to a real view switch),
 * or bypasses navigation entirely. */
export function RefRow({ type, handle, obj, refMeta, refOwner, countTarget, onNavigate, onClick, label, details, grip, thumbnail, extra, onEdit, onEditRegion, onRemove }: {
  type: string;
  handle: string;
  obj: unknown;
  refMeta?: RefMeta;
  /** Where `refMeta` lives (see RefOwner) -- passed on with a click so the
   * Reference-detail pane can show and edit the reference's own citations
   * and notes. Set by sections whose reference has them (Children,
   * Parents). */
  refOwner?: RefOwner;
  /** Also count this record's own citations/notes in the row's
   * "2 citations, 1 note" line (EventsSection passes the event). */
  countTarget?: unknown;
  onNavigate: OnNavigate;
  /** Overrides the default `onNavigate(type, handle, refMeta)` click
   * behavior entirely -- only NotesSection.tsx's Topics sub-list uses this,
   * to open a FloatingTopicWindow instead of navigating/sub-selecting.
   * `onNavigate` is still required (RefRow's other callers all rely on it),
   * it's simply not called for a row that sets this instead. */
  onClick?: () => void;
  /** Overrides summaryLine(type, obj) -- for the rare row that needs to
   * show something other than the target's own default summary (e.g.
   * FamiliesSection showing just the *other* spouse's name rather than
   * both family members, or EventsSection adding the event's place). */
  label?: string;
  /** A dimmed line of plain text under the label, for what tells similar
   * rows apart (EventsSection's description, ParticipantsSection's
   * attributes). */
  details?: string;
  /** SortableList.tsx's drag grip, rendered first in the row -- set by
   * sections whose list order matters (Media, Children, Enclosing places). */
  grip?: ReactNode;
  /** A small preview rendered before TypeIcon -- only MediaSection passes
   * this (a MediaThumbnail, cropped to the ref's own rect when it has one);
   * every other section has nothing worth previewing inline. */
  thumbnail?: ReactNode;
  /** An extra action rendered inline right after the label, before
   * onEdit/onRemove -- e.g. ComparisonsSection's own "Compare" button, which
   * needs to sit next to the row's name rather than as a separate row below
   * it. Left unset by every other section (none of them need a per-row
   * action beyond edit/remove). */
  extra?: ReactNode;
  /** Opens RefEditDialog.tsx to edit this *reference's own* relationship
   * metadata (a ChildRef's frel/mrel, an EventRef's role, ...) -- distinct
   * from RelatedPanel's header EditButton, which edits the target object
   * itself. Only set by sections whose ref type carries editable metadata
   * (Children/Events/Participants/Associations/Repositories), already
   * permission-gated by the caller the same way onRemove is. */
  onEdit?: () => void;
  /** Opens MediaRegionDialog.tsx to set this MediaRef's own crop rect --
   * only MediaSection passes this (image refs, permission-gated the same
   * way onRemove is). Distinct from onEdit since a media reference has no
   * frel/mrel/role to edit, just this. */
  onEditRegion?: () => void;
  /** Detaches this reference from the record being viewed (not a delete of
   * the target object itself) -- only set by sections with an
   * AttachControl (Notes/Citations), already permission-gated by the
   * caller the same way AttachControl gates itself. */
  onRemove?: () => void;
}) {
  const simplePage = useSimplePage();
  const currentPage = useCurrentPage();
  const text = label ?? summaryLine(type, obj);

  return (
    <Stack gap={2}>
      <Group gap={4} wrap="nowrap">
        {grip}
        {thumbnail}
        <TypeIcon type={type} />
        {isCurrentPage(currentPage, type, handle) ? (
          // Already the record showing in the main table -- a link back to
          // it would be a pointless round trip, so it's just bold text
          // (still identifiable as "this is a reference to something",
          // just not one worth clicking) rather than a dead-end Anchor.
          <Text size="md" fw={700}>{text}</Text>
        ) : (
          <Anchor
            component="button"
            type="button"
            size="md"
            underline="hover"
            style={LINK_STYLE}
            onClick={onClick ?? (() => onNavigate(type, handle, refMeta, refOwner))}
          >
            {text}
          </Anchor>
        )}
        {extra}
        {onEdit && !simplePage && <CircleGlyphButton glyph="🔗" label={t("Edit relationship")} onClick={onEdit} size={16} />}
        {onEditRegion && !simplePage && <CircleGlyphButton glyph="✂" label={t("Select region")} onClick={onEditRegion} size={16} />}
        {onRemove && !simplePage && <CircleGlyphButton glyph="−" label={t("Remove")} onClick={onRemove} size={16} />}
      </Group>
      {details && <Text size="sm" c="dimmed">{details}</Text>}
      <RefMetaRow refMeta={refMeta} countTarget={countTarget} />
    </Stack>
  );
}

/** One family on a person's page (Parents, Families): a single button that
 * opens the family in the Reference detail pane. The people in it are plain
 * text, since a click goes to the family and not to any of them; the
 * family's own page has each of them to click. `actions` sit beside the
 * button, not in it. */
export function FamilyCard({ handle, label, members = [], refMeta, refOwner, onNavigate, onRemove, actions }: {
  handle: string;
  label: string;
  /** The children, listed under the label. */
  members?: { handle: string; label: string }[];
  refMeta?: RefMeta;
  refOwner?: RefOwner;
  onNavigate: OnNavigate;
  onRemove?: () => void;
  actions?: ReactNode;
}) {
  const simplePage = useSimplePage();
  const current = isCurrentPage(useCurrentPage(), "family", handle);
  const content = (
    <Stack gap={2}>
      <Group gap={4} wrap="nowrap">
        <TypeIcon type="family" />
        <Text size="md" fw={current ? 700 : undefined}>{label}</Text>
      </Group>
      {members.length > 0 && (
        <Stack gap={0} pl="lg">
          {members.map((m) => (
            <Group key={m.handle} gap={4} wrap="nowrap">
              <TypeIcon type="person" />
              <Text size="md">{m.label}</Text>
            </Group>
          ))}
        </Stack>
      )}
      <RefMetaRow refMeta={refMeta} />
    </Stack>
  );
  return (
    <Group gap="xs" align="center" wrap="wrap">
      {current ? (
        // Already the family showing in the main table (see RefRow).
        <Box px={10} py={6} style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-sm)" }}>{content}</Box>
      ) : (
        <CardButton onClick={() => onNavigate("family", handle, refMeta, refOwner)}>
          {content}
        </CardButton>
      )}
      {actions}
      {onRemove && !simplePage && <CircleGlyphButton glyph="−" label={t("Remove")} onClick={onRemove} size={16} />}
    </Group>
  );
}

/** Visually clusters a couple's two RefRows (father+mother, or a family's
 * own parents) into one unit -- side by side rather than the section's
 * normal one-row-per-list-item vertical stack, with a light border around
 * both, so "these two are a pair" reads at a glance instead of looking
 * like two unrelated list rows. Wraps to stacked on a narrow pane rather
 * than clipping/overflowing. */
export function PairGroup({ children }: { children: ReactNode }) {
  return (
    <Group
      gap="lg"
      align="flex-start"
      wrap="wrap"
      p={6}
      style={{
        border: "1px solid var(--mantine-color-default-border)",
        borderRadius: "var(--mantine-radius-sm)",
      }}
    >
      {children}
    </Group>
  );
}

/** Zips a plain handle-list ref field (CitationBase.citation_list,
 * NoteBase.note_list, PrimaryObject.tag_list -- none of these wrap their
 * target in a *Ref struct, just a bare handle string, so there's no
 * per-item metadata to carry) against its resolved `extended.*` array. */
export function zipHandles<T>(handles: unknown, extendedList: unknown): { handle: string; target: T }[] {
  const h = (handles as string[] | undefined) ?? [];
  const extended = (extendedList as T[] | undefined) ?? [];
  const length = Math.min(h.length, extended.length);
  const result: { handle: string; target: T }[] = [];
  for (let i = 0; i < length; i++) {
    result.push({ handle: h[i], target: extended[i] });
  }
  return result;
}
