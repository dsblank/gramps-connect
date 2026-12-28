// The Blog view's "New blog post": a full-screen writing surface for a
// whole story, not a form. Title, author, lead image/gallery and the
// rich-text body (NoteEditor.tsx, stored as a Gramps StyledText), with a
// Preview that shows the post exactly as BlogPostView.tsx will. What's
// written is kept in this browser as a draft until it's published or
// discarded, so closing the dialog (or the tab) never loses a story.
//
// A blog post isn't a DraftType (gramps-web has a dedicated view for this
// too, see GrampsjsViewNewBlogPost.js), so this is its own dialog rather
// than draftStack.ts's stacked flow. After publishing it just requeries
// the Blog ViewStore and closes (blogApi.ts's createBlogPost does the
// requery) -- the new post sorts to the top of the table, one click away.
//
// The same writing surface edits an existing post (EditBlogPostButton,
// offered next to the post's "View"): it opens with what's published and
// saves back to the same Source and Note. An edit isn't kept as a browser
// draft; closing with unsaved changes asks first.
import { useEffect, useState } from "react";
import { useMediaQuery } from "@mantine/hooks";
import {
  Alert, Box, Button, Checkbox, Group, Modal, ScrollArea, SegmentedControl, Stack, Text, TextInput, Title,
} from "@mantine/core";
import { getCurrentUsername, getToken, getTreeId, hasPermissions } from "../../auth/auth";
import { createBlogPost, updateBlogPost } from "../../store/blogApi";
import { fetchObjectExtended, zipRefs } from "../../store/objectDetail";
import { BLOG_TAG, BLOG_VIEW } from "../../store/views";
import { confirmDialog } from "../../store/confirmDialog";
import { isMarkdownArticle, plainToArticleText } from "../../store/articleMarkdown";
import type { StyledText } from "../../store/styledText";
import { NoteEditor } from "../notes/NoteEditor";
import { BlogArticle } from "../BlogPostView";
import { MediaListField, moveItem, pickerResultLabel } from "../RefPickerField";
import { t } from "../../i18n/i18n";
import { blogDraftKey } from "../../store/storageKeys";

const PERM_ADD_OBJ = "AddObject";
const PERM_EDIT_OBJ = "EditObject";

interface DraftMedia {
  handle: string;
  label: string;
  mime?: string;
}

/** `content` is always the Markdown form (articleMarkdown.ts): an older
 * article's text is rewritten to it when opened, and saved that way. */
interface BlogDraft {
  /** Shown in the blog too (tagged "Blog"), not only listed under Articles. */
  published: boolean;
  title: string;
  author: string;
  content: StyledText;
  media: DraftMedia[];
}

/** A draft as kept in the browser; ones from before articles were Markdown
 * don't say so. */
type StoredDraft = Partial<BlogDraft> & { markdown?: boolean };

const EMPTY: BlogDraft = { published: false, title: "", author: "", content: { string: "" }, media: [] };

/** Per tree and user, like visitedHistory.ts's own key. */
function draftKey(): string {
  return blogDraftKey(getTreeId() ?? "unknown", getCurrentUsername() ?? "");
}

function loadDraft(): BlogDraft {
  try {
    const raw = localStorage.getItem(draftKey());
    if (!raw) return EMPTY;
    const d = JSON.parse(raw) as StoredDraft;
    const content = d.content && typeof d.content.string === "string" ? d.content : EMPTY.content;
    return {
      published: d.published === true,
      title: typeof d.title === "string" ? d.title : "",
      author: typeof d.author === "string" ? d.author : "",
      content: d.markdown ? content : plainToArticleText(content),
      media: Array.isArray(d.media) ? d.media.filter((m) => m && typeof m.handle === "string") : [],
    };
  } catch {
    return EMPTY;
  }
}

function saveDraft(draft: BlogDraft): void {
  try {
    if (isEmpty(draft)) localStorage.removeItem(draftKey());
    else localStorage.setItem(draftKey(), JSON.stringify({ ...draft, markdown: true } satisfies StoredDraft));
  } catch {
    // Storage blocked or full: the draft just isn't kept.
  }
}

function isEmpty(d: BlogDraft): boolean {
  return !d.title.trim() && !d.author.trim() && !d.content.string.trim() && d.media.length === 0;
}

/** An uploaded file's type isn't known here, only its name. */
function mimeFromName(name: string): string | undefined {
  return /\.(jpe?g|png|gif|webp|bmp|tiff?|heic|avif)$/i.test(name) ? "image/*" : undefined;
}

