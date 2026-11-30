// Opening Tools > Check Media Files... from anywhere (the Media pane's
// missing-file notice): MenuBar.tsx owns the dialog and listens here, so a
// caller needs no reference to it. Same shape as preferencesOpener.ts.

type Listener = () => void;
const listeners = new Set<Listener>();

export function openMediaCheck(): void {
  for (const listener of listeners) listener();
}

export function subscribeMediaCheckRequests(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
