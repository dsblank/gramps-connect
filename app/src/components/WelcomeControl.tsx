import { useEffect, useState } from "react";
import { Alert, Anchor, Button, Center, Group, Image, Modal, Text } from "@mantine/core";
import { getToken } from "../auth/auth";
import { formatHash, WELCOME_KEY } from "../hash";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import type { ObjectDetail } from "../store/objectDetail";
import { BLOG_VIEW } from "../store/views";
import { fetchWelcomeArticle, hiddenFromGuests, setWelcomeArticle } from "../store/welcomeArticle";
import { CircleGlyphButton } from "./CircleGlyphButton";
import { RecordPicker } from "./RecordPicker";
import iconBlog from "../assets/icons/blog-post.svg";
import { t } from "../i18n/i18n";

/** The list's search, but only among articles, before anything is typed too:
 * the picker leaves a list's own filter out of its search. */
const articleSearch = (term: string) => {
  const search = BLOG_VIEW.simpleSearch!.buildExpr(term);
  return search ? `(${BLOG_VIEW.baseFilter}) and (${search})` : BLOG_VIEW.baseFilter!;
};

/** Home's link to the welcome page, and for an editor the way to pick its
 * article. Nothing for anyone else while the tree has none. */
export function WelcomeControl() {
  // undefined: not known yet, so nothing is shown.
  const [article, setArticle] = useState<ObjectDetail | null | undefined>(undefined);
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canChange = canChangeData();

  useEffect(() => {
    let cancelled = false;
    getToken().then(fetchWelcomeArticle).then((found) => {
      if (!cancelled) setArticle(found);
    }).catch((err) => console.error("welcome page load failed", err));
    return () => {
      cancelled = true;
    };
  }, []);

  async function choose(handle: string | null) {
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      await setWelcomeArticle(token, handle);
      const found = await fetchWelcomeArticle(token);
      setArticle(found);
      // Stays open to say so when Guests won't see what was picked.
      if (!found || !hiddenFromGuests(found)) setOpened(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  if (article === undefined || (!article && !canChange)) return null;
  const open = () => {
    setError(null);
    setOpened(true);
  };
  return (
    <>
      {article ? (
        <Group gap="xs" wrap="nowrap">
          {/* Laid out like the home person and family below it. */}
          <Anchor href={formatHash({ viewKey: WELCOME_KEY })} underline="never" c="inherit" style={{ minWidth: 0 }}>
            <Group gap="sm" wrap="nowrap">
              <Center w={48} h={48} style={{ flex: "none" }}><Image src={iconBlog} alt="" w={35} h={35} /></Center>
              <Text fw={600} truncate>{t("Welcome page")}</Text>
            </Group>
          </Anchor>
          {canChange && <CircleGlyphButton glyph="✎" label={t("Change welcome page for all")} onClick={open} size={16} />}
        </Group>
      ) : (
        <CircleGlyphButton glyph="+" label={t("Set a welcome page for all")} textLabel={t("Set a welcome page for all")} onClick={open} />
      )}
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("Welcome page")} size="sm">
        <Text size="sm" mb="sm">{t("Pick an article for Guests to see first when they open this family tree. Everyone else still starts at Home, with a link to it.")}</Text>
        {article && <Text size="sm" fw={600} mb="sm">{String(article.title)}</Text>}
        {article && hiddenFromGuests(article) && (
          <Alert color="orange" mb="sm">{t("Guests can't see this article, because it or its text is marked private.")}</Alert>
        )}
        {error && <Alert color="red" mb="sm">{error}</Alert>}
        <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <RecordPicker
            view={BLOG_VIEW}
            searchField="title"
            placeholder={t(BLOG_VIEW.simpleSearch!.placeholder)}
            buildExpr={articleSearch}
            renderLabel={(item) => String(item.title ?? "")}
            onPick={(item) => choose(item.handle)}
            confirmWithButton
          />
          {article && (
            <Button variant="subtle" color="gray" size="xs" mt="sm" onClick={() => choose(null)}>{t("No welcome page")}</Button>
          )}
        </fieldset>
      </Modal>
    </>
  );
}
