// Talks to gramps-web-api's fast, SQL-pushed-down POST /api/<type>/query/
// endpoints (keyset-paginated, where_expr filtering, count support) --
// ported from the original Layer 2/3 spike's browser.ts (fetchPage; since
// removed, see git history).
import { plainLimitMessage } from "./treeLimits";
import { API_BASE } from "../config";
import { toOrderByWire, toSelectEntry } from "./sql";
import { fetchServerState } from "./cacheMeta";
import { supportsOrderByStrings, withOrderByFallback } from "./serverCapabilities";
import type { ColumnConfig, OrderBy, ViewConfig } from "./views";
import { apiFetch } from "./apiFetch";
import { plainQueryLimitMessage } from "./queryLimitMessage";
import { GoqlEnvError, withGoqlEnv } from "./goqlEnv";

import { getI18nSnapshot, t } from "../i18n/i18n";
import { N_ } from "../i18n/marker";
// Server-side max (see QueryBodyArgs.limit's Range(min=1, max=1000) in
// gramps-web-api's object_query.py) -- fewer round trips for a fixed
// dataset size than the default limit=50.
export const PAGE_SIZE = 1000;

export type QueryItem = Record<string, unknown> & { handle: string };

export interface QueryPage {
  items: QueryItem[];
  next_after: string | null;
}

export async function login(username: string, password: string): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await apiFetch(`${API_BASE}/api/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const message = await parseErrorMessage(res);
    if (message === "This tree is temporarily disabled") {
      throw new Error(t("This family tree is switched off at the moment. Ask its owner, or whoever runs this server."));
    }
    if (message === "Invalid username or password") throw new Error(t("The username or password isn't right."));
    throw new Error(message || `${t("Sign in")}: ${res.status}`);
  }
  const { access_token, refresh_token } = await res.json();
  return { accessToken: access_token as string, refreshToken: refresh_token as string };
}

/** Asks whether this server still needs its first account, and if so returns
 * the one-time token that lets the sign-in page create it (gramps-web-api's
 * POST /api/token/create_owner/). The server only issues one while no
 * account exists at all; otherwise it answers 405 "Users already exist".
 * Anything but a token -- 405, an older server without the POST form, a
 * network error -- means "show the normal sign-in", so this never throws. */
export async function requestFirstAccountToken(): Promise<string | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/token/create_owner/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (res.status !== 201) return null;
    const { access_token } = await res.json();
    return typeof access_token === "string" ? access_token : null;
  } catch {
    return null;
  }
}

/** Emails a one-time link for choosing a new password, if there is such an
 * account with an email address; the server doesn't say. Needs no sign-in. */
export async function requestPasswordReset(username: string): Promise<void> {
  // The language of the email and the page its link opens.
  const { lang } = getI18nSnapshot();
  const locale = lang.length <= 5 ? `?locale=${encodeURIComponent(lang)}` : "";
  const res = await apiFetch(
    `${API_BASE}/api/users/${encodeURIComponent(username)}/password/reset/trigger/${locale}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export interface FirstAccount {
  username: string;
  password: string;
  email: string;
  fullName: string;
}

/** Creates the server's first account with the token from
 * requestFirstAccountToken() (POST /api/users/<name>/create_owner/). On a
 * multi-tree server it is a site admin, who can then create trees and
 * invite others. */
export async function createFirstAccount(token: string, account: FirstAccount): Promise<void> {
  const res = await apiFetch(
    `${API_BASE}/api/users/${encodeURIComponent(account.username)}/create_owner/`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        email: account.email,
        full_name: account.fullName,
        password: account.password,
      }),
    }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

/** Exchanges the (long-lived) refresh token for a new access token. Gramps-
 * web-api rejects this with 401/422 once the refresh token itself is
 * invalid, or 403 (v3.25.0+) once a password change or disabling the user
 * has ended it -- the caller's only recourse at that point is a
 * fresh login. */
export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const res = await apiFetch(`${API_BASE}/api/token/refresh/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${refreshToken}` },
  });
  if (!res.ok) {
    throw new Error(`token refresh failed: ${res.status} ${await res.text()}`);
  }
  const { access_token } = await res.json();
  return access_token as string;
}

/** What each tree-locking task (gramps-web-api v3.24.0+'s LOCK_WRITE and
 * search-index locks) is called in a "something is already running"
 * message -- a phrase that fits "<it> is still running". */
const LOCKED_TASK_LABELS: Record<string, string> = {
  import_file: N_("An import"),
  import_media_archive: N_("A media import"),
  restore_backup: N_("A backup restore"),
  restore_backup_archive: N_("A backup restore"),
  create_backup: N_("A backup"),
  check_repair_database: N_("Check and Repair"),
  upgrade_database_schema: N_("A database upgrade"),
  delete_objects: N_("A delete"),
  search_reindex_full: N_("A search index rebuild"),
  // gramps-web-api v3.24.0 only; v3.25.0 removed semantic search
  search_reindex_full_semantic: N_("A search index rebuild"),
};

