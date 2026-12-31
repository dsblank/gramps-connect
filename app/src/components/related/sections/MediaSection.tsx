import { useState } from "react";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { zipRefs } from "../../../store/objectDetail";
import { notifications } from "@mantine/notifications";
import { Text } from "@mantine/core";
import { attachRefListEntries, detachRefListEntry, moveRefListEntry, patchRefListEntry } from "../../../store/refListApi";
import { SortableList, useOptimisticOrder } from "../../SortableList";
import { addedFilesTitle, openFilePicker, uploadMediaFiles } from "../../../store/addMedia";
import { getViewStore } from "../../../store/registry";
import { MEDIA_VIEW } from "../../../store/views";
import { isOverlay } from "../../../store/mapOverlays";
import { useOverlayTagHandle } from "../../../hooks/useOverlayTagHandle";
import { AttachControl } from "../AttachControl";
import { MediaRegionDialog } from "../MediaRegionDialog";
import { MediaThumbnail } from "../MediaThumbnail";
import { lightboxHandles } from "../mediaPreviewKind";
import { summaryLine } from "../summary";
import { useSection } from "../useSection";
import { SectionShell, RefRow } from "./shared";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

import { thisOne, fromThis } from "../../../i18n/typePhrases";
/** MediaBase.media_list -- under a "Media" SectionShell like every other
 * section. Attach/detach here (AttachControl.tsx, refListApi.ts) is a
 * quicker path to media_list than the edit dialog's own Media field, not
 * the only one -- same live-attach shape as Notes/Citations/Tags,
 * unconditional on type since every type that ever renders this section
 * (person/family/event/place/source/citation) is a real editable type;
 * Media/generated objects don't carry a media_list of their own, so this
 * section never renders for them regardless.
 *
 * The ✂ button (image refs only, permission-gated) opens
 * MediaRegionDialog.tsx to set this MediaRef's own crop rect -- the only
 * place in the app that can, since BacklinksSection.tsx's generic backlinks
 * (the Media object's own "Referenced by" list) carry no per-item ref
 * metadata to read or write. patchRefListEntry (refListApi.ts) already
 * generalizes to media_list's ref-struct shape with no changes needed.
 *
 * Order matters: the first entry is the record's own picture (its
 * thumbnail, a blog post's header image), so with more than one row each
 * can be dragged by its grip (SortableList.tsx). Each drop is one PUT
 * (moveRefListEntry), so one undoable transaction, and keeps the whole
 * MediaRef (region, citations) rather than detaching and re-attaching.
 * Rows carry their real media_list index since a place's overlays are
 * filtered out of the visible list. */
