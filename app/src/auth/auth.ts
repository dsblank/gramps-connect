// Session/token handling -- refresh-token rotation, close enough to
// gramps-web's Auth class (~/gramps/gramps-web/src/api.js: refresh dedup,
// expiry tolerance, 429 retry) to fix real-world expiry. Access tokens are
// short-lived (15 min, see gramps-web-api's JWT_ACCESS_TOKEN_EXPIRES) and
// refresh tokens are long-lived, so getToken() proactively refreshes ahead
// of expiry rather than waiting for a 401. A request that still carries an
// expired token -- it picked the token up just before the computer slept --
// gets one replay from apiFetch with a renewed one (renewRejectedToken).
import { login as apiLogin, refreshAccessToken as apiRefreshAccessToken } from "../store/api";
import { setTokenRenewer } from "../store/apiFetch";
import { fetchOwnUser } from "../store/usersApi";
import { API_BASE } from "../config";
import { STORAGE_KEYS } from "../store/storageKeys";

const STORAGE_KEY = STORAGE_KEYS.token;
const REFRESH_STORAGE_KEY = STORAGE_KEYS.refreshToken;
const USERNAME_STORAGE_KEY = STORAGE_KEYS.username;
const CLOCK_SKEW_STORAGE_KEY = STORAGE_KEYS.clockSkewMs;

// Refresh a little before the server would actually reject the token, so a
// request that starts just under the wire doesn't lose the race. Matches
// gramps-web's Auth._shouldRefresh tolerance.
const EXPIRY_TOLERANCE_MS = 60 * 1000;

function readStored(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // sessionStorage unavailable (private browsing etc.) -- the token
    // still works for this session, it just won't survive a reload.
  }
}

let cachedToken: string | null = readStored(STORAGE_KEY);
let cachedRefreshToken: string | null = readStored(REFRESH_STORAGE_KEY);
let cachedUsername: string | null = readStored(USERNAME_STORAGE_KEY);
// The server's clock minus ours, from the newest access token's `iat`
// (stamped by the server just before we received it). Expiry is judged on
// the server's clock: a browser a few minutes slow would otherwise keep
// sending a token the server already counts as expired.
let clockSkewMs = Number(readStored(CLOCK_SKEW_STORAGE_KEY)) || 0;
// Concurrent callers (runQuery's foreground fetch + background fill,
// several views polling at once) share one in-flight refresh instead of
// each racing the server with their own.
let refreshing: Promise<string> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** useSyncExternalStore snapshot: is there a session token right now? */
export function getAuthSnapshot(): boolean {
  return cachedToken !== null;
}

export async function login(username: string, password: string): Promise<void> {
  const { accessToken, refreshToken } = await apiLogin(username, password);
  adoptAccessToken(accessToken);
  cachedRefreshToken = refreshToken;
  cachedUsername = username;
  writeStored(REFRESH_STORAGE_KEY, refreshToken);
  writeStored(USERNAME_STORAGE_KEY, username);
  emit();
}

/** This session's refresh token, if logged in -- read-only accessor for
 * windowHandoff.ts's postMessage handoff to a window this tab opens for
 * itself. Prefer getToken() for making requests (it refreshes the access
 * token itself); this is only for handing the credential to another window
 * of the same app. */
export function getRefreshToken(): string | null {
  return cachedRefreshToken;
}

/** Logs in using an already-minted refresh token instead of a
 * username/password -- windowHandoff.ts's receiving side of "Open another
 * window" (UserMenu.tsx), so a tab opened from an already-logged-in one
 * doesn't re-prompt for credentials. Mirrors login()'s bookkeeping, but
 * recovers the username from the server (fetchOwnUser) since the caller
 * only has a token, not a typed username. Nothing is written until both
 * requests succeed, so a failed handoff (revoked token, offline) leaves the
 * session exactly as unauthenticated as it started -- falling through to
 * the normal LoginForm. */