/** A 409 `task_locked` (gramps-web-api v3.24.0+: a tree-changing task, or
 * a second full reindex, while another one runs) names only the blocking
 * task's id -- looked up here so the message can say what it is, who
 * started it and when. Falls back to the server's own message if the
 * lookup fails (e.g. a Member can't see another user's task). */
export async function describeTaskLocked(serverMessage: string, taskId: unknown): Promise<string> {
  const fallback = t("{message}. Try again once it has finished.").replace("{message}", serverMessage);
  if (typeof taskId !== "string") return fallback;
  try {
    // Dynamic: auth.ts imports this module, so a static import would be a cycle.
    const { getToken, getCurrentUsername } = await import("../auth/auth");
    const res = await apiFetch(`${API_BASE}/api/tasks/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${await getToken()}` },
    });
    if (!res.ok) return fallback;
    const task = (await res.json()) as { name?: string; user_name?: string; created_at?: string };
    const what = t((task.name && LOCKED_TASK_LABELS[task.name]) || "Another task");
    const by = task.user_name && task.user_name !== getCurrentUsername() ? task.user_name : "";
    const started = task.created_at ? new Date(task.created_at) : null;
    const at = started && !Number.isNaN(started.getTime())
      ? started.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "";
    const sentence = by && at ? t("{task} (started by {user} at {time}) is still running on this tree. Try again once it has finished.")
      : by ? t("{task} (started by {user}) is still running on this tree. Try again once it has finished.")
      : at ? t("{task} (started at {time}) is still running on this tree. Try again once it has finished.")
      : t("{task} is still running on this tree. Try again once it has finished.");
    return sentence.replace("{task}", what).replace("{user}", by).replace("{time}", at);
  } catch {
    return fallback;
  }
}

export async function parseErrorMessage(res: Response): Promise<string> {
  // QueryLangError etc. come back as {"error": {"code", "message"}} --
  // surface .message (e.g. "invalid syntax: ...") rather than the raw
  // envelope, falling back to the raw body if it's not that shape.
  const body = await res.text();
  try {
    const parsed = JSON.parse(body);
    if (parsed?.error?.type === "task_locked" && typeof parsed.error.message === "string") {
      return describeTaskLocked(parsed.error.message, parsed.error.task?.id);
    }
    // A 422 from request validation says which field and why under
    // error.messages.json ({"where_expr": ["unknown field 'brith' on
    // Person -- known fields: ..."]}); that beats the headline
    // ("Invalid 'where_expr'") whenever it's there.
    // A list field (select, order_by) nests one level deeper, keyed by
    // the bad entry's position: {"select": {"1": ["invalid select entry ..."]}}.
    const fieldMessages = parsed?.error?.messages?.json;
    const firstMessage = (value: unknown, depth: number): string | null => {
      if (typeof value === "string") return value || null;
      if (Array.isArray(value)) return firstMessage(value[0], depth);
      if (value && typeof value === "object" && depth > 0) {
        for (const inner of Object.values(value)) {
          const found = firstMessage(inner, depth - 1);
          if (found) return found;
        }
      }
      return null;
    };
    const fieldMessage = firstMessage(fieldMessages, 2);
    // the 10,000-record limit of the family and place functions, in plain words
    if (fieldMessage) return plainQueryLimitMessage(fieldMessage);
    if (typeof parsed?.error?.message === "string") return plainLimitMessage(parsed.error.message);
    // A bare flask abort(422) etc. carries no message, just flask-smorest's
    // default {"code": 422, "status": "Unprocessable Entity"} -- a status
    // line reads better than that envelope (e.g. report options the server
    // rejects without saying why, gramps-web-api >= v3.23.0's #1007).
    if (typeof parsed?.message === "string") return parsed.message;
    if (typeof parsed?.status === "string") {
      return `Request rejected by the server (${res.status} ${parsed.status})`;
    }
    return body;
  } catch {
    // A gateway/app-server failure (e.g. gunicorn killing a worker mid
    // request on a slow/large upload -- see deploy/docker-compose.yml's
    // GUNICORN_TIMEOUT) returns an HTML error page, not JSON. Dumping
    // that markup verbatim into a notification/dialog is worse than a
    // plain status line.
    if (/^\s*<(!doctype|html)/i.test(body)) {
      return `Server error (${res.status} ${res.statusText || "request failed"})`;
    }
    return body;
  }
}

