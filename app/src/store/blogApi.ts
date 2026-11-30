// Write path for Blog posts -- ported from gramps-web's own blog feature
// (GrampsjsViewNewBlogPost.js's _processedData/_fetchBlogTagHandle/
// _createBlogTag), same shape: a Source (title/author) plus its body as a
// separate Note, both tagged "Blog" (store/views.ts's BLOG_VIEW baseFilter
// matches the same tag), the Note attached via the Source's own note_list.
// One createObjects() batch, same two-object shape storyApi.ts's
// createStoryNote/generateStory uses for its own Note-plus-attach sequence.
import { createHandle, createObjects, fetchPlainObject, updateObject } from "./objectsApi";
import { getOrCreateTagHandle } from "./jobsApi";
import { getViewStore } from "./registry";
import type { StyledText } from "./styledText";
import { NOTE_VIEW, SOURCE_VIEW } from "./views";

/** Same literal as BLOG_VIEW's own baseFilter in views.ts (`any(t.name ==
 * 'Blog' for t in tags)`) -- kept a plain duplicated string rather than a
 * shared export, same convention GENERATED_VIEW's own "report"/"export" tag
 * names already use (jobsPromote.ts's JobKind, views.ts's baseFilter). */
const BLOG_TAG_NAME = "Blog";

/** Creates a new blog post and requeries the Blog ViewStore so it shows up
 * immediately (same immediate-feedback reasoning as generateStory()'s own
 * requeryDebounced() call), returning the new Source's handle. Gets or
 * creates the "Blog" tag first (jobsApi.ts's getOrCreateTagHandle, the same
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
  mediaHandles: string[] = []
): Promise<string> {
  const tagHandle = await getOrCreateTagHandle(token, BLOG_TAG_NAME);
  const sourceHandle = createHandle();
  const source: Record<string, unknown> = {
    _class: "Source",
    handle: sourceHandle,
    title,
    author,
    tag_list: [tagHandle],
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
      tag_list: [tagHandle],
    });
  }
  await createObjects(token, objects);
  getViewStore("blog").requeryDebounced();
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
): Promise<void> {
  const source = await fetchPlainObject(token, SOURCE_VIEW, handle);
  const noteList = Array.isArray(source.note_list) ? (source.note_list as string[]) : [];
  const text = { _class: "StyledText", string: content.string, tags: content.tags ?? [] };
  let newNoteList = noteList;
  if (noteList.length) {
    const note = await fetchPlainObject(token, NOTE_VIEW, noteList[0]);
    const old = note.text as { string?: string; tags?: unknown[] } | undefined;
    if (old?.string !== text.string || JSON.stringify(old?.tags ?? []) !== JSON.stringify(text.tags)) {
      await updateObject(token, NOTE_VIEW, noteList[0], { ...note, text });
    }
  } else if (content.string.trim()) {
    const tagHandle = await getOrCreateTagHandle(token, BLOG_TAG_NAME);
    const noteHandle = createHandle();
    await createObjects(token, [{ _class: "Note", handle: noteHandle, text, tag_list: [tagHandle] }]);
    newNoteList = [noteHandle];
  }
  const oldRefs = new Map(
    ((source.media_list as { ref: string }[] | undefined) ?? []).map((r) => [r.ref, r] as const),
  );
  const media_list = mediaHandles.map((ref) => oldRefs.get(ref) ?? { _class: "MediaRef", ref });
  await updateObject(token, SOURCE_VIEW, handle, { ...source, title, author, media_list, note_list: newNoteList });
  getViewStore("blog").requeryDebounced();
}
