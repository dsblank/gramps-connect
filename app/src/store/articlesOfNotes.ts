// Which articles some Notes are the text of. A record named in an article is
// linked from the article's Note, so "Referenced by" would list a plain Note;
// this finds the Source (title, author) that makes it an article.
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";
import { BLOG_VIEW } from "./views";

export interface ArticleOfNote {
  handle: string;
  gramps_id: string;
  title: string;
  note_list: string[];
}

/** Notes per request: each is a condition of its own in the query. */
const CHUNK = 50;

/** Note handle -> its article, for those that have one. */
export async function fetchArticlesOfNotes(noteHandles: string[], signal?: AbortSignal): Promise<Map<string, ArticleOfNote>> {
  const found = new Map<string, ArticleOfNote>();
  const token = await getToken();
  for (let i = 0; i < noteHandles.length; i += CHUNK) {
    // Handles are server-made ids with no quote characters.
    const chunk = noteHandles.slice(i, i + CHUNK);
    const res = await apiFetch(`${API_BASE}${BLOG_VIEW.endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        select: ["handle", "gramps_id", "title", "note_list"],
        where_expr: `(${chunk.map((h) => `'${h}' in note_list`).join(" or ")}) and (${BLOG_VIEW.baseFilter})`,
        limit: 200,
      }),
      signal,
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res));
    for (const article of ((await res.json()) as { items: ArticleOfNote[] }).items) {
      // Only its first Note is an article's text.
      const note = article.note_list?.[0];
      if (note && chunk.includes(note)) found.set(note, article);
    }
  }
  return found;
}
