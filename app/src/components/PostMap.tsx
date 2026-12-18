import { useEffect, useState } from "react";
import { Stack, Text, UnstyledButton } from "@mantine/core";
import { useComputedColorScheme } from "@mantine/core";
import { formatHash } from "../hash";
import { fetchPostMapNow, type PostMapInfo } from "../store/postMaps";
import { MapPicture, usePlaceMapPicture } from "./MapPicture";
import { SNAPSHOT_H, SNAPSHOT_W } from "./placeMapSnapshot";
import { t } from "../i18n/i18n";

/** A post's `{{map place=…}}`: the picture of the map around that place,
 * with its name under it, opening the place in Maps when clicked. Nothing
 * shows for a place that's gone or has no coordinates. */
export function PostMap({ place }: { place: string }) {
  const [info, setInfo] = useState<PostMapInfo | null>(null);
  useComputedColorScheme("light");
  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    fetchPostMapNow(place).then((found) => {
      if (!cancelled) setInfo(found);
    });
    return () => {
      cancelled = true;
    };
  }, [place]);
  const url = usePlaceMapPicture(info?.coords ?? null, info?.zoom ?? 0, "high", info?.overlays);
  if (!info || !url) return null;
  return (
    <Stack gap={4} my="xs" maw={SNAPSHOT_W * 2}>
      <UnstyledButton
        component="a"
        href={formatHash({ viewKey: "map", subject: { type: "place", handle: place } })}
        title={t("Open in Maps")}
        style={{ display: "block" }}
      >
        <MapPicture
          url={url}
          style={{ aspectRatio: `${SNAPSHOT_W} / ${SNAPSHOT_H}`, borderRadius: "var(--mantine-radius-md)", border: "1px solid var(--mantine-color-default-border)" }}
        />
      </UnstyledButton>
      {info.title && <Text size="sm" c="dimmed">{info.title}</Text>}
    </Stack>
  );
}
