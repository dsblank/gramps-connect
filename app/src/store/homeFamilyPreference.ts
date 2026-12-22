// The home family: a named bookmark for one family, beside the home person
// (homePersonPreference.ts). Kept the same way, per browser and per tree,
// so nothing in the tree changes. With none chosen it's the home person's
// own first family, else their first parents' family, and so follows a
// change of home person.
import { getToken, getTreeId } from "../auth/auth";
import { API_BASE } from "../config";
import { apiFetch } from "./apiFetch";
import { parseErrorMessage } from "./api";
import { getHomePersonHandle, loadLinkedPerson } from "./homePersonPreference";
import { STORAGE_KEYS } from "./storageKeys";

const STORAGE_KEY = STORAGE_KEYS.homeFamily;
/** How long a default is reused, so paging through a list filtered by
 * Env.HOME_FAMILY doesn't read the home person again for every page. */
const DEFAULT_TTL_MS = 30_000;

function readAll(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Same fallback key as homePersonPreference.ts. */
function treeKey(): string {
  return getTreeId() ?? "unknown";
}

/** The family chosen in this browser, or null when it's the default one. */
export function getChosenHomeFamily(): string | null {
  return readAll()[treeKey()] || null;
}

/** null goes back to the home person's own family. */
export function setHomeFamilyHandle(handle: string | null): void {
  const all = readAll();
  if (handle) all[treeKey()] = handle;
  else delete all[treeKey()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

async function fetchDefault(person: string, token?: string): Promise<string | null> {
  const res = await apiFetch(
    `${API_BASE}/api/people/${encodeURIComponent(person)}?keys=family_list,parent_family_list`,
    { headers: { Authorization: `Bearer ${token ?? (await getToken())}` } },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const { family_list: own, parent_family_list: parents } = (await res.json()) as { family_list?: string[]; parent_family_list?: string[] };
  return own?.[0] ?? parents?.[0] ?? null;
}

let lastDefault: { key: string; at: number; handle: Promise<string | null> } | null = null;

/** The home family's handle, or null when there's none: nothing chosen,
 * and no home person or one with no families. */
export async function resolveHomeFamily(token?: string): Promise<string | null> {
  const chosen = getChosenHomeFamily();
  if (chosen) return chosen;
  // On a first visit the home person may still be on its way.
  if (!getHomePersonHandle()) await loadLinkedPerson();
  const person = getHomePersonHandle();
  if (!person) return null;
  const key = `${treeKey()}:${person}`;
  if (lastDefault?.key !== key || Date.now() - lastDefault.at > DEFAULT_TTL_MS) {
    const entry = { key, at: Date.now(), handle: fetchDefault(person, token) };
    lastDefault = entry;
    entry.handle.catch(() => {
      if (lastDefault === entry) lastDefault = null;
    });
  }
  return lastDefault.handle;
}

/** Test hook. */
export function forgetDefaultHomeFamily(): void {
  lastDefault = null;
}
