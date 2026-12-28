// Fullscreen "reading" presentation of a Blog post (store/views.ts's
// BLOG_VIEW) -- a Source's title/author plus its attached Note's body and
// media, laid out as a magazine article rather than RelatedPanel's usual
// field-by-field detail view. Ported from gramps-web's GrampsjsBlogPost.js.
// Fetches its own data by handle (rather than accepting an already-fetched
// ObjectDetail) so both call sites -- BlogActions.tsx (an existing post,
// already selected in RelatedPanel) and AddButton.tsx's NewBlogPostButton
// (a handle it just created, nothing fetched yet) -- can open the same
// component the same way; same self-contained-on-open shape as
// CompareModal.tsx.
import { useEffect, useState, type ReactNode } from "react";
import { ActionIcon, Alert, Anchor, Box, Group, Image, Loader, Modal, ScrollArea, SimpleGrid, Stack, Text, Tooltip } from "@mantine/core";
import { getToken } from "../auth/auth";
import { fetchObjectExtended, zipRefs, type ObjectDetail } from "../store/objectDetail";
import { mediaThumbnailUrl } from "../store/mediaCrop";
import { useApiImageSrc } from "../store/apiImage";
import { BLOG_VIEW, formatChange, formatChangeTitle } from "../store/views";
import { MediaThumbnail } from "./related/MediaThumbnail";
import { BlogDownloadDialog } from "./related/BlogDownloadDialog";
import { lightboxHandles } from "./related/mediaPreviewKind";
import { DownloadGlyph } from "./related/FullscreenDownloadButton";
import { ArticleText } from "./ArticleText";
import { isMarkdownArticle } from "../store/articleMarkdown";
import type { OnNavigate } from "./related/types";
import type { StyledText } from "../store/styledText";
import { t } from "../i18n/i18n";

interface MediaTarget {
  handle: string;
  mime?: string;
}

/** The post's lead image, full-width rather than MediaThumbnail's fixed
 * square (a landscape/group photo reads better as a wide banner than
 * cropped to a tile) -- calls mediaThumbnailUrl directly instead for that
 * reason, same auth-as-query-param convention MediaThumbnail.tsx's own doc
 * comment explains (plain <img src>, no Authorization header available).
 * `fit="contain"` (not "cover") -- the mediaRef's own `rect` (a deliberate
 * user crop, still honored via mediaThumbnailUrl's own param) is the only
 * cropping this ever does; a forced `fit="cover"` inside a fixed-height box
 * additionally center-crops on top of that, silently cutting off whatever
 * doesn't fit the box (confirmed live: the top of a portrait/group photo),
 * which gramps-web's own uncropped hero (GrampsjsBlogPost.js's
 * grampsjs-img, no forced crop) never did. */
