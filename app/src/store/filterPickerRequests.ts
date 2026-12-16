/**
 * "Open the Filters dialog with this rule added" -- from the selection
 * pane's "Filter by relatives ▾" (FilterByRelativesButton.tsx) to the
 * Filters dialog, which belongs to ListHeader.tsx, a sibling the button
 * can't reach. ListHeader takes the request (once), opens the dialog and
 * hands it the rule; the dialog adds it to the filter already applied.
 *
 * Module-level, like filterPickerState.ts: one request at a time, and
 * taking it clears it, so a ListHeader mounted later (another view, a
 * remount) never replays an old one.
 */

export interface FilterRuleRequest {
  /** Distinct per request, so the dialog adds each rule once. */
  id: number;
  viewKey: string;
  presetId: string;
  values: Record<string, string>;
  /** The id of a rule row to take out of the filter's top level as this
   * one goes in: "Relatives of bookmarked people" replaces the Bookmarked
   * rule (or a relationship rule, which the new one then starts from)
   * rather than narrowing it with AND. */
  replacing?: string;
}

let pending: FilterRuleRequest | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

export function requestFilterRule(
  viewKey: string, presetId: string, values: Record<string, string>, replacing?: string,
): void {
  pending = { id: nextId++, viewKey, presetId, values, replacing };
  for (const listener of listeners) listener();
}

export function subscribeFilterRuleRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The pending request for `viewKey`, cleared as it's returned; null if
 * there's none for that view. */
export function takeFilterRuleRequest(viewKey: string): FilterRuleRequest | null {
  if (!pending || pending.viewKey !== viewKey) return null;
  const request = pending;
  pending = null;
  return request;
}
