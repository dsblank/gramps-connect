// A record's images to read beside a form: zoom, drag to move around, and
// Previous/Next when there's more than one. Fills whatever holds it. Plainer
// than ImageLightbox.tsx, which takes the whole screen and marks people.
import { useEffect, useRef, useState } from "react";
import { ActionIcon, Alert, Box, Group, Loader, Text } from "@mantine/core";
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchContentRef } from "react-zoom-pan-pinch";
import { getToken } from "../../auth/auth";
import { t } from "../../i18n/i18n";
import { fetchViewableImage } from "../../store/viewableImage";

const MAX_SCALE = 8;
const DOUBLE_CLICK_SCALE = 2.5;
const BUTTON_FACTOR = 1.5;

export function ImagePane({ handles }: {
  /** Media handles, as from lightboxHandles(). At least one. */
  handles: string[];
}) {
  // A record can hold the same image twice, with different regions.
  const images = [...new Set(handles)];
  const [position, setPosition] = useState(0);
  const handle = images[position] ?? images[0];
  const [src, setSrc] = useState<string | null>(null);
  /** Why there's nothing to show ("" when the browser doesn't say). */
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const frame = useRef<HTMLDivElement>(null);
  const zoom = useRef<ReactZoomPanPinchContentRef>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    const controller = new AbortController();
    (async () => {
      try {
        const image = await fetchViewableImage(handle, await getToken(), controller.signal);
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(image.blob);
        setSrc(objectUrl);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setSrc(null);
      setError(null);
      setScale(1);
    };
  }, [handle]);

  const step = (by: number) => setPosition((now) => (now + by + images.length) % images.length);
  function zoomBy(factor: number) {
    const box = frame.current?.getBoundingClientRect();
    if (!box || !zoom.current) return;
    const to = Math.min(MAX_SCALE, scale * factor);
    if (to <= 1.001) zoom.current.resetTransform(200);
    else zoom.current.zoomToPoint(to, box.left + box.width / 2, box.top + box.height / 2, 200);
  }
  const button = (label: string, glyph: string, onClick: () => void, disabled = false) => (
    <ActionIcon variant="default" size="sm" onClick={onClick} disabled={disabled} aria-label={label} title={label}>{glyph}</ActionIcon>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%", height: "100%" }}>
      {/* A size container, so the image can be fitted to it (cqw/cqh). */}
      <Box ref={frame} bg="var(--mantine-color-default-hover)" style={{ position: "relative", flex: 1, minHeight: 0, overflow: "hidden", borderRadius: 4, containerType: "size" }}>
        {error !== null ? <Alert color="red" title={t("Couldn't load this file")} m="sm">{error}</Alert> : !src ? (
          <Loader size="sm" style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />
        ) : (
          <TransformWrapper
            ref={zoom}
            key={src}
            minScale={1}
            maxScale={MAX_SCALE}
            centerOnInit
            centerZoomedOut
            doubleClick={{ disabled: true }}
            onTransform={(_ref, state) => setScale(state.scale)}
          >
            {(controls) => (
              <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }}>
                <img
                  src={src}
                  alt=""
                  draggable={false}
                  onDoubleClick={(e) => {
                    if (controls.state.scale > 1) controls.resetTransform(200);
                    else controls.zoomToPoint(DOUBLE_CLICK_SCALE, e.clientX, e.clientY, 200);
                  }}
                  onError={() => {
                    setSrc(null);
                    setError("");
                  }}
                  style={{ display: "block", maxWidth: "100cqw", maxHeight: "100cqh", userSelect: "none", cursor: scale > 1 ? "grab" : "zoom-in" }}
                />
              </TransformComponent>
            )}
          </TransformWrapper>
        )}
      </Box>
      <Group gap={6} justify="center">
        {images.length > 1 && (
          <>
            {button(t("Previous"), "‹", () => step(-1))}
            <Text size="xs" aria-live="polite">{position + 1} / {images.length}</Text>
            {button(t("Next"), "›", () => step(1))}
          </>
        )}
        {button(t("Zoom out"), "−", () => zoomBy(1 / BUTTON_FACTOR), !src || scale <= 1.001)}
        {button(t("Zoom in"), "+", () => zoomBy(BUTTON_FACTOR), !src || scale >= MAX_SCALE - 0.001)}
      </Group>
    </div>
  );
}
