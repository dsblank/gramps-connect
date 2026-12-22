// A Store entry's picture: small on its card, and full size when clicked.
// Both files are public static content next to the listing, so plain <img>
// loads are fine (no apiImage.ts).
import { useState } from "react";
import { ActionIcon, AspectRatio, Center, Loader, Modal, UnstyledButton } from "@mantine/core";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import { DEFAULT_CATALOG_URL, resolveCatalogAssetUrl } from "./grampletStore";
import { entryName } from "./grampletText";
import { t } from "../i18n/i18n";
import type { CatalogEntry } from "./types";

export function StoreScreenshot({ entry, onOpen }: { entry: CatalogEntry; onOpen: () => void }) {
  const [failed, setFailed] = useState(false);
  if (!entry.screenshot || failed) {
    // The same space, so the cards beside it still line up.
    return (
      <AspectRatio ratio={16 / 10} bg="var(--mantine-color-default-hover)">
        <Center>
          {entry.iconUrl && <img src={resolveCatalogAssetUrl(DEFAULT_CATALOG_URL, entry.iconUrl)} alt="" width={64} height={64} />}
        </Center>
      </AspectRatio>
    );
  }
  return (
    <UnstyledButton
      onClick={onOpen}
      aria-label={`${entryName(entry)}: ${t("View full size")}`}
      title={t("View full size")}
      style={{ display: "block", width: "100%", cursor: "zoom-in" }}
    >
      <AspectRatio ratio={16 / 10}>
        <img
          src={resolveCatalogAssetUrl(DEFAULT_CATALOG_URL, entry.screenshot.small)}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          style={{ display: "block", objectFit: "cover", objectPosition: "top" }}
        />
      </AspectRatio>
    </UnstyledButton>
  );
}

/** The full-size picture over the Store. The wheel or a pinch zooms, a click
 * beside it or Escape closes. */
export function StoreScreenshotViewer({ entry, onClose }: { entry: CatalogEntry; onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  if (!entry.screenshot) return null;
  return (
    <Modal
      opened
      onClose={onClose}
      fullScreen
      withCloseButton={false}
      styles={{ body: { height: "100vh", padding: 0 }, content: { background: "#000" } }}
    >
      <div
        onClick={(e) => {
          if ((e.target as HTMLElement).tagName !== "IMG") onClose();
        }}
        style={{ position: "relative", width: "100%", height: "100%" }}
      >
        {!loaded && <Loader color="white" style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />}
        <TransformWrapper minScale={1} maxScale={8} centerOnInit centerZoomedOut>
          <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }}>
            <img
              src={resolveCatalogAssetUrl(DEFAULT_CATALOG_URL, entry.screenshot.full)}
              alt={entryName(entry)}
              draggable={false}
              onLoad={() => setLoaded(true)}
              onError={() => setLoaded(true)}
              style={{ display: "block", maxWidth: "100vw", maxHeight: "100vh" }}
            />
          </TransformComponent>
        </TransformWrapper>
        <ActionIcon
          variant="filled" color="dark" size={36} radius="xl" onClick={onClose} aria-label={t("Close")}
          style={{ position: "absolute", top: 16, right: 16, zIndex: 3 }}
        >
          ✕
        </ActionIcon>
      </div>
    </Modal>
  );
}
