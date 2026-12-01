// A place's pin map: a still map fitted to the places directly inside it,
// with a pin for each one that has coordinates, the place's own spot as a
// ring, and a line under it on what's missing or out of place. Above the
// tiles of an open place in the Places hierarchy (PlacesTree.tsx), and in
// the side panel of a place with places inside it
// (related/PlaceMapPicture.tsx). The pins only show where the places are;
// clicking the picture opens the place in Maps. Design system: MapPicture.
import { useMemo } from "react";
import { Box, Stack, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { formatHash } from "../hash";
import { t } from "../i18n/i18n";
import { planPinMap, type PinPlace } from "../store/pinMap";
import { MapPicture, usePinMapPicture } from "./MapPicture";
import { PIN_MAP_H, PIN_MAP_W } from "./placeMapSnapshot";

/** The line under the map, or "" when there's nothing to say. */
function summaryOf(plan: ReturnType<typeof planPinMap>): string {
  const parts: string[] = [];
  if (plan.missing) {
    const total = plan.pinned.length + plan.missing;
    parts.push(
      (plan.missing === 1 ? t("{shown} of {total} places are on the map; 1 has no coordinates.") : t("{shown} of {total} places are on the map; {missing} have no coordinates."))
        .replace("{shown}", String(plan.pinned.length))
        .replace("{total}", String(total))
        .replace("{missing}", String(plan.missing)),
    );
  }
  if (plan.far.length) parts.push(t("Far from the rest: {names}.").replace("{names}", plan.far.map((p) => p.label).join(", ")));
  if (plan.tooMany) parts.push(t("Too many places to pin each one: the map shows the area they cover."));
  return parts.join(" ");
}

/** Nothing when none of `places` has coordinates. `places` should keep
 * its identity between renders while the places are the same. */
export function PinMapPicture({ handle, places, own, maxWidth = 560 }: {
  /** The enclosing place: where clicking the picture goes. */
  handle: string;
  /** The places directly inside it. */
  places: PinPlace[];
  /** Its own coordinates, marked with a ring (not part of the fit). */
  own: [number, number] | null;
  maxWidth?: number;
}) {
  const plan = useMemo(() => planPinMap(places), [places]);
  const points = useMemo(() => plan.pinned.map((p) => p.coords!), [plan]);
  const snapshot = usePinMapPicture(points, own, plan.maxZoom, "high");
  if (!plan.pinned.length) return null;
  const summary = summaryOf(plan);
  const box = { aspectRatio: `${PIN_MAP_W} / ${PIN_MAP_H}`, borderRadius: "var(--mantine-radius-md)", border: "1px solid var(--mantine-color-default-border)" };
  return (
    <Stack gap={4} style={{ maxWidth }}>
      {snapshot ? (
        <Tooltip label={t("Open in Maps")} withArrow>
          <UnstyledButton component="a" href={formatHash({ viewKey: "map", subject: { type: "place", handle } })} style={{ display: "block" }}>
            <MapPicture
              url={snapshot.url}
              size={[PIN_MAP_W, PIN_MAP_H]}
              pins={plan.tooMany ? [] : snapshot.positions}
              ring={snapshot.extraPosition}
              style={box}
            />
          </UnstyledButton>
        </Tooltip>
      ) : snapshot === undefined && (
        // Its room is kept while it's drawn, so the tiles don't jump.
        <Box style={{ ...box, background: "var(--mantine-color-default-hover)" }} />
      )}
      {summary && <Text size="xs" c="dimmed">{summary}</Text>}
    </Stack>
  );
}
