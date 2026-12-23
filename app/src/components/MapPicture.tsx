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
import { overlaysMiddle } from "../store/placeOverlays";
import { pinMapSnapshot, placeMapSnapshot, SNAPSHOT_H, SNAPSHOT_W, type PinMapSnapshot, type SnapshotOptions } from "./placeMapSnapshot";

/** The pin's colour, matching the board sidebar's live map
 * (board/PlaceMiniMap.tsx). */
export const MAP_PIN_COLOR = "#c0392b";

/** The map credit the tiles' licence asks for, wherever a picture shows
 * (once per grid is enough when the tiles carry none). */
export const MAP_CREDIT = "© OpenStreetMap";

/** The picture for [lat, long] at `zoom`, or null until it's drawn (or when
 * it can't be). With `overlays` (placeOverlays.ts's placeOverlayHandles) the
 * place's overlays are drawn and the picture is framed around them, `zoom`
 * unused. Without `coords`, the picture is of the middle of the overlays;
 * without either, there is none. A tile passes "low"
 * priority and stops waiting when it unmounts (scrolled away). */
export function usePlaceMapPicture(
  coords: [number, number] | null, zoom: number, priority: SnapshotOptions["priority"] = "low", overlays: string[] = [],
): string | null {
  const dark = useComputedColorScheme("light") === "dark";
  const key = coords || overlays.length ? `${coords?.join(",") ?? "-"},${zoom},${dark},${overlays.join("+")}` : "";
  const [picture, setPicture] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const spot = coords ?? (await overlaysMiddle(overlays).catch(() => null));
      if (signal.aborted) return;
      const url = spot && (await placeMapSnapshot(spot[0], spot[1], dark, zoom, { priority, signal, overlays }));
      if (!signal.aborted) setPicture({ key, url });
    })();
    return () => controller.abort();
    // `key` covers coords, zoom and the colour scheme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // A picture for the place shown before is never shown for this one.
  return picture?.key === key ? picture.url : null;
}

/** The pin map's picture for `points` ([lat, long]) fitted no closer than
 * `maxZoom`, with where each point and `extra` fall on it: undefined while
 * it's drawn, null when it can't be (offline, no WebGL). */
export function usePinMapPicture(points: [number, number][], extra: [number, number] | null, maxZoom: number, priority: SnapshotOptions["priority"] = "high"): PinMapSnapshot | null | undefined {
  const dark = useComputedColorScheme("light") === "dark";
  const key = points.length ? `${maxZoom},${dark},${extra?.join(",") ?? "-"}|${points.map((p) => p.join(",")).join(";")}` : "";
  const [picture, setPicture] = useState<{ key: string; snapshot: PinMapSnapshot | null } | null>(null);
  useEffect(() => {
    if (!points.length) return;
    const controller = new AbortController();
    pinMapSnapshot(points, extra, dark, maxZoom, { priority, signal: controller.signal }).then((snapshot) => {
      if (!controller.signal.aborted) setPicture({ key, snapshot });
    });
    return () => controller.abort();
    // `key` covers the points, extra, zoom and the colour scheme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return picture?.key === key ? picture.snapshot : undefined;
}

/** The colour of the ring marking the enclosing place's own spot on a pin
 * map, apart from the pins of the places inside it. */
export const MAP_RING_COLOR = "#1c7ed6";

/** One pin, its point at (x, y). */
function Pin({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d="M0 0c-5 -6 -8 -10 -8 -14a8 8 0 0 1 16 0c0 4 -3 8 -8 14z" fill={MAP_PIN_COLOR} stroke="#fff" strokeWidth={1.2} />
      <circle cx={0} cy={-14} r={2.6} fill="#fff" />
    </g>
  );
}

/** The picture filling its box, with pins and, unless `credit` is false,
 * the map credit in the corner. By default it's a place's own picture
 * (SNAPSHOT_W x SNAPSHOT_H) with one pin at the centre; a pin map passes
 * its own `size`, a pin for each place (`pins`, in the picture's pixels)
 * and a `ring` for the enclosing place's own spot. */
export function MapPicture({ url, credit = true, style, size = [SNAPSHOT_W, SNAPSHOT_H], pins, ring }: {
  url: string;
  credit?: boolean;
  style?: CSSProperties;
  size?: [number, number];
  pins?: [number, number][];
  ring?: [number, number] | null;
}) {
  const [width, height] = size;
  const shown = pins ?? [[width / 2, height / 2]];
  // Smaller pins when there are many, so they don't hide each other.
  const scale = shown.length > 40 ? 0.6 : shown.length > 1 ? 0.8 : 1;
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
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid slice"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
      >
        {ring && (
          // A white ring under the blue one, so it shows on any map colour.
          <g fill="none">
            <circle cx={ring[0]} cy={ring[1]} r={7} stroke="#fff" strokeWidth={4.5} />
            <circle cx={ring[0]} cy={ring[1]} r={7} stroke={MAP_RING_COLOR} strokeWidth={2.5} />
          </g>
        )}
        {/* Southernmost last, so a pin's head overlaps the one above it as
            on a paper map. */}
        {[...shown].sort((a, b) => a[1] - b[1]).map(([x, y], i) => <Pin key={i} x={x} y={y} scale={scale} />)}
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
