// A still picture of the map around a place, with a pin on the spot: a
// place's side panel (related/PlaceMapPicture.tsx) and the tiles of the
// Places tree (PlacesTree.tsx). Evidence Board cards draw the same picture
// in their own SVG (corkboardSkin.tsx). Design system: MapPicture
// (design-system/project/components/MapPicture/).
//
// The picture comes from placeMapSnapshot.ts. The pin and the map credit
// are drawn over it in the picture's own units, so they scale with it and
// stay sharp; `preserveAspectRatio="xMidYMid slice"` matches the image's
// `object-fit: cover`, so the pin stays on the spot however the picture is
// cropped.
import { useEffect, useState, type CSSProperties } from "react";
import { useComputedColorScheme } from "@mantine/core";
import { t } from "../i18n/i18n";
import { placeMapSnapshot, SNAPSHOT_H, SNAPSHOT_W, type SnapshotOptions } from "./placeMapSnapshot";

/** The pin's colour, matching the board sidebar's live map
 * (board/PlaceMiniMap.tsx). */
export const MAP_PIN_COLOR = "#c0392b";

/** The map credit the tiles' licence asks for, wherever a picture shows
 * (once per grid is enough when the tiles carry none). */
export const MAP_CREDIT = "© OpenStreetMap";

/** The picture for [lat, long] at `zoom`, or null until it's drawn (or when
 * it can't be). `coords` null asks for nothing. A tile passes "low"
 * priority and stops waiting when it unmounts (scrolled away). */
export function usePlaceMapPicture(coords: [number, number] | null, zoom: number, priority: SnapshotOptions["priority"] = "low"): string | null {
  const dark = useComputedColorScheme("light") === "dark";
  const key = coords ? `${coords[0]},${coords[1]},${zoom},${dark}` : "";
  const [picture, setPicture] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!coords) return;
    const controller = new AbortController();
    placeMapSnapshot(coords[0], coords[1], dark, zoom, { priority, signal: controller.signal }).then((url) => {
      if (!controller.signal.aborted) setPicture({ key, url });
    });
    return () => controller.abort();
    // `key` covers coords, zoom and the colour scheme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // A picture for the place shown before is never shown for this one.
  return picture?.key === key ? picture.url : null;
}

/** The picture filling its box, with a pin at the centre and, unless
 * `credit` is false, the map credit in the corner. */
export function MapPicture({ url, credit = true, style }: { url: string; credit?: boolean; style?: CSSProperties }) {
  const cx = SNAPSHOT_W / 2;
  const cy = SNAPSHOT_H / 2;
  return (
    <div style={{ position: "relative", overflow: "hidden", ...style }}>
      <img
        src={url}
        alt={t("Map")}
        draggable={false}
        style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }}
      />
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${SNAPSHOT_W} ${SNAPSHOT_H}`}
        preserveAspectRatio="xMidYMid slice"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
      >
        <path
          d={`M${cx} ${cy}c-5 -6 -8 -10 -8 -14a8 8 0 0 1 16 0c0 4 -3 8 -8 14z`}
          fill={MAP_PIN_COLOR}
          stroke="#fff"
          strokeWidth={1.2}
        />
        <circle cx={cx} cy={cy - 14} r={2.6} fill="#fff" />
      </svg>
      {credit && (
        <span
          style={{
            position: "absolute", right: 3, bottom: 2, font: "9px system-ui, sans-serif", color: "#333",
            background: "rgba(255, 255, 255, 0.7)", padding: "0 2px", borderRadius: 2, pointerEvents: "none",
          }}
        >
          {MAP_CREDIT}
        </span>
      )}
    </div>
  );
}