export function NewBlogPostButton() {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState<BlogDraft>(EMPTY);
  // Bumped to remount the editor when its content is replaced wholesale
  // (a draft restored on open, or discarded).
  const [editorKey, setEditorKey] = useState(0);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) saveDraft(draft);
  }, [opened, draft]);

  if (!hasPermissions(PERM_ADD_OBJ)) return null;

  const update = (patch: Partial<BlogDraft>) => setDraft((d) => ({ ...d, ...patch }));

  function open() {
    setDraft(loadDraft());
    setEditorKey((k) => k + 1);
    setMode("write");
    setError(null);
    setOpened(true);
  }

  async function discard() {
    if (!isEmpty(draft) && !(await confirmDialog(t("Discard this article draft?"), t("Discard")))) return;
    saveDraft(EMPTY);
    setDraft(EMPTY);
    setEditorKey((k) => k + 1);
    setOpened(false);
  }

  async function publish() {
    if (!draft.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      await createBlogPost(token, draft.title.trim(), draft.author.trim(), draft.content, draft.media.map((m) => m.handle), draft.published);
      saveDraft(EMPTY);
      setDraft(EMPTY);
      setOpened(false);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button size="xs" onClick={open}>{t("New article")}</Button>
      <BlogEditorModal
        opened={opened}
        heading={t("New article")}
        draft={draft}
        update={update}
        editorKey={editorKey}
        mode={mode}
        setMode={setMode}
        saving={saving}
        error={error}
        onClose={() => setOpened(false)}
        onDiscard={discard}
        onSave={publish}
        saveLabel={t("Save")}
      />
    </>
  );
}

/** "Edit" for a published post: the same writing surface, opened with the
 * post as it is now and saved back to it. Only for someone who can edit. */
export function EditBlogPostButton({ handle }: { handle: string }) {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState<BlogDraft>(EMPTY);
  const [original, setOriginal] = useState<BlogDraft>(EMPTY);
  const [editorKey, setEditorKey] = useState(0);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!hasPermissions(PERM_EDIT_OBJ)) return null;

  const update = (patch: Partial<BlogDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const changed = JSON.stringify(draft) !== JSON.stringify(original);

  async function open() {
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      const detail = await fetchObjectExtended(token, BLOG_VIEW, handle);
      const notes = (detail.extended?.notes as { text?: StyledText }[] | undefined) ?? [];
      const text = notes[0]?.text;
      const content: StyledText = text && typeof text.string === "string" ? { string: text.string, tags: text.tags ?? [] } : { string: "" };
      const tags = (detail.extended?.tags as { name?: string }[] | undefined) ?? [];
      const loaded: BlogDraft = {
        published: tags.some((tag) => tag?.name === BLOG_TAG),
        title: typeof detail.title === "string" ? detail.title : "",
        author: typeof detail.author === "string" ? detail.author : "",
        content: isMarkdownArticle(detail) ? content : plainToArticleText(content),
        media: zipRefs<{ desc?: string; path?: string; mime?: string; gramps_id?: string }>(detail.media_list, detail.extended?.media)
          .map(({ ref, target }) => ({
            handle: ref.ref,
            label: pickerResultLabel("media", { handle: ref.ref, ...target }),
            mime: target?.mime,
          })),
      };
      setDraft(loaded);
      setOriginal(loaded);
      setEditorKey((k) => k + 1);
      setMode("write");
      setOpened(true);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setLoading(false);
    }
  }

  async function close() {
    if (changed && !(await confirmDialog(t("Close without saving your changes?"), t("Close")))) return;
    setOpened(false);
  }

  async function save() {
    if (!draft.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      await updateBlogPost(token, handle, draft.title.trim(), draft.author.trim(), draft.content, draft.media.map((m) => m.handle), draft.published);
      setOpened(false);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button variant="default" size="xs" onClick={open} loading={loading}>{t("Edit")}</Button>
      {error && !opened && <Text size="xs" c="red">{error}</Text>}
      <BlogEditorModal
        opened={opened}
        heading={t("Edit article")}
        draft={draft}
        update={update}
        editorKey={editorKey}
        mode={mode}
        setMode={setMode}
        saving={saving}
        error={error}
        onClose={close}
        onSave={save}
        saveLabel={t("Save")}
        saveDisabled={!changed}
      />
    </>
  );
}

