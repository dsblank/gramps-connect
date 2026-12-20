// The records a picker offers under "Recent" before anything is typed
// (RecordPicker.tsx): the ones this user picked most recently in a picker
// of that type, or created (draftStack.ts's save, addMedia.ts's uploads),
// then the ones they opened most recently (Visited,
// visitedHistory.ts). Picking the same source for citation after citation,
// or adding the person just looked at as a child, then takes one click
// instead of a search.
//
// Kept in the browser per tree and user, like Visited: gramps-web-api has
// no per-user storage.
import { getCurrentUsername, getTreeId } from "../auth/auth";
import { STORAGE_KEYS } from "./storageKeys";
import { getVisits } from "./visitedHistory";

const STORAGE_KEY = STORAGE_KEYS.recentPicks;

/** Picks kept per type. */
const MAX_PICKS = 20;

/** How many a picker shows. */
export const RECENT_LIMIT = 5;

type PicksByType = Record<string, string[]>;

function storageKey(): string {
  return `${getTreeId() ?? "unknown"}:${getCurrentUsername() ?? ""}`;
}

function readAll(): Record<string, PicksByType> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getPicks(type: string): string[] {
  const list = readAll()[storageKey()]?.[type];
  return Array.isArray(list) ? list.filter((h): h is string => typeof h === "string") : [];
}

/** Puts `handle` first among `type`'s recent picks. */
export function recordPick(type: string, handle: string): void {
  if (!type || !handle) return;
  const all = readAll();
  const key = storageKey();
  const mine = { ...(all[key] ?? {}) };
  mine[type] = [handle, ...getPicks(type).filter((h) => h !== handle)].slice(0, MAX_PICKS);
  all[key] = mine;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: the pick just isn't remembered.
  }
}

/** Handles of `type`'s recent records, most recent first: picks, then
 * visits, without repeats. `limit` caps the list; callers ask for a few
 * extra when some may be filtered out. */
export function getRecentHandles(type: string, limit: number = RECENT_LIMIT): string[] {
  const visited = getVisits().filter((v) => v.type === type).map((v) => v.handle);
  return [...new Set([...getPicks(type), ...visited])].slice(0, limit);
}
