// The map picture at the top of a place's Related pane: the same still
// picture an Evidence Board place card shows (placeMapSnapshot.ts), zoomed
// for the place's type (placeZoom.ts), with the same pin and map credit.
// Clicking it opens the place in Maps.
// Nothing shows for a place without coordinates, or while the picture is
// being drawn, or when it can't be (offline, no WebGL).
import { useEffect, useState } from "react";
import { Tooltip, UnstyledButton, useComputedColorScheme } from "@mantine/core";
import { formatHash } from "../../hash";
import { t } from "../../i18n/i18n";
import { parseCoords } from "../../store/visualData";
import { placeZoom } from "../../store/placeZoom";
import { placeMapSnapshot, SNAPSHOT_H, SNAPSHOT_W } from "../placeMapSnapshot";

export function PlaceMapPicture({ handle, lat, long, placeType }: { handle: string; lat: unknown; long: unknown; placeType: unknown }) {
  const dark = useComputedColorScheme("light") === "dark";
  const coords = parseCoords(typeof lat === "string" ? lat : "", typeof long === "string" ? long : "");
  const zoom = placeZoom(placeType);
  const key = coords ? `${coords[0]},${coords[1]},${zoom},${dark}` : "";
  const [picture, setPicture] = useState<{ key: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!coords) return;
    let cancelled = false;
    placeMapSnapshot(coords[0], coords[1], dark, zoom).then((url) => {
      if (!cancelled) setPicture({ key, url });
    });
    return () => {
      cancelled = true;
    };
    // `key` covers coords, zoom and the colour scheme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // A picture for the place shown before is never shown for this one.
  const url = picture?.key === key ? picture.url : null;
  if (!coords || !url) return null;
  // The pin's tip at the picture's centre, where the place is.
  const cx = SNAPSHOT_W / 2;
  const cy = SNAPSHOT_H / 2;
  return (
    <Tooltip label={t("Open in Maps")} withArrow>
      <UnstyledButton
        component="a"
        href={formatHash({ viewKey: "map", subject: { type: "place", handle } })}
        style={{ display: "block", position: "relative", maxWidth: SNAPSHOT_W * 1.5, borderRadius: "var(--mantine-radius-md)", border: "1px solid var(--mantine-color-default-border)", overflow: "hidden" }}
      >
        <img
          src={url}
          alt={t("Map")}
          style={{ display: "block", width: "100%", aspectRatio: `${SNAPSHOT_W} / ${SNAPSHOT_H}`, objectFit: "cover" }}
        />
        {/* The pin and credit, drawn over the picture as on a board card
            (corkboardSkin.tsx), in the picture's own units so they scale
            with it. The pin's colour matches the board sidebar's live map
            (PlaceMiniMap.tsx). */}
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${SNAPSHOT_W} ${SNAPSHOT_H}`}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
        >
          <path
            d={`M${cx} ${cy}c-5 -6 -8 -10 -8 -14a8 8 0 0 1 16 0c0 4 -3 8 -8 14z`}
            fill="#c0392b"
            stroke="#fff"
            strokeWidth={1.2}
          />
          <circle cx={cx} cy={cy - 14} r={2.6} fill="#fff" />
          <text
            x={SNAPSHOT_W - 3}
            y={SNAPSHOT_H - 3}
            textAnchor="end"
            style={{ font: "7px system-ui, sans-serif", fill: "#333", paintOrder: "stroke", stroke: "rgba(255, 255, 255, 0.8)", strokeWidth: 2 }}
          >
            © OpenStreetMap
          </text>
        </svg>
      </UnstyledButton>
    </Tooltip>
  );
}
