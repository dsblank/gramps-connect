/**
 * Labels ("[I0042] Leonard Webb") for people a filter rule stores by
 * handle (relationshipRules.ts's "people" values): for the rule's chips in
 * the Filters dialog and for the filter summaries (filterTreeSummary.ts),
 * also for a saved filter made on another browser.
 *
 * One module-level cache with a version for useSyncExternalStore, filled
 * from the person picker (rememberPersonLabel) and by one query per batch
 * of handles not seen yet (loadPersonLabels). A handle the server doesn't
 * return -- deleted, or private for this user -- is remembered as missing
 * (null), the same way the server's ancestors()/descendants() skip it.
 */

import { useEffect, useSyncExternalStore } from "react";
import { fetchPage } from "./api";
import { getToken } from "../auth/auth";
import { pickerResultLabel } from "../components/RefPickerField";
import { PERSON_VIEW } from "./views";

/** null: the server didn't return this person. */
const labels = new Map<string, string | null>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPersonLabelsVersion(): number {
  return version;
}

export function subscribePersonLabels(listener: () => void): () => void {
  return subscribe(listener);
}

/** The label, null for a person not found, undefined if not known yet. */
export function getPersonLabel(handle: string): string | null | undefined {
  return labels.get(handle);
}

export function rememberPersonLabel(handle: string, label: string): void {
  if (labels.get(handle) === label) return;
  labels.set(handle, label);
  emit();
}

/** Handles per query: keeps each `handle in [...]` well inside what the
 * server accepts in one request (same as chartFilters.ts). */
const CHUNK = 500;

/** Fetches the labels of any of `handles` not known or loading yet. */
export async function loadPersonLabels(handles: readonly string[]): Promise<void> {
  const wanted = [...new Set(handles)].filter((h) => !labels.has(h) && !loading.has(h));
  if (wanted.length === 0) return;
  for (const h of wanted) loading.add(h);
  try {
    const token = await getToken();
    for (let i = 0; i < wanted.length; i += CHUNK) {
      const chunk = wanted.slice(i, i + CHUNK);
      const whereExpr = `handle in [${chunk.map((h) => `'${h.replace(/['\\]/g, "")}'`).join(", ")}]`;
      const { page } = await fetchPage(PERSON_VIEW, token, null, false, whereExpr, undefined, chunk.length);
      const found = new Map(page.items.map((item) => [item.handle, pickerResultLabel("person", item)]));
      for (const h of chunk) labels.set(h, found.get(h) ?? null);
    }
  } catch (err) {
    // Left unknown, so a later call tries again; chips show "…" meanwhile.
    console.error("[filters] couldn't load people's names", err);
  } finally {
    for (const h of wanted) loading.delete(h);
    emit();
  }
}

/** Re-renders when labels arrive; loads any of `handles` not known yet. */
export function usePersonLabels(handles: readonly string[]): (handle: string) => string | null | undefined {
  useSyncExternalStore(subscribe, getPersonLabelsVersion);
  const key = handles.join(" ");
  useEffect(() => {
    if (key) void loadPersonLabels(key.split(" "));
  }, [key]);
  return getPersonLabel;
}
