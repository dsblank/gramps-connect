import { Alert, Divider, ScrollArea, Stack, Text } from "@mantine/core";
import { VIEWS } from "../store/views";
import type { RefMeta } from "../store/objectDetail";
import { RelatedPanel } from "./RelatedPanel";
import { RefMetaRow } from "./related/RefBadges";
import { MediaGallery } from "./related/MediaGallery";
import { RefOwnSection } from "./related/RefOwnSection";
import type { GalleryItem, OnNavigate, RefOwner } from "./related/types";
import type { UseDraftStack } from "../store/draftStack";
import { t } from "../i18n/i18n";

export type SubSelection =
  /** `refOwner`: set when the reference itself has citations and notes of
   * its own (see RefOwnSection.tsx). */
  | { kind: "object"; type: string; handle: string; refMeta?: RefMeta; refOwner?: RefOwner; gallery?: string[] }
  | { kind: "gallery"; items: GalleryItem[]; label: string };

interface ReferenceDetailProps {
  subSelection: SubSelection | null;
  /** Promotes to a real view switch (location.hash) -- wired by AsideSplit,
   * the one place that decides what "navigate" means for each pane. */
  onPromote: OnNavigate;
  /** Passed straight through to whichever body this renders -- see
   * RelatedPanel's `flow`. */
  flow?: boolean;
  /** Passed straight through to the nested RelatedPanel -- see its own
   * `draftStack` doc comment. */
  draftStack?: UseDraftStack;
  /** Called after the relationship block changes the link it shows, so
   * the pane above (which lists that link) can refresh. */
  onRefChanged?: () => void;
}

/** The lower-right pane: whatever was clicked in the upper pane's
 * RelatedPanel -- either a single object's own reference detail (its
 * metadata plus its own RelatedPanel, reused unchanged) or, from
 * MediaSection's "view gallery" link, a grid of every photo attached to a
 * record too large to expand inline (see MediaSection's doc comment). */
export function ReferenceDetail({ subSelection, onPromote, flow, draftStack, onRefChanged }: ReferenceDetailProps) {
  if (!subSelection) {
    return (
      <Stack p="md">
        <Text c="dimmed" size="md">{t("Select a related item above to see its details.")}</Text>
      </Stack>
    );
  }

  if (subSelection.kind === "gallery") {
    return (
      <MediaGallery
        items={subSelection.items}
        label={subSelection.label}
        onPromote={(type, handle) => onPromote(type, handle)}
        flow={flow}
      />
    );
  }

  const { type, handle, refMeta, refOwner, gallery } = subSelection;
  const view = VIEWS.find((v) => v.key === type);
  if (!view) {
    return (
      <Alert color="red" m="md">
        {t('Unknown object type "{type}".').replace("{type}", type)}
      </Alert>
    );
  }

  // The reference block and the record scroll together as one page: a
  // block with many citations would otherwise squeeze the record into a
  // sliver with a second scrollbar of its own (see RelatedPanel's `flow`).
  const body = (
    <Stack gap={0}>
      {refOwner ? (
        <>
          <Stack gap={4} p="md" pb="sm">
            <RefOwnSection key={`${refOwner.handle}:${refOwner.ref}`} owner={refOwner} refMeta={refMeta} gallery={gallery} onNavigate={onPromote} onChanged={onRefChanged} />
          </Stack>
          <Divider />
        </>
      ) : refMeta && (
        <>
          <Stack gap={4} p="md" pb="sm">
            <RefMetaRow refMeta={refMeta} />
          </Stack>
          <Divider />
        </>
      )}
      {/* No live-sync revision source for a sub-selected type outside the
          main table's own ViewStore -- refetches on (type, handle) change
          only, not on a background live-sync patch to this specific
          record. Acceptable for now; the main pane's own ViewStore-driven
          revision already covers the common case.
          No onViewGallery here -- see RelatedPanelProps' doc comment on
          why the bottom pane's own Media sections fall back to a plain
          count instead. */}
      <RelatedPanel
        view={view} handle={handle} draftStack={draftStack} revision={0} onNavigate={onPromote} gallery={gallery} flow addButton={false}
      />
    </Stack>
  );
  return flow ? body : <ScrollArea h="100%" type="auto">{body}</ScrollArea>;
}
