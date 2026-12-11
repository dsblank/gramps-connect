// The home person: a per-browser choice, or else the person an owner linked
// to this account.
//
// The choice is client-side only, not Gramps' own db.default_person (Edit >
// Set Home Person in Gramps desktop, /api/metadata/'s read-only
// default_person). Same per-browser, tree-scoped shape as gramps-web's
// GrampsjsHomePerson.js, kept in localStorage keyed by handle like every
// other Home-page item. An empty string records "No home person", so that
// choice also sticks when the account has a linked person.
//
// From gramps-web-api 3.27 an owner can link a user to a person in the tree
// (`person_handle` on /api/users/; only users who may edit other users can
// set it, so members can't link themselves). With no choice made in this
// browser, that person is the home person, on every device. The server
// answers null when the person is gone or not visible to this user. The
// link is read once per page load (loadLinkedPerson(), from App.tsx) and
// kept in sessionStorage, so synchronous readers such as the People list's
// first selection have it right away after a reload.
import { getToken, getTreeId } from "../auth/auth";
import { fetchOwnUser } from "./usersApi";
import { STORAGE_KEYS } from "./storageKeys";

const STORAGE_KEY = STORAGE_KEYS.homePerson;
const LINKED_KEY = STORAGE_KEYS.linkedPerson;

type HandleByTree = Record<string, string>;

function readAll(): HandleByTree {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as HandleByTree) : {};
  } catch {
    return {};
  }
}

function writeAll(all: HandleByTree): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

/** "unknown" (gramps-web's own fallback key, for consistency) covers a
 * session whose token carries no tree -- in practice only a treeless site
 * admin, since every other token names its tree (see auth.ts's getTreeId). */
function treeKey(): string {
  return getTreeId() ?? "unknown";
}

/** The person linked to this account in this tree, as last read. */
export function getLinkedPersonHandle(): string | null {
  try {
    const raw = sessionStorage.getItem(LINKED_KEY);
    if (!raw) return null;
    const linked = JSON.parse(raw) as { tree: string; handle: string | null };
    return linked.tree === treeKey() ? linked.handle : null;
  } catch {
    return null;
  }
}

/** Records the account's linked person (null: none), as read from the
 * server. */
export function setLinkedPersonHandle(handle: string | null): void {
  try {
    sessionStorage.setItem(LINKED_KEY, JSON.stringify({ tree: treeKey(), handle }));
  } catch {
    // Storage full or blocked: the link just isn't the fallback this time.
  }
}

/** This browser's choice for this tree: a handle, "" for "No home person",
 * or undefined when none was made. */
function ownChoice(): string | undefined {
  return readAll()[treeKey()];
}

export function getHomePersonHandle(): string | null {
  const own = ownChoice();
  if (own !== undefined) return own || null;
  return getLinkedPersonHandle();
}

/** Whether this browser's choice differs from the linked person, so "Back
 * to me" has somewhere to go back to. */
export function homePersonOverridesLinked(): boolean {
  const linked = getLinkedPersonHandle();
  return !!linked && ownChoice() !== undefined && ownChoice() !== linked;
}

export function setHomePersonHandle(handle: string): void {
  const all = readAll();
  all[treeKey()] = handle;
  writeAll(all);
}

/** No home person for this tree, even if the account has a linked one. */
export function clearHomePersonHandle(): void {
  const all = readAll();
  all[treeKey()] = "";
  writeAll(all);
}

/** Forgets this browser's choice: the linked person, if any, is the home
 * person again. */
export function resetHomePersonToLinked(): void {
  const all = readAll();
  delete all[treeKey()];
  writeAll(all);
}

let linkedLoad: Promise<void> | null = null;

/** Reads the account's linked person once per page load. Resolves (never
 * rejects) when done, so Home can wait for it before showing the home
 * person; on failure the last value read stays in place. An older server
 * has no `person_handle` field, which reads as no link. */
export function loadLinkedPerson(): Promise<void> {
  if (!linkedLoad) {
    linkedLoad = getToken()
      .then(fetchOwnUser)
      .then((user) => setLinkedPersonHandle(user.person_handle ?? null))
      .catch((err) => {
        console.error("linked person load failed", err);
        linkedLoad = null;
      });
  }
  return linkedLoad;
}

/** Test hook. */
export function resetLinkedPersonLoad(): void {
  linkedLoad = null;
}
