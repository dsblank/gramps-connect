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
import { MARKDOWN_ATTRIBUTE, isMarkdownArticle, withMarkdownAttribute } from "./articleMarkdown";
import { blank, loadRecords, type GrampsRecord } from "./board/records";
import { validateRecords } from "./board/validate";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { sameStyledText, type StyledText } from "./styledText";
import { postTransaction, type TransactionItem } from "./transactionsApi";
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
 * formatting and inline images included (NoteEditor.tsx), with its blocks as
 * Markdown (articleMarkdown.ts), which the Source is marked with. */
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
    attribute_list: withMarkdownAttribute([]),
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
 * Note, tagged "Blog" like createBlogPost's. The text is Markdown
 * (articleMarkdown.ts), and the Source is marked so.
 *
 * One transaction where the user may (Editor and above), so it's one entry
 * in History and one Undo, and never half saved. Otherwise the Note is
 * saved before the Source, so the Source never points at a Note that isn't
 * there. */
export async function updateBlogPost(
  token: string,
  handle: string,
  title: string,
  author: string,
  content: StyledText,
  mediaHandles: string[],
  published: boolean,
): Promise<void> {
  if (!canChangeData() || !(await updateInOneTransaction(token, handle, title, author, content, mediaHandles, published))) {
    await updateSeparately(token, handle, title, author, content, mediaHandles, published);
  }
  requeryPostList();
}

/** Gramps' StyledTextTagType codes, which its own form of a record holds;
 * the API's ordinary reads and the editor give the names. */
const TAG_CODES: Record<string, number> = {
  bold: 0, italic: 1, underline: 2, fontface: 3, fontsize: 4, fontcolor: 5, highlight: 6, superscript: 7, link: 8, strikethrough: 9, subscript: 10,
};

/** False when this post can't be saved that way: it has no Note yet (a new
 * one needs a Gramps ID the server picks), or formatting this doesn't know. */
async function updateInOneTransaction(
  token: string, handle: string, title: string, author: string, content: StyledText, mediaHandles: string[], published: boolean,
): Promise<boolean> {
  const oldSource = (await loadRecords("Source", [handle]))[handle];
  const noteHandle = (oldSource?.note_list as string[] | undefined)?.[0];
  const oldNote = noteHandle ? (await loadRecords("Note", [noteHandle]))[noteHandle] : undefined;
  const tags = content.tags ?? [];
  if (!oldSource || !oldNote || tags.some((tag) => !(tag.name in TAG_CODES))) return false;

  const tagsOf = (record: GrampsRecord) => postTags(token, published, Array.isArray(record.tag_list) ? (record.tag_list as string[]) : []);
  const [sourceTags, noteTags] = await Promise.all([tagsOf(oldSource), tagsOf(oldNote)]);
  const note: GrampsRecord = {
    ...oldNote,
    text: {
      _class: "StyledText",
      string: content.string,
      tags: tags.map((tag) => ({ ...tag, _class: "StyledTextTag", name: { _class: "StyledTextTagType", value: TAG_CODES[tag.name], string: "" } })),
    },
    tag_list: noteTags,
  };
  const oldRefs = new Map(((oldSource.media_list as { ref: string }[] | undefined) ?? []).map((r) => [r.ref, r] as const));
  const attributes = (oldSource.attribute_list as unknown[] | undefined) ?? [];
  const source: GrampsRecord = {
    ...oldSource,
    title,
    author,
    media_list: mediaHandles.map((ref) => oldRefs.get(ref) ?? blank("MediaRef", { ref })),
    attribute_list: isMarkdownArticle({ attribute_list: attributes })
      ? attributes
      : [...attributes, blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: MARKDOWN_ATTRIBUTE }, value: "1" })],
    tag_list: sourceTags,
  };
  const items = [{ old: oldNote, new: note }, { old: oldSource, new: source }]
    .filter((change) => JSON.stringify(change.old) !== JSON.stringify(change.new))
    .map((change): TransactionItem => ({ type: "update", _class: change.old._class, handle: change.old.handle, ...change }));
  if (!items.length) return true;
  // The endpoint doesn't validate, so nothing malformed may leave here.
  validateRecords([note, source]);
  await postTransaction(items, { message: `Edit article ${title}` });
  return true;
}

async function updateSeparately(
  token: string, handle: string, title: string, author: string, content: StyledText, mediaHandles: string[], published: boolean,
): Promise<void> {
  const source = await fetchPlainObject(token, SOURCE_VIEW, handle);
  const tag_list = await postTags(token, published, Array.isArray(source.tag_list) ? (source.tag_list as string[]) : []);
  const noteList = Array.isArray(source.note_list) ? (source.note_list as string[]) : [];
  const text = { _class: "StyledText", string: content.string, tags: content.tags ?? [] };
  let newNoteList = noteList;
  if (noteList.length) {
    const note = await fetchPlainObject(token, NOTE_VIEW, noteList[0]);
    const old = note.text as StyledText | undefined;
    // The Note carries the post's tags too, as gramps-web's own blog does
    // (nothing here reads them, but a tree shared with gramps-web should
    // agree: take "Blog" off the Source and it comes off the Note).
    const oldTags = Array.isArray(note.tag_list) ? (note.tag_list as string[]) : [];
    const noteTags = await postTags(token, published, oldTags);
    const sameTags = noteTags.length === oldTags.length && noteTags.every((h) => oldTags.includes(h));
    if (!sameStyledText(old, text) || !sameTags) {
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
  const attribute_list = withMarkdownAttribute(source.attribute_list);
  await updateObject(token, SOURCE_VIEW, handle, { ...source, title, author, media_list, note_list: newNoteList, tag_list, attribute_list });
}
