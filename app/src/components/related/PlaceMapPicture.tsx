// The map picture at the top of a place's Related pane. For a place with
// places inside it that have coordinates, the pin map of those places
// (PinMapPicture.tsx), with the place's own spot as a ring. Otherwise the
// same still picture an Evidence Board place card shows (MapPicture.tsx),
// zoomed for the place's type (placeZoom.ts), with its pin and the map
// credit; a place without coordinates is shown in the middle of its map
// overlays. Clicking either opens the place in Maps. Nothing shows for a
// place with neither, or while the picture is being drawn, or when it
// can't be (offline, no WebGL).
import { Tooltip, UnstyledButton } from "@mantine/core";
import { formatHash } from "../../hash";
import { usePlaceOverlays } from "../../hooks/usePlaceOverlays";
import { useViewStore } from "../../hooks/useViewStore";
import { t } from "../../i18n/i18n";
import { placeChildren } from "../../store/placeNodes";
import { getViewStore } from "../../store/registry";
import { parseCoords } from "../../store/visualData";
import { placeZoom } from "../../store/placeZoom";
import { MapPicture, usePlaceMapPicture } from "../MapPicture";
import { PinMapPicture } from "../PinMapPicture";
import { SNAPSHOT_H, SNAPSHOT_W } from "../placeMapSnapshot";

const MAX_WIDTH = SNAPSHOT_W * 1.5;

export function PlaceMapPicture({ handle, lat, long, placeType }: { handle: string; lat: unknown; long: unknown; placeType: unknown }) {
  const coords = parseCoords(typeof lat === "string" ? lat : "", typeof long === "string" ? long : "");
  // Re-read when the Places cache changes (placeChildren caches per change).
  useViewStore("place");
  const inside = placeChildren(getViewStore("place"), handle);
  const pinMap = inside.some((p) => p.coords);
  // Drawn before any waiting tile pictures: it's the one being looked at.
  const overlays = usePlaceOverlays(handle);
  const url = usePlaceMapPicture(pinMap ? null : coords, placeZoom(placeType), "high", pinMap ? [] : overlays);
  if (pinMap) return <PinMapPicture handle={handle} places={inside} own={coords} maxWidth={MAX_WIDTH} />;
  if (!url) return null;
  return (
    <Tooltip label={t("Open in Maps")} withArrow>
      <UnstyledButton
        component="a"
        href={formatHash({ viewKey: "map", subject: { type: "place", handle } })}
        style={{ display: "block", maxWidth: MAX_WIDTH }}
      >
        <MapPicture
          url={url}
          style={{ aspectRatio: `${SNAPSHOT_W} / ${SNAPSHOT_H}`, borderRadius: "var(--mantine-radius-md)", border: "1px solid var(--mantine-color-default-border)" }}
        />
      </UnstyledButton>
    </Tooltip>
  );
}
