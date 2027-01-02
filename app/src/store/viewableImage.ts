// A Media object's image at full size, in a form the browser can draw.
// Browsers don't draw every image type a tree can hold: most show nothing
// for TIFF or JPEG 2000 (issue #445), and HEIC depends on the browser. The
// server reads many of those to make thumbnails, so for any type outside
// BROWSER_IMAGE_MIMES this asks it for a large converted copy instead.
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";

/** Image types every current browser draws itself. */
const BROWSER_IMAGE_MIMES = new Set([
  "image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/apng", "image/gif", "image/webp",
  "image/avif", "image/bmp", "image/x-ms-bmp", "image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon",
]);

/** Longest side of a converted copy, in pixels: enough to read a scanned
 * page zoomed in, without sending a huge scan whole. Never enlarges. */
const CONVERTED_SIZE = 4096;

export interface ViewableImage {
  blob: Blob;
  /** `blob` is the server's converted copy, not the stored file: fine to
   * show, but not what a Download should save. */
  converted: boolean;
}

/** The stored file when the browser can draw it, else a converted copy, else
 * (the server can't convert it either) the stored file after all: some
 * browsers draw more types than others. */
export async function fetchViewableImage(handle: string, token: string, signal?: AbortSignal): Promise<ViewableImage> {
  const base = `${API_BASE}/api/media/${encodeURIComponent(handle)}`;
  const init = { headers: { Authorization: `Bearer ${token}` }, signal };
  const original = await apiFetch(`${base}/file`, init);
  if (!original.ok) throw new Error(await parseErrorMessage(original));
  const mime = (original.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  if (mime.startsWith("image/") && !BROWSER_IMAGE_MIMES.has(mime)) {
    // The type is known from the headers, so the file itself (often a large
    // scan) needn't be downloaded.
    original.body?.cancel().catch(() => {});
    const copy = await apiFetch(`${base}/thumbnail/${CONVERTED_SIZE}`, init, { lane: "long" });
    if (copy.ok) return { blob: await copy.blob(), converted: true };
    const again = await apiFetch(`${base}/file`, init);
    if (!again.ok) throw new Error(await parseErrorMessage(again));
    return { blob: await again.blob(), converted: false };
  }
  return { blob: await original.blob(), converted: false };
}

/** fetchViewableImage() as a `blob:` URL, which the caller must revoke (see
 * authedFetch.ts). */
export async function fetchViewableImageUrl(handle: string, token: string): Promise<string> {
  return URL.createObjectURL((await fetchViewableImage(handle, token)).blob);
}