export async function loginWithRefreshToken(refreshToken: string): Promise<void> {
  const accessToken = await apiRefreshAccessToken(refreshToken);
  const user = await fetchOwnUser(accessToken);
  adoptAccessToken(accessToken);
  cachedRefreshToken = refreshToken;
  cachedUsername = user.name;
  writeStored(REFRESH_STORAGE_KEY, refreshToken);
  writeStored(USERNAME_STORAGE_KEY, user.name);
  emit();
}

/** Replaces this session's tokens with a pair the server just issued in
 * place of the current ones -- ProfileDialog.tsx's own password change,
 * which on gramps-web-api v3.25.0+ ends the old refresh token (see
 * usersApi.ts's changeOwnPassword()). Without this, the next refresh would
 * get a 403 and sign the user out minutes after they changed their
 * password. */
export function adoptSessionTokens(accessToken: string, refreshToken: string): void {
  adoptAccessToken(accessToken);
  cachedRefreshToken = refreshToken;
  writeStored(REFRESH_STORAGE_KEY, refreshToken);
  emit();
}

/** Signs out and reloads the page -- every ViewStore (registry.ts) is a
 * module-level singleton that lives for the whole page session and never
 * re-validates itself once loaded (viewStore.ts's ensureLoaded() is a no-op
 * as soon as `this.db` is set), so without a reload, signing in as a
 * different user/tree right after would keep showing whichever rows were
 * already in memory from the old session -- same class of staleness
 * ManageTreesDialog.tsx/UserManagementPanel.tsx/ImportDialog.tsx etc.
 * already reload for after a tree-affecting change. */
export function logout({ toRoot = false }: { toRoot?: boolean } = {}): void {
  cachedToken = null;
  cachedRefreshToken = null;
  cachedUsername = null;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(REFRESH_STORAGE_KEY);
    sessionStorage.removeItem(USERNAME_STORAGE_KEY);
    sessionStorage.removeItem(CLOCK_SKEW_STORAGE_KEY);
  } catch {
    // nothing to clear
  }
  emit();
  if (toRoot) reloadAtRoot();
  else window.location.reload();
}

/** Reloads the app at its start page, dropping the tree and record in the
 * address (hash.ts's `#/t/<tree>/...`). For a change of tree or user --
 * switching trees, signing out -- where the old address belongs to the old
 * session: reloading it would only ask whether to stay on the new tree or
 * sign in to the old one (ForeignTreeDialog.tsx). Callers that want the
 * address kept (a session that expired, "sign in there") use a plain
 * reload. */
export function reloadAtRoot(): void {
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  window.location.reload();
}

/** The username entered at login, for comparing against a live-sync
 * notification's `changedBy` (see historyPoll.ts) to tell "I made this
 * change" from "someone else did". Not derived from the JWT: the token's
 * `sub` claim is the user's id (gramps-web-api's token.py:91 does
 * `identity=str(user_id)`), not their username, and carries no username
 * claim to fall back on either -- the server only resolves id -> username
 * when building the history response (history.py's get_user_dict()). */
export function getCurrentUsername(): string | null {
  return cachedUsername;
}

/** Keeps the cached username in sync after a self-service rename
 * (ProfileDialog.tsx's `name_new`) -- nothing else re-derives it from the
 * server, and ReloginDialog/history-poll comparisons both read it back via
 * getCurrentUsername(). */
export function setCurrentUsername(username: string): void {
  cachedUsername = username;
  writeStored(USERNAME_STORAGE_KEY, username);
}

/** The tree this session's token is scoped to (the `tree` claim from
 * gramps-web-api's token.py get_tokens), or null when it has none. A
 * signed-in user's token always carries one, in single-tree mode too:
 * util.py's get_tree_id_or_none() falls back to the configured tree's
 * directory name for a user with no tree of their own. Only a treeless
 * site admin on a multi-tree server gets none. Used by the cache-staleness
 * check (store/cacheMeta.ts) to tell one tree's cached rows from
 * another's, and by hash.ts to put the tree in every route. */
