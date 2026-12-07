// A random ID (a version 4 UUID), for filters, rules, Gramplet runs and
// anything else the app needs a fresh unique ID for. Use this instead of
// crypto.randomUUID(): browsers only provide that on pages they treat as
// secure (https, or localhost), so on a server reached over plain http on
// a home network (tiny-host on a NAS or Umbrel, desktop with --host) it
// doesn't exist and calling it throws. crypto.getRandomValues() is
// available everywhere, including workers, so the fallback builds the same
// kind of ID from it.

export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