/** The full-screen writing surface both of the above open. */
function BlogEditorModal({
  opened, heading, draft, update, editorKey, mode, setMode, saving, error, onClose, onDiscard, onSave, saveLabel, saveDisabled,
}: {
  opened: boolean;
  heading: string;
  draft: BlogDraft;
  update: (patch: Partial<BlogDraft>) => void;
  editorKey: number;
  mode: "write" | "preview";
  setMode: (mode: "write" | "preview") => void;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onDiscard?: () => void;
  onSave: () => void;
  saveLabel: string;
  saveDisabled?: boolean;
}) {
  // Room for two columns; a narrower window keeps the Write / Preview switch.
  const sideBySide = useMediaQuery("(min-width: 75em)") ?? false;
  const writeForm = (
    <Stack gap="md">
      <Checkbox
        label={t("Show in the blog")}
        description={t("Also list this on the Home page's Blog section, as a blog post.")}
        checked={draft.published}
        onChange={(e) => update({ published: e.currentTarget.checked })}
      />
      <TextInput
        placeholder={t("Title")}
        aria-label={t("Title")}
        size="xl"
        variant="unstyled"
        styles={{ input: { fontSize: "2rem", fontWeight: 700 } }}
        value={draft.title}
        onChange={(e) => update({ title: e.currentTarget.value })}
        autoFocus={!draft.title}
      />
      <TextInput
        label={t("Author")}
        value={draft.author}
        onChange={(e) => update({ author: e.currentTarget.value })}
      />
      <Stack gap={2}>
        <MediaListField
          label={t("Media")}
          refs={draft.media.map((m) => m.handle)}
          labels={Object.fromEntries(draft.media.map((m) => [m.handle, m.label]))}
          onAddExisting={(item) =>
            update({
              media: [...draft.media, {
                handle: item.handle,
                label: pickerResultLabel("media", item),
                mime: typeof item.mime === "string" ? item.mime : undefined,
              }],
            })
          }
          onAdded={(handle, label) =>
            update({ media: [...draft.media, { handle, label, mime: mimeFromName(label) }] })
          }
          onRemove={(handle) => update({ media: draft.media.filter((m) => m.handle !== handle) })}
          onMove={(from, to) => update({ media: moveItem(draft.media, from, to) })}
          orderHint=""
        />
        <Text size="xs" c="dimmed">
          {t("The first image leads the post; the rest are shown under the text. Use the editor's image button to place a picture inside the story.")}
        </Text>
      </Stack>
      <NoteEditor
        key={editorKey}
        value={draft.content}
        onChange={(content) => update({ content })}
        minHeight="50vh"
        prose
        article
        placeholder={t("Tell the story…")}
      />
    </Stack>
  );
  const previewPane = (
    <Stack gap="md">
      <Title order={1}>{draft.title.trim() || t("(untitled)")}</Title>
      <BlogArticle
        author={draft.author.trim() || undefined}
        media={draft.media.map((m) => ({ handle: m.handle, mime: m.mime }))}
        note={draft.content}
        markdown
        onNavigate={() => {}}
      />
    </Stack>
  );
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen
      // A writing surface: only the buttons close it (the draft is kept
      // either way), not a stray Escape from a toolbar popover.
      closeOnEscape={false}
      withCloseButton={false}
      padding={0}
    >
      <Box
        px="md"
        py="sm"
        style={{
          position: "sticky",
          top: 0,
          zIndex: 3,
          background: "var(--mantine-color-body)",
          borderBottom: "1px solid var(--mantine-color-default-border)",
        }}
      >
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="md">
            <Text fw={600}>{heading}</Text>
            {!sideBySide && <SegmentedControl
              size="xs"
              value={mode}
              onChange={(v) => setMode(v as "write" | "preview")}
              data={[
                { value: "write", label: t("Write") },
                { value: "preview", label: t("Preview") },
              ]}
            />}
          </Group>
          <Group gap="xs">
            {onDiscard && <Button variant="subtle" color="red" size="xs" onClick={onDiscard} disabled={saving}>{t("Discard")}</Button>}
            <Button variant="default" size="xs" onClick={onClose} disabled={saving}>{t("Close")}</Button>
            <Button size="xs" onClick={onSave} loading={saving} disabled={!draft.title.trim() || saveDisabled}>{saveLabel}</Button>
          </Group>
        </Group>
      </Box>
      {sideBySide ? (
        // Wide enough: the writing and the post as it will read, side by side.
        <Group align="stretch" gap={0} wrap="nowrap" style={{ height: "calc(100dvh - 60px)" }}>
          <ScrollArea style={{ flex: 1, minWidth: 0 }}>
            <Box maw={760} mx="auto" px="md" py="lg">
              {error && <Alert color="red" mb="md">{error}</Alert>}
              {writeForm}
            </Box>
          </ScrollArea>
          <ScrollArea style={{ flex: 1, minWidth: 0, borderLeft: "1px solid var(--mantine-color-default-border)" }}>
            <Box maw={760} mx="auto" px="md" py="lg">
              {previewPane}
            </Box>
          </ScrollArea>
        </Group>
      ) : (
        <ScrollArea.Autosize mah="calc(100dvh - 60px)">
          <Box maw={760} mx="auto" px="md" py="lg">
            {error && <Alert color="red" mb="md">{error}</Alert>}
            {mode === "write" ? writeForm : previewPane}
          </Box>
        </ScrollArea.Autosize>
      )}
    </Modal>
  );
}