export function getTreeId(): string | null {
  if (!cachedToken) return null;
  const tree = decodeClaims(cachedToken)?.tree;
  return typeof tree === "string" ? tree : null;
}

/** Base64url without padding, the encoding gramps-api-client's
 * parse_api_key() expects for the URL half of a key. TextEncoder first so a
 * non-ASCII host doesn't throw out of btoa(). */
function base64url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A GRAMPS_WEB_API_KEY value for this session, or null when not logged in.
 *
 * Not a server-issued credential: gramps-web-api has no user-facing API key
 * of its own (its persistent access tokens, POST /users/-/access-tokens/,
 * are hardcoded to the anniversaries_ics scope and no endpoint consumes one
 * yet). The key is a client-side composition -- `<refresh token>*<base64url
 * of the API URL>` -- of exactly what gramps-api-client's mint_api_key()
 * builds after its own username/password login, so pasting this into
 * GRAMPS_WEB_API_KEY makes Client.from_env() work without a second login.
 *
 * That means the key IS this session's refresh token, which is
 * password-equivalent: gramps-web-api's JWT_REFRESH_TOKEN_EXPIRES is False
 * and signing out only clears it locally. From v3.25.0 (#1129) a password
 * change or disabling the user ends it (the refresh token carries a
 * token_version the change bumps); before that /token/refresh/ only checked
 * that the user still exists, so only deleting the account or rotating the
 * server's SECRET_KEY did. The UI offering this must say so. */
export function getApiKey(): string | null {
  if (!cachedRefreshToken) return null;
  return composeApiKey(cachedRefreshToken);
}

/** `<token>*<base64url of this server's API URL>` -- the GRAMPS_WEB_API_KEY
 * shape gramps-api-client's parse_api_key() reads. `token` is either a
 * refresh token (getApiKey() above) or a sync token from the API keys
 * section (store/apiKeysApi.ts); the client tells them apart by shape, a
 * JWT always containing "." and a sync token
 * (secrets.token_urlsafe) never. */
export function composeApiKey(token: string): string {
  // gramps-api-client needs an absolute URL, and API_BASE is empty for a
  // same-origin deployment -- resolve against the current page either way.
  // The `/api` suffix matches what the client appends to a bare host itself.
  const url = new URL(`${API_BASE}/api`, window.location.href).href;
  return `${token}*${base64url(url)}`;
}

/** Decodes a JWT's claims payload without pulling in a jwt-decode
 * dependency for the couple of fields this module reads. Returns null for
 * anything unparseable so callers treat it the same as "no claims info". */
function decodeClaims(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split(".")[1];
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function decodeExpMs(token: string): number | null {
  const claims = decodeClaims(token);
  return typeof claims?.exp === "number" ? claims.exp * 1000 : null;
}

/** Makes a just-received access token the session's, and re-measures
 * clockSkewMs from its `iat`. */
function adoptAccessToken(token: string): void {
  cachedToken = token;
  writeStored(STORAGE_KEY, token);
  const iat = decodeClaims(token)?.iat;
  if (typeof iat === "number") {
    clockSkewMs = iat * 1000 - Date.now();
    writeStored(CLOCK_SKEW_STORAGE_KEY, String(clockSkewMs));
  }
}

/** Checks the current access token's `permissions` claim (gramps-web-api's
 * token.py sets this from the user's role, see PERMISSIONS in auth/const.py)
 * for every permission name given -- true only if all are present. Reads
 * `cachedToken` directly rather than going through getToken(): this is used
 * to decide whether to *show* UI, not to make a request, so it doesn't need
 * to trigger a refresh -- false (hide the UI) is the right answer for "no
 * token yet" the same as for "token says no". */
export function hasPermissions(...perms: string[]): boolean {
  if (!cachedToken) return false;
  const claims = decodeClaims(cachedToken);
  const granted = claims?.permissions;
  if (!Array.isArray(granted)) return false;
  return perms.every((perm) => granted.includes(perm));
}

/** Whether the signed-in user's role is Guest -- the JWT carries no `role`
 * claim (only `permissions`, see hasPermissions() above), but ROLE_GUEST is
 * the only role gramps-web-api's PERMISSIONS table (auth/const.py) doesn't
 * grant ViewPrivate: every role from Member up inherits it. So "lacks
 * ViewPrivate" is exactly "is a guest" for any already-authenticated user.
 * Used to keep guests -- who can't be messaged and shouldn't message anyone
 * -- out of the Discussions UI; see Sidebar.tsx and knownUsers.ts. */
export function isGuest(): boolean {
  return !!cachedToken && !hasPermissions("ViewPrivate");
}

/** Whether the current access token is "fresh" -- minted directly by
 * login(), as opposed to reissued by the silent refresh in getToken()
 * (gramps-web-api's token.py sets `fresh=True` only on the former). Some
 * endpoints require this (`fresh_jwt_required`, e.g. deleting every object
 * in the tree) precisely so a stolen long-lived refresh token can't trigger
 * them -- callers should check this before attempting one, and re-collect
 * the password via login() if it's false. */
export function isTokenFresh(): boolean {
  if (!cachedToken) return false;
  return decodeClaims(cachedToken)?.fresh === true;
}

function isExpiringSoon(token: string): boolean {
  const expMs = decodeExpMs(token);
  return expMs === null || expMs < Date.now() + clockSkewMs + EXPIRY_TOLERANCE_MS;
}

async function refreshAccessToken(): Promise<string> {
  if (!cachedRefreshToken) {
    logout();
    throw new Error("not logged in");
  }
  try {
    const accessToken = await apiRefreshAccessToken(cachedRefreshToken);
    adoptAccessToken(accessToken);
    return accessToken;
  } catch (err) {
    // The refresh token itself is invalid, expired, or revoked -- no way
    // forward but a fresh login.
    logout();
    throw err;
  }
}

/** Unconditionally mints a fresh access token, bypassing getToken()'s
 * isExpiringSoon check -- for the rare case where the *server-side* facts a
 * cached token's claims were built from just changed for the caller
 * specifically: gramps-web-api's TokenRefreshResource re-derives both
 * `tree` and `permissions` from the database on every refresh (token.py's
 * get_tree_id_and_permissions()), not just extending the same claims, so
 * this is the only way to see a self-service tree/role change
 * (UserManagementPanel.tsx editing the caller's own row) reflected without
 * waiting out the access token's full 15-minute lifetime or forcing a
 * logout/login. */
export async function refreshTokenNow(): Promise<string> {
  return refreshAccessToken();
}

/** Returns the current session token, transparently refreshing it first if
 * it's expired or about to be. ViewStore only ever calls this after
 * App.tsx has gated the UI behind a successful login, so throwing here is a
 * loud "this shouldn't happen" rather than a silent undefined. */
export async function getToken(): Promise<string> {
  if (!cachedToken) throw new Error("not logged in");
  if (!isExpiringSoon(cachedToken)) return cachedToken;
  return refreshShared();
}

/** refreshAccessToken(), joined by every concurrent caller. */
function refreshShared(): Promise<string> {
  if (!refreshing) {
    refreshing = refreshAccessToken().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

/** apiFetch's 401 replay (setTokenRenewer): the token to retry a rejected
 * request with. One already replaced since the request picked it up just
 * gets the current one; the current one itself is refreshed -- the server
 * said no, whatever our clock thinks. Only ever for an access token: the
 * refresh request itself sends the refresh token, and a 401 there must not
 * come back here. Null (return the 401 as-is) once not logged in. */
async function renewRejectedToken(rejected: string): Promise<string | null> {
  if (!cachedToken || decodeClaims(rejected)?.type !== "access") return null;
  try {
    return rejected === cachedToken ? await refreshShared() : await getToken();
  } catch {
    return null;
  }
}

setTokenRenewer(renewRejectedToken);
