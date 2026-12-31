// "Read about Anna": the stories and articles a person or family is in, below
// the few sentences about them. The same ones are under Notes and Referenced
// by, where a relative wouldn't think to look. A family's says "Read more",
// right under a title with both names.
import { useEffect, useState } from "react";
import { Anchor, Group, Image, Paper, Stack, Text } from "@mantine/core";
import iconStory from "../../assets/icons/story-book.svg";
import iconArticle from "../../assets/icons/blog-post.svg";
import { fetchArticlesOfNotes } from "../../store/articlesOfNotes";
import { getBacklinks, type ObjectDetail } from "../../store/objectDetail";
import type { StyledText } from "../../store/styledText";
import { STORY_TYPE } from "../../store/storyApi";
import { t } from "../../i18n/i18n";
import { BlogPostView } from "../BlogPostView";
import { StoryView } from "../StoryView";
import { parseStorySpec } from "./StoryActions";
import type { OnNavigate } from "./types";

interface NoteLike {
  handle: string;
  type?: { string?: string } | string;
  text?: StyledText;
  tag_list?: unknown[];
}

function isStory(note: NoteLike): boolean {
  return (typeof note.type === "string" ? note.type : note.type?.string) === STORY_TYPE;
}

type Item = { kind: "story" | "article"; handle: string; title: string; note?: NoteLike };

export function ReadAbout({ detail, onNavigate }: { detail: ObjectDetail; onNavigate: OnNavigate }) {
  const own = (detail.extended?.notes ?? []) as NoteLike[];
  const linking = (getBacklinks(detail).note ?? []) as NoteLike[];
  const notes = [...new Map([...own, ...linking].filter((n) => n?.handle).map((n) => [n.handle, n])).values()];
  const stories: Item[] = notes.filter(isStory).map((n) => ({
    kind: "story", handle: n.handle, note: n, title: parseStorySpec(n.text)?.title || t("(story)"),
  }));
  const key = notes.filter((n) => !isStory(n) && n.tag_list?.length).map((n) => n.handle).join(",");
  const [articles, setArticles] = useState<Item[]>([]);
  const [open, setOpen] = useState<Item | null>(null);
  useEffect(() => {
    setArticles([]);
    if (!key) return;
    const controller = new AbortController();
    fetchArticlesOfNotes(key.split(","), controller.signal)
      .then((found) => setArticles([...found.values()].map((a) => ({ kind: "article", handle: a.handle, title: a.title }))))
      .catch(() => {
        // Aborted, or the server refused: the stories are still listed.
      });
    return () => controller.abort();
  }, [key]);

  const items = [...stories, ...articles];
  if (items.length === 0) return null;
  const raw = (detail.primary_name as { call?: string; first_name?: string } | undefined);
  const name = raw?.call?.trim() || raw?.first_name?.trim().split(/\s+/)[0];
  const spec = open?.kind === "story" ? parseStorySpec(open.note?.text) : null;
  return (
    <Paper withBorder p="sm" radius="md">
      <Text fw={600} mb={6}>{name ? t("Read about {name}").replace("{name}", name) : t("Read more")}</Text>
      <Stack gap={6}>
        {items.map((item) => (
          <Anchor key={item.handle} component="button" type="button" ta="left" onClick={() => setOpen(item)}>
            <Group gap="xs" wrap="nowrap">
              <Image src={item.kind === "story" ? iconStory : iconArticle} alt="" w={20} h={20} />
              <Text>{item.title}</Text>
            </Group>
          </Anchor>
        ))}
      </Stack>
      {spec && <StoryView spec={spec} opened onClose={() => setOpen(null)} />}
      {open?.kind === "article" && <BlogPostView handle={open.handle} opened onClose={() => setOpen(null)} onNavigate={onNavigate} />}
    </Paper>
  );
}
