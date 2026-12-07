// SHA-256 of some bytes, as lowercase hex. Use this instead of
// crypto.subtle.digest(): browsers only provide crypto.subtle on pages they
// treat as secure (https, or localhost), so on a server reached over plain
// http on a home network (tiny-host on a NAS or Umbrel, desktop with
// --host) it's missing. There it falls back to @noble/hashes, a small,
// audited, dependency-free implementation.
import { sha256 } from "@noble/hashes/sha2.js";

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = globalThis.crypto?.subtle
    ? new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))
    : sha256(bytes);
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
