// Write path for articles and blog posts -- ported from gramps-web's own blog
// feature (GrampsjsViewNewBlogPost.js's _processedData/_fetchBlogTagHandle/
// _createBlogTag), same shape: a Source (title/author) plus its body as a
// separate Note, the Note attached via the Source's own note_list. Every one
// is tagged "Article" (store/views.ts's BLOG_VIEW lists those), and one shown
// in the blog (the Home page's Blog section) is also tagged "Blog".
// One createObjects() batch, same two-object shape storyApi.ts's
// createStoryNote/generateStory uses for its own Note-plus-attach sequence.
import { createHandle, createObjects, fetchPlainObject, updateObject } from "./objectsApi";
import { getOrCreateTagHandle } from "./jobsApi";
import { getViewStore } from "./registry";
import type { StyledText } from "./styledText";
import { ARTICLE_TAG, BLOG_TAG, NOTE_VIEW, SOURCE_VIEW } from "./views";

/** The post's tags: "Article" always, "Blog" when it's shown in the blog;
 * `others` (tags someone added by hand) are kept. */
async function postTags(token: string, published: boolean, others: string[] = []): Promise<string[]> {
  const [article, blog] = await Promise.all([getOrCreateTagHandle(token, ARTICLE_TAG), getOrCreateTagHandle(token, BLOG_TAG)]);
  const kept = others.filter((h) => h !== article && h !== blog);
  return [article, ...(published ? [blog] : []), ...kept];
}

function requeryPostList(): void {
  getViewStore("blog").requeryDebounced();
}

/** Creates a new article, shown in the blog too when `published`, and
 * requeries the list so it shows up
 * immediately (same immediate-feedback reasoning as generateStory()'s own
 * requeryDebounced() call), returning the new Source's handle. Gets or
 * creates the tags first (jobsApi.ts's getOrCreateTagHandle, the same
 * helper promoteJob() uses for its own report/export tags), so the very
 * first post in a fresh tree still works. `content` is optional -- a
 * title-only post (no Note, no note_list) is a valid Source same as
 * gramps-web's own blank-content case. `content` is a Gramps StyledText,
 * formatting and inline images included (NoteEditor.tsx). */
export async function createBlogPost(
  token: string,
  title: string,
  author: string,
  content: StyledText,
  mediaHandles: string[] = [],
  published = false,
): Promise<string> {
  const tags = await postTags(token, published);
  const sourceHandle = createHandle();
  const source: Record<string, unknown> = {
    _class: "Source",
    handle: sourceHandle,
    title,
    author,
    tag_list: tags,
  };
  // The first one is the post's lead image (BlogPostView.tsx), the rest a
  // gallery under the text -- gramps-web's own layout for the same list.
  if (mediaHandles.length) {
    source.media_list = mediaHandles.map((ref) => ({ _class: "MediaRef", ref }));
  }
  const objects: Record<string, unknown>[] = [source];
  if (content.string.trim()) {
    const noteHandle = createHandle();
    source.note_list = [noteHandle];
    objects.push({
      _class: "Note",
      handle: noteHandle,
      text: { _class: "StyledText", string: content.string, tags: content.tags ?? [] },
      tag_list: tags,
    });
  }
  await createObjects(token, objects);
  requeryPostList();
  return sourceHandle;
}

/** Saves changes to an existing blog post: the Source's title, author and
 * media (a photo kept from before keeps its own crop and other details),
 * and the text in its first Note -- a post that had no text gets a new
 * Note, tagged "Blog" like createBlogPost's. The Note is saved before the
 * Source, so the Source never points at a Note that isn't there. */
export async function updateBlogPost(
  token: string,
  handle: string,
  title: string,
  author: string,
  content: StyledText,
  mediaHandles: string[],
  published: boolean,
): Promise<void> {
  const source = await fetchPlainObject(token, SOURCE_VIEW, handle);
  const tag_list = await postTags(token, published, Array.isArray(source.tag_list) ? (source.tag_list as string[]) : []);
  const noteList = Array.isArray(source.note_list) ? (source.note_list as string[]) : [];
  const text = { _class: "StyledText", string: content.string, tags: content.tags ?? [] };
  let newNoteList = noteList;
  if (noteList.length) {
    const note = await fetchPlainObject(token, NOTE_VIEW, noteList[0]);
    const old = note.text as { string?: string; tags?: unknown[] } | undefined;
    // The Note carries the post's tags too, as gramps-web's own blog does
    // (nothing here reads them, but a tree shared with gramps-web should
    // agree: take "Blog" off the Source and it comes off the Note).
    const oldTags = Array.isArray(note.tag_list) ? (note.tag_list as string[]) : [];
    const noteTags = await postTags(token, published, oldTags);
    const sameTags = noteTags.length === oldTags.length && noteTags.every((h) => oldTags.includes(h));
    if (old?.string !== text.string || JSON.stringify(old?.tags ?? []) !== JSON.stringify(text.tags) || !sameTags) {
      await updateObject(token, NOTE_VIEW, noteList[0], { ...note, text, tag_list: noteTags });
    }
  } else if (content.string.trim()) {
    const noteHandle = createHandle();
    await createObjects(token, [{ _class: "Note", handle: noteHandle, text, tag_list: tag_list }]);
    newNoteList = [noteHandle];
  }
  const oldRefs = new Map(
    ((source.media_list as { ref: string }[] | undefined) ?? []).map((r) => [r.ref, r] as const),
  );
  const media_list = mediaHandles.map((ref) => oldRefs.get(ref) ?? { _class: "MediaRef", ref });
  await updateObject(token, SOURCE_VIEW, handle, { ...source, title, author, media_list, note_list: newNoteList, tag_list });
  requeryPostList();
}
