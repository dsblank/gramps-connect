/** The name of the screen the person is on ("home", "story", ...), taken
 * from the address; nothing after it, which could name a person or record. */
export function currentScreen(): string {
  const m = location.hash.match(/^#\/t\/[^/]+\/([^/?]+)/) ?? location.hash.match(/^#\/([^/?]+)/);
  return m?.[1] ?? "";
}
