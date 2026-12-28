import { useEffect, useState } from "react";
import { Alert, Box, Button, Group, Loader, Title } from "@mantine/core";
import { getToken } from "../auth/auth";
import { formatHash, HOME_KEY } from "../hash";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { fetchObjectExtended, type ObjectDetail } from "../store/objectDetail";
import { fetchPlainObject } from "../store/objectsApi";
import { STORY_TYPE } from "../store/storyApi";
import { NOTE_VIEW, SOURCE_VIEW } from "../store/views";
import { fetchWelcomeArticle } from "../store/welcomeArticle";
import { BlogPostView, FetchedArticle } from "./BlogPostView";
import { isArticleSource } from "./related/BlogActions";
import { t } from "../i18n/i18n";

/** #/welcome -- the tree's welcome article (welcomeArticle.ts) as a page:
 * where a Guest lands. Goes on to Home when the tree has none. */
export function WelcomeView() {
  const [article, setArticle] = useState<ObjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  useDocumentTitle(`${article ? String(article.title) : t("Welcome page")} — Gramps Connect`);

  useEffect(() => {
    let cancelled = false;
    getToken().then(fetchWelcomeArticle).then((found) => {
      if (cancelled) return;
      if (found) setArticle(found);
      // In place of this page, so Back doesn't return here and on again.
      else window.location.replace(formatHash({ viewKey: HOME_KEY }));
    }).catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // A visitor following a link to an article or a story wants to read it,
  // not see the source or note it's kept in.
  async function open(type: string, handle: string) {
    let viewKey = type;
    try {
      const token = await getToken();
      if (type === "source" && isArticleSource(await fetchObjectExtended(token, SOURCE_VIEW, handle))) {
        setReading(handle);
        return;
      }
      if (type === "note" && (await fetchPlainObject(token, NOTE_VIEW, handle)).type === STORY_TYPE) viewKey = "story";
    } catch {
      // The record's own page says what's wrong with it.
    }
    window.location.hash = formatHash({ viewKey, handle });
  }

  const explore = (
    <Group justify="center" mt="lg">
      <Button component="a" href={formatHash({ viewKey: HOME_KEY })}>{t("Explore the family tree")}</Button>
    </Group>
  );
  if (!article && !error) return <Group justify="center" py="xl"><Loader size="sm" /></Group>;
  return (
    <Box maw={720} mx="auto" px="md" py="xl">
      {error && <Alert color="red" title={t("Failed to load")}>{error}</Alert>}
      {article && (
        <>
          <Title order={1} mb="sm">{String(article.title)}</Title>
          <FetchedArticle
            detail={article}
            showChange={false}
            onNavigate={open}
          />
          <BlogPostView
            handle={reading}
            opened={reading !== null}
            onClose={() => setReading(null)}
            onNavigate={(type, handle) => {
              // "Show source details" is a link to the article itself.
              if (type === "source" && handle === reading) window.location.hash = formatHash({ viewKey: type, handle });
              else open(type, handle);
            }}
          />
        </>
      )}
      {explore}
    </Box>
  );
}