function HeroImage({ handle, mime, rect }: { handle: string; mime?: string; rect?: number[] }) {
  const [token, setToken] = useState<string | null>(null);
  const isImage = mime?.startsWith("image/") ?? false;

  useEffect(() => {
    if (!isImage) return;
    let cancelled = false;
    getToken().then((tok) => {
      if (!cancelled) setToken(tok);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isImage]);

  const image = useApiImageSrc(isImage && token ? mediaThumbnailUrl(handle, 1200, token, { rect }) : null);

  if (!image.src) return null;
  return (
    <Image
      src={image.src}
      onError={image.onError}
      alt=""
      mah={480}
      w="auto"
      mx="auto"
      fit="contain"
      radius="sm"
    />
  );
}

function noteTextOf(detail: ObjectDetail): StyledText | null {
  const notes = (detail.extended?.notes as { text?: StyledText }[] | undefined) ?? [];
  const text = notes[0]?.text;
  return text?.string ? text : null;
}

export interface BlogArticleMedia {
  handle: string;
  mime?: string;
  rect?: number[];
}

/** The article itself -- byline, lead image, text, gallery -- shared by the
 * reading view below and the new-post dialog's Preview (AddButton.tsx),
 * so a preview looks exactly like the published post. */
export function BlogArticle({ author, change, media, note, markdown, onNavigate, footer }: {
  author?: string;
  change?: number;
  media: BlogArticleMedia[];
  note: StyledText | null;
  /** The text has Markdown blocks (articleMarkdown.ts). */
  markdown: boolean;
  onNavigate: OnNavigate;
  footer?: ReactNode;
}) {
  const [hero, ...rest] = media;
  const photos = lightboxHandles(media);
  return (
    <Stack gap="md">
      <Group gap="xs" c="dimmed">
        {author && <Text>{author}</Text>}
        {typeof change === "number" && (
          <Text title={formatChangeTitle(change)}>{formatChange(change)}</Text>
        )}
      </Group>
      {hero && <HeroImage handle={hero.handle} mime={hero.mime} rect={hero.rect} />}
      <Box style={{ fontSize: "1.1rem", lineHeight: 1.7 }}>
        {note?.string ? <ArticleText text={note} markdown={markdown} onNavigate={onNavigate} /> : (
          <Text c="dimmed" fs="italic">{t("This post has no content yet.")}</Text>
        )}
      </Box>
      {rest.length > 0 && (
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
          {rest.map((m) => (
            <MediaThumbnail key={m.handle} handle={m.handle} mime={m.mime} rect={m.rect} size={140} zoomable gallery={photos} />
          ))}
        </SimpleGrid>
      )}
      {footer}
    </Stack>
  );
}

/** An article as fetched, laid out. `change` is left out of the welcome
 * page, where it would mean nothing to a visitor. */
export function FetchedArticle({ detail, showChange = true, onNavigate, footer }: {
  detail: ObjectDetail;
  showChange?: boolean;
  onNavigate: OnNavigate;
  footer?: ReactNode;
}) {
  return (
    <BlogArticle
      author={typeof detail.author === "string" ? detail.author : undefined}
      change={showChange && typeof detail.change === "number" ? detail.change : undefined}
      media={zipRefs<MediaTarget>(detail.media_list, detail.extended?.media).map(({ ref, target }) => ({ handle: ref.ref, mime: target?.mime, rect: ref.rect }))}
      note={noteTextOf(detail)}
      markdown={isMarkdownArticle(detail)}
      onNavigate={onNavigate}
      footer={footer}
    />
  );
}

export function BlogPostView({ handle, opened, onClose, onNavigate }: {
  handle: string | null;
  opened: boolean;
  onClose: () => void;
  onNavigate: OnNavigate;
}) {
  const [detail, setDetail] = useState<ObjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadOpened, setDownloadOpened] = useState(false);

  useEffect(() => {
    if (!opened || !handle) return;
    let cancelled = false;
    setDetail(null);
    setError(null);
    getToken()
      .then((token) => fetchObjectExtended(token, BLOG_VIEW, handle))
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err.message ?? String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [handle, opened]);

  // Close before navigating: in the Blog view onNavigate only previews into
  // AsideSplit's bottom Reference-detail pane, which this fullscreen Modal
  // would otherwise keep covering -- the click looked like it did nothing.
  const navigate: OnNavigate = (type, target, refMeta, refOwner) => {
    onClose();
    onNavigate(type, target, refMeta, refOwner);
  };

  return (
    <>
      {/* Composed rather than <Modal title=...> so the header can hold a
          Download icon just left of the ✕, the same place the full-screen
          photo and file viewers put theirs (FullscreenDownloadButton.tsx),
          styled like this header's own ✕. It opens the same PDF dialog as
          the Download under a post's title (BlogActions.tsx). */}
      {/* Escape closes only the top window: while the download dialog is
          open, this one leaves Escape to it. */}
      <Modal.Root opened={opened} onClose={onClose} fullScreen closeOnEscape={!downloadOpened}>
        <Modal.Overlay />
        <Modal.Content>
          <Modal.Header>
            <Modal.Title>{detail ? (detail.title as string) : t("Blog post")}</Modal.Title>
            <Group gap={4} wrap="nowrap">
              {handle && (
                <Tooltip label={t("Download as PDF")} withArrow position="bottom">
                  <ActionIcon variant="subtle" color="gray" onClick={() => setDownloadOpened(true)} aria-label={t("Download as PDF")}>
                    <DownloadGlyph size={16} />
                  </ActionIcon>
                </Tooltip>
              )}
              <Modal.CloseButton />
            </Group>
          </Modal.Header>
          <Modal.Body>
            <ScrollArea.Autosize mah="calc(100vh - 120px)">
              <Box maw={720} mx="auto" py="md">
                {error && <Alert color="red" title={t("Failed to load")}>{error}</Alert>}
                {!detail && !error && (
                  <Group justify="center" py="xl">
                    <Loader size="sm" />
                  </Group>
                )}
                {detail && (
                  <FetchedArticle
                    detail={detail}
                    onNavigate={navigate}
                    footer={
                      <Anchor component="button" type="button" onClick={() => navigate("source", detail.handle)}>
                        {t("Show source details")}
                      </Anchor>
                    }
                  />
                )}
              </Box>
            </ScrollArea.Autosize>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
      {handle && <BlogDownloadDialog opened={downloadOpened} onClose={() => setDownloadOpened(false)} handle={handle} />}
    </>
  );
}
