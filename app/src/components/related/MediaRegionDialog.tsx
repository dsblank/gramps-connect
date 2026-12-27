import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Group, Loader, Modal, Text } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { fetchAuthedBlobUrl } from "../../store/authedFetch";
import { clampPct } from "../../store/mediaCrop";
import { t } from "../../i18n/i18n";
import { RegionBox, useRegionDrag } from "./RegionEditor";

function filePath(handle: string): string {
  return `/api/media/${encodeURIComponent(handle)}/file`;
}

/** A MediaRef's own crop region editor (RefMeta.rect) -- draw a new
 * selection by dragging on the image, or move/resize an existing one.
 * Deliberately not built on ImageLightbox.tsx: that component's pointer
 * handling is for panning/pinch-zooming the whole image, which would fight
 * a draw/move/resize gesture over the same pointer events, so this shows
 * the original file (same `/file` + fetchAuthedBlobUrl blob-URL approach,
 * one image on screen at a time -- see authedFetch.ts's own doc comment)
 * at a fixed fit-to-modal scale instead. The box itself is RegionEditor.tsx,
 * which ImageLightbox.tsx uses too while it isn't panning.
 *
 * All coordinates are percent of the *rendered* image (0-100) -- matches
 * gramps-web-api's crop_image(), which interprets a MediaRef's rect the
 * same way against the EXIF-oriented display image a plain <img> already
 * shows, so no orientation math is needed here. */
export function MediaRegionDialog({ opened, onClose, handle, initialRect, onSave, title, hint, saveLabel, saveIcon, clearLabel }: {
  opened: boolean;
  onClose: () => void;
  handle: string;
  initialRect?: number[] | null;
  onSave: (rect: number[] | null) => void | Promise<void>;
  /** Wording for other uses (the Evidence Board's face marking); the
   * defaults are the Media section's. */
  title?: string;
  hint?: string;
  saveLabel?: string;
  saveIcon?: ReactNode;
  clearLabel?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [rect, setRect] = useState<number[] | null>(null);
  const [saving, setSaving] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const drag = useRegionDrag({ rect, setRect, image: wrapRef, surface: wrapRef });

  useEffect(() => {
    if (!opened) return;
    setRect(initialRect && initialRect.length === 4 ? initialRect : null);
    let cancelled = false;
    let objectUrl: string | null = null;
    (async () => {
      try {
        const token = await getToken();
        const url = await fetchAuthedBlobUrl(filePath(handle), token);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
      } catch (err) {
        console.error("[media-region] failed to load image", err);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setSrc(null);
    };
  }, [opened, handle, initialRect]);

  async function save(value: number[] | null) {
    setSaving(true);
    try {
      await onSave(value);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} size="xl" title={title ?? t("Select region")}>
      {hint && <Text size="sm" c="dimmed" mb="sm">{hint}</Text>}
      {!src ? (
        <Loader />
      ) : (
        <div
          ref={wrapRef}
          onPointerDown={drag.onPointerDown}
          onPointerMove={drag.onPointerMove}
          onPointerUp={drag.onPointerUp}
          onPointerCancel={drag.onPointerUp}
          style={{
            position: "relative", display: "inline-block", lineHeight: 0,
            touchAction: "none", cursor: "crosshair", maxWidth: "100%", overflow: "hidden",
          }}
        >
          <img
            src={src} alt="" draggable={false}
            style={{ display: "block", maxWidth: "100%", maxHeight: "70vh", userSelect: "none" }}
          />
          {rect && (
            <RegionBox rect={rect} onCornerDown={drag.onCornerDown} />
          )}
        </div>
      )}
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
        {rect && (
          <Button variant="default" onClick={() => save(null)} loading={saving}>{clearLabel ?? t("Clear region")}</Button>
        )}
        <Button onClick={() => save(rect ? rect.map(clampPct) : null)} loading={saving} disabled={!rect} rightSection={saveIcon}>
          {saveLabel ?? t("Save")}
        </Button>
      </Group>
    </Modal>
  );
}