// The order_by form a rejected request taught us (see queryWithOrderBy()),
// which beats the version guess from then on.
let learnedOrderByStrings: boolean | null = null;

/** Whether this server takes `order_by` as strings -- what an earlier
 * retry learned, else a guess from the memoized /api/metadata/ every view
 * already fetched. Can't tell (metadata failed) counts as no, the form
 * every older server takes. */
export async function orderByStringsSupported(): Promise<boolean> {
  if (learnedOrderByStrings !== null) return learnedOrderByStrings;
  try {
    return supportsOrderByStrings((await fetchServerState()).webApiVersion);
  } catch {
    return false;
  }
}

/** POST a /query/ request whose body `build` makes for a given order_by
 * form (see sql.ts's toOrderByWire()), retrying once in the other form if
 * the server rejects this one (serverCapabilities.ts's
 * withOrderByFallback()). */
export async function queryWithOrderBy(
  url: string,
  token: string,
  build: (strings: boolean) => Record<string, unknown>
): Promise<Response> {
  return withOrderByFallback(
    await orderByStringsSupported(),
    async (strings) =>
      apiFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        // `env` for any Env.NAME the expression uses (goqlEnv.ts).
        body: JSON.stringify(await withGoqlEnv(build(strings), token)),
      }),
    (strings) => {
      learnedOrderByStrings = strings;
    }
  );
}

/** Tests only: forget what a retry learned. */
export function resetLearnedOrderBy(): void {
  learnedOrderByStrings = null;
}

export async function fetchPage(
  view: ViewConfig,
  token: string,
  after: string | null,
  wantCount: boolean,
  whereExpr: string | null,
  // views.ts's defaultOrderBy(), inlined: importing views.ts here would
  // close an import cycle (displaySettings -> api -> views -> placeIndex
  // -> displaySettings).
  orderBy: OrderBy[] = view.defaultOrderBy?.() ?? view.orderBy,
  // Overridable for callers that only want the X-Total-Count header (see
  // ViewStore.globalRankOfItem(), a count-only "rows before this one"
  // query) and don't care about `items` itself -- the server still requires
  // limit >= 1 (QueryBodyArgs.limit's Range(min=1, ...)), so this can't go
  // to 0, but 1 keeps that response payload minimal.
  limit: number = PAGE_SIZE,
  // Overridable for a caller that only reads a handful of a view's columns
  // (e.g. homeStats.ts's fetchRecentlyChanged, which never shows the rest of
  // what DataTable would) -- selecting only what's actually read saves the
  // server the JSON-extraction work for every other column, not just the
  // response bytes. Defaults to every column, i.e. what a ViewStore/DataTable
  // caller needs.
  columns: ColumnConfig[] = view.columns
): Promise<{ page: QueryPage; totalCount: number | null }> {
  const res = await queryWithOrderBy(`${API_BASE}${view.endpoint}`, token, (strings) => ({
    select: ["handle", ...columns.map(toSelectEntry)],
    order_by: toOrderByWire(orderBy, strings),
    limit,
    after: after ?? undefined,
    count: wantCount,
    where_expr: whereExpr || undefined,
  }));
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const totalCountHeader = res.headers.get("X-Total-Count");
  return {
    page: await res.json(),
    totalCount: totalCountHeader ? parseInt(totalCountHeader, 10) : null,
  };
}

/** A single-row equivalent of fetchPage(), used by applyLiveChange() to
 * refetch exactly the row a notification names. Gramps handles are
 * server-generated alphanumeric IDs with no quote/escape characters, so
 * splicing one into a where_expr string like this is safe. */
export async function fetchByHandle(view: ViewConfig, token: string, handle: string): Promise<QueryItem | null> {
  const { page } = await fetchPage(view, token, null, false, `handle == "${handle}"`);
  return page.items[0] ?? null;
}

/** Tries one GOQL `select` expression against `view`'s endpoint (a single
 * row): null when the server accepts it, else its error message. For the
 * Columns dialog's check before saving, and for finding which custom
 * column broke a list's query. */
export async function testGoqlSelect(view: ViewConfig, token: string, expr: string): Promise<string | null> {
  let body;
  try {
    body = await withGoqlEnv({ select: ["handle", `${expr} as value`], limit: 1, where_expr: view.baseFilter || undefined }, token);
  } catch (err) {
    if (err instanceof GoqlEnvError) return err.message;
    throw err;
  }
  const res = await apiFetch(`${API_BASE}${view.endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (res.ok) return null;
  // GOQL quotes the whole entry, including the " as value" added above --
  // drop that prefix so the message is about what the person typed.
  return (await parseErrorMessage(res)).replace(/^invalid select entry .*? as value['"]: /s, "");
}
