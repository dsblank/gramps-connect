// The map picture at the top of a place's Related pane: the same still
// picture an Evidence Board place card shows (MapPicture.tsx), zoomed for
// the place's type (placeZoom.ts), with its pin and the map credit.
// Clicking it opens the place in Maps. Nothing shows for a place without
// coordinates, or while the picture is being drawn, or when it can't be
// (offline, no WebGL).
import { Tooltip, UnstyledButton } from "@mantine/core";
import { formatHash } from "../../hash";
import { t } from "../../i18n/i18n";
import { parseCoords } from "../../store/visualData";
import { placeZoom } from "../../store/placeZoom";
import { MapPicture, usePlaceMapPicture } from "../MapPicture";
import { SNAPSHOT_H, SNAPSHOT_W } from "../placeMapSnapshot";

export function PlaceMapPicture({ handle, lat, long, placeType }: { handle: string; lat: unknown; long: unknown; placeType: unknown }) {
  const coords = parseCoords(typeof lat === "string" ? lat : "", typeof long === "string" ? long : "");
  // Drawn before any waiting tile pictures: it's the one being looked at.
  const url = usePlaceMapPicture(coords, placeZoom(placeType), "high");
  if (!coords || !url) return null;
  return (
    <Tooltip label={t("Open in Maps")} withArrow>
      <UnstyledButton
        component="a"
        href={formatHash({ viewKey: "map", subject: { type: "place", handle } })}
        style={{ display: "block", maxWidth: SNAPSHOT_W * 1.5 }}
      >
        <MapPicture
          url={url}
          style={{ aspectRatio: `${SNAPSHOT_W} / ${SNAPSHOT_H}`, borderRadius: "var(--mantine-radius-md)", border: "1px solid var(--mantine-color-default-border)" }}
        />
      </UnstyledButton>
    </Tooltip>
  );
}
