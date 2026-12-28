import { useEffect, useState } from "react";
import { Group, Paper, Stack, Text, UnstyledButton } from "@mantine/core";
import { cardLines, cardTitle, fetchArticleCardNow, type ArticleCard } from "../store/articleCards";
import { MediaThumbnail } from "./related/MediaThumbnail";
import type { OnNavigate } from "./related/types";

/** An article's `{{card: …}}`: the person or family as the tree has them
 * now, opening their record when clicked. Nothing shows for one that's gone
 * or that this reader may not see. */
export function ArticleCardView({ type, handle, onNavigate }: { type: ArticleCard["type"]; handle: string; onNavigate: OnNavigate }) {
  const [card, setCard] = useState<ArticleCard | null>(null);
  useEffect(() => {
    let cancelled = false;
    setCard(null);
    fetchArticleCardNow(type, handle).then((found) => {
      if (!cancelled) setCard(found);
    }, () => {});
    return () => {
      cancelled = true;
    };
  }, [type, handle]);
  if (!card) return null;
  const photos = card.people.flatMap((p) => (p.photo ? [p.photo] : []));
  return (
    <Paper withBorder radius="md" my="xs" maw={460} style={{ overflow: "hidden" }}>
      <UnstyledButton p="sm" w="100%" onClick={() => onNavigate(type, handle)}>
        <Group gap="sm" wrap="nowrap" align="flex-start">
          {photos.map((photo) => (
            <MediaThumbnail key={photo.handle} handle={photo.handle} mime="image/" rect={photo.rect} size={88} />
          ))}
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text fw={600} c="var(--mantine-color-anchor)">{cardTitle(card)}</Text>
            {cardLines(card).map((line) => <Text key={line} size="sm" c="dimmed">{line}</Text>)}
          </Stack>
        </Group>
      </UnstyledButton>
    </Paper>
  );
}
