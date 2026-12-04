// Opening Preferences from anywhere (e.g. a Citation's Format dialog's
// "Make one in Preferences"): UserMenu.tsx owns the dialog and listens
// here, so a caller needs no reference to it.

export interface PreferencesTarget {
  /** "general", or one of the tree's tabs (DisplaySettingsPanel's
   * TreeSection), e.g. "citations". */
  tab: string;
}

type Listener = (target: PreferencesTarget) => void;
const listeners = new Set<Listener>();

export function openPreferences(target: PreferencesTarget): void {
  for (const listener of listeners) listener(target);
}

export function subscribePreferencesRequests(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