export function MediaSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(view.key, "media");
  // A Place's own KML overlays get their own dedicated MapOverlaysSection.tsx
  // instead -- filtered out here so a place's attached map overlay doesn't
  // also show up a second time in this plain gallery (where it'd render as
  // a broken/generic thumbnail anyway, since a KML file isn't an image).
  // Every other type that carries a media_list has no such section, so this
  // filter is a no-op for them.
  // A place's overlays have their own section (MapOverlaysSection.tsx);
  // the map files they were made from stay here, as ordinary media.
  const overlayTag = useOverlayTagHandle() ?? null;
  const savedRows = zipRefs<{ mime?: string; tag_list?: string[] }>(detail.media_list, detail.extended?.media)
    .map((row, index) => ({ ...row, index }))
    .filter(({ target }) => view.key !== "place" || !isOverlay(target, overlayTag));
  const order = useOptimisticOrder(savedRows, detail);
  const rows = order.rows;
  const photos = lightboxHandles(rows.map(({ ref, target }) => ({ handle: ref.ref, mime: target?.mime })));
  const canAttach = hasPermissions("EditObject");
  const [moving, setMoving] = useState(false);
  const [regionTarget, setRegionTarget] = useState<{ handle: string; rect?: number[] | null } | null>(null);
  if (rows.length === 0 && !canAttach) return null;

  async function handleRemove(handle: string, target: { mime?: string } | undefined) {
    const summary = summaryLine("media", target) || thisOne("media");
    if (!(await confirmDialog(t("Remove {item} {from}? This does not delete the media item itself.").replace("{item}", summary).replace("{from}", fromThis(view.key))))) return;
    const token = await getToken();
    await detachRefListEntry(token, view, detail.handle, "media_list", handle);
    onRefetch?.();
  }

  // `from`/`to` are positions in the visible list; the PUT moves by real
  // media_list index (hidden overlays sit between). Moving onto row j's
  // real index lands right after it going down, right before it going up
  // -- the same visible result as the drop.
  async function handleMove(from: number, to: number) {
    if (moving) return;
    const realFrom = rows[from].index;
    const realTo = rows[to].index;
    const handle = rows[from].ref.ref;
    order.move(from, to);
    setMoving(true);
    try {
      const token = await getToken();
      await moveRefListEntry(token, view, detail.handle, "media_list", realFrom, realTo, handle);
      onRefetch?.();
    } catch (err) {
      order.revert();
      notifications.show({
        color: "red",
        title: t("Couldn't change the order of the media"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setMoving(false);
    }
  }

  async function handleSaveRegion(handle: string, rect: number[] | null) {
    const token = await getToken();
    await patchRefListEntry(token, view, detail.handle, "media_list", handle, { rect });
    onRefetch?.();
  }

  // "+" > Upload files: each file becomes a new Media object (its own
  // upload request), then all of them are linked here in one update.
  async function uploadAndAttach(files: File[]) {
    const uploaded = await uploadMediaFiles(files);
    if (uploaded.length === 0) return;
    getViewStore("media").requeryDebounced();
    const many = uploaded.length > 1;
    try {
      const token = await getToken();
      await attachRefListEntries(
        token, view, detail.handle, "media_list", uploaded.map((ref) => ({ _class: "MediaRef", ref })),
      );
      notifications.show({ color: "green", title: addedFilesTitle(uploaded.length), message: t("Added here and to the Media list") });
    } catch (err: any) {
      notifications.show({
        color: "red",
        autoClose: false,
        title: many
          ? t("{count} files uploaded, but couldn't add them here").replace("{count}", String(uploaded.length))
          : t("File uploaded, but couldn't add it here"),
        message: `${err.message ?? String(err)}. ${t("Find it in the Media list and use + to add it here.")}`,
      });
    }
    added();
  }

  function added() {
    section.show();
    onRefetch?.();
  }

  return (
    <SectionShell
      {...section.shell(rows.length)}
      label={t("Media")}
      action={canAttach && (
        <AttachControl
          targetView={view}
          targetHandle={detail.handle}
          pickerView={MEDIA_VIEW}
          listField="media_list"
          buildEntry={(handle) => ({ _class: "MediaRef", ref: handle })}
          itemLabel="media"
          createLabel="media"
          createButtonLabel={t("Upload files")}
          onCreateNew={hasPermissions("AddObject") ? () => openFilePicker((files) => void uploadAndAttach(files)) : undefined}
          onAttached={added}
        />
      )}
    >
      <SortableList
        keys={rows.map((row) => row.ref.ref)}
        onMove={handleMove}
        disabled={!canAttach}
        gap="var(--mantine-spacing-sm)"
        renderItem={(i, grip) => {
          const { ref, target } = rows[i];
          return (
            <RefRow
              type="media"
              handle={ref.ref}
              obj={target}
              refMeta={ref}
              refOwner={{ type: view.key, handle: detail.handle, listField: "media_list", ref: ref.ref }}
              grip={grip}
              thumbnail={<MediaThumbnail handle={ref.ref} mime={target?.mime} size={40} rect={ref.rect} zoomable gallery={photos} />}
              onNavigate={(type, handle, refMeta, refOwner) => onNavigate(type, handle, refMeta, refOwner, photos)}
              onEditRegion={canAttach && target?.mime?.startsWith("image/")
                ? () => setRegionTarget({ handle: ref.ref, rect: ref.rect })
                : undefined}
              onRemove={canAttach ? () => handleRemove(ref.ref, target) : undefined}
            />
          );
        }}
      />
      {rows.length > 1 && canAttach && (
        <Text size="xs" c="dimmed">
          {t("The first one is the picture shown for this record.")}
        </Text>
      )}
      {regionTarget && (
        <MediaRegionDialog
          opened
          handle={regionTarget.handle}
          initialRect={regionTarget.rect}
          onClose={() => setRegionTarget(null)}
          onSave={(rect) => handleSaveRegion(regionTarget.handle, rect)}
        />
      )}
    </SectionShell>
  );
}
