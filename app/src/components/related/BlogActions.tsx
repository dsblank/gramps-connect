import { useState } from "react";
import { Group } from "@mantine/core";
import type { ObjectDetail } from "../../store/objectDetail";
import { BlogPostView } from "../BlogPostView";
import { BlogDownloadDialog } from "./BlogDownloadDialog";
import { ViewButton } from "./ViewButton";
import { EditBlogPostButton } from "./NewBlogPostDialog";
import type { OnNavigate } from "./types";
import { ARTICLE_TAG, BLOG_TAG, LEGACY_REPORT_TAG } from "../../store/views";
import { t } from "../../i18n/i18n";

/** A Source tagged "Article" or "Blog" is an article wherever it is met, in
 * the Sources list as much as in Articles: the tag says how to view and edit it
 * (RelatedPanel.tsx offers this row, and the standard editor as "Edit as a
 * source"). */
export function isArticleSource(detail: ObjectDetail): boolean {
  const tags = (detail.extended?.tags as { name?: string }[] | undefined) ?? [];
  return tags.some((tag) => tag?.name === BLOG_TAG || tag?.name === ARTICLE_TAG || tag?.name === LEGACY_REPORT_TAG);
}

/** RelatedPanel's "ways of viewing this record" row (same spot
 * MediaViewButton.tsx's own "View" occupies for media/generated, and the
 * Discussions view's own "View" for topics -- all three are a synthetic
 * view's own "open the real thing" trigger, kept in one place so they read
 * as the same kind of control). A "View" trigger for the fullscreen
 * BlogPostView, a "Download" for a PDF of it (BlogDownloadDialog.tsx, the
 * same spot StoryActions.tsx puts a story's Download), and an "Edit" that opens the post in the same writing
 * surface "New blog post" uses (NewBlogPostDialog.tsx) -- the generic
 * EditButton isn't offered here, since "blog" isn't a DraftType.
 * Self-wraps in a Group, same reason MediaViewButton.tsx does: this row's
 * parent Stack defaults to align="stretch", which would otherwise stretch
 * a bare ViewButton to the full pane width. */
export function BlogActions({ detail, onNavigate }: { detail: ObjectDetail; onNavigate: OnNavigate }) {
  const [opened, setOpened] = useState(false);
  const [downloadOpened, setDownloadOpened] = useState(false);

  return (
    <>
      <Group gap="xs">
        <ViewButton label={t("View")} onClick={() => setOpened(true)} />
        <ViewButton label={t("Download")} onClick={() => setDownloadOpened(true)} />
        <EditBlogPostButton handle={detail.handle} />
      </Group>
      <BlogDownloadDialog opened={downloadOpened} onClose={() => setDownloadOpened(false)} handle={detail.handle} />
      <BlogPostView handle={detail.handle} opened={opened} onClose={() => setOpened(false)} onNavigate={onNavigate} />
    </>
  );
}
