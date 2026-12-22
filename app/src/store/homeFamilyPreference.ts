// The home family: a named bookmark for one family, beside the home person
// (homePersonPreference.ts). Kept the same way, per browser and per tree,
// so nothing in the tree changes. The first time it's needed it's set to the
// home person's own first family, else their first parents' family. From
// then on it's a choice like any other: changing the home person leaves it
// alone.
import { getToken, getTreeId } from "../auth/auth";
import { API_BASE } from "../config";
import { apiFetch } from "./apiFetch";
import { parseErrorMessage } from "./api";
import { getHomePersonHandle, loadLinkedPerson } from "./homePersonPreference";
import { STORAGE_KEYS } from "./storageKeys";

const STORAGE_KEY = STORAGE_KEYS.homeFamily;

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

/** The home family kept in this browser, or null before there is one. */
export function getHomeFamilyHandle(): string | null {
  return readAll()[treeKey()] || null;
}

/** null forgets it, so resolveHomeFamily() starts again from the home
 * person as they are now. */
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

/** The home family's handle, setting it from the home person if there's
 * none yet. null when that gives nothing (no home person, or one with no
 * families), and then it's tried again next time. */
export async function resolveHomeFamily(token?: string): Promise<string | null> {
  const kept = getHomeFamilyHandle();
  if (kept) return kept;
  const tree = treeKey();
  // On a first visit the home person may still be on its way.
  if (!getHomePersonHandle()) await loadLinkedPerson();
  const person = getHomePersonHandle();
  const initial = person ? await fetchDefault(person, token) : null;
  // Picked, or the tree changed, while that was loading.
  if (treeKey() !== tree) return initial;
  const picked = getHomeFamilyHandle();
  if (picked) return picked;
  if (initial) {
    try {
      setHomeFamilyHandle(initial);
    } catch {
      // Storage full or blocked: worked out again next time.
    }
  }
  return initial;
}
