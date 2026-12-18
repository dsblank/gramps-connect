// The map a blog post or report shows for `{{map place=<handle>}}`
// (styledText.ts's parseMapBlock): the place's own coordinates and zoom,
// read when the post is shown or turned into a PDF, so the note holds only
// which place.
import { getToken } from "../auth/auth";
import { fetchPlainObject } from "./objectsApi";
import { placeZoom } from "./placeZoom";
import { parseCoords } from "./visualData";
import { PLACE_VIEW } from "./views";
import { summaryLine } from "../components/related/summary";
import { MAP_CREDIT, MAP_PIN_COLOR } from "../components/MapPicture";
import { SNAPSHOT_H, SNAPSHOT_W, placeMapSnapshot } from "../components/placeMapSnapshot";
import { overlaysAmongRemote } from "./placeOverlays";

export interface PostMapInfo {
  handle: string;
  title: string;
  coords: [number, number];
  zoom: number;
  private: boolean;
  /** The place's map overlay files: drawn on its map, which is framed around them. */
  overlays: string[];
}

/** The place's spot and how close to look, or null when the place is gone
 * or has no usable coordinates (the block is then left out). */
export async function fetchPostMap(token: string, handle: string): Promise<PostMapInfo | null> {
  try {
    const place = await fetchPlainObject(token, PLACE_VIEW, handle);
    const coords = parseCoords(typeof place.lat === "string" ? place.lat : "", typeof place.long === "string" ? place.long : "");
    if (!coords) return null;
    const mediaHandles = Array.isArray(place.media_list)
      ? (place.media_list as { ref?: string }[]).map((m) => m.ref).filter((h): h is string => typeof h === "string")
      : [];
    return {
      handle,
      title: summaryLine("place", place) || "",
      coords,
      zoom: placeZoom(place.place_type),
      private: Boolean(place.private),
      overlays: await overlaysAmongRemote(mediaHandles).catch(() => []),
    };
  } catch {
    return null;
  }
}

export async function fetchPostMapNow(handle: string): Promise<PostMapInfo | null> {
  return fetchPostMap(await getToken(), handle);
}

export interface PostMapPicture {
  data: Uint8Array;
  format: "JPEG";
  width: number;
  height: number;
}

/** The map as a picture for the PDF: always the light basemap, since it is
 * printed. Null when it can't be drawn (offline, no WebGL). */
export async function postMapPicture(info: PostMapInfo): Promise<PostMapPicture | null> {
  const url = await placeMapSnapshot(info.coords[0], info.coords[1], false, info.zoom, { priority: "high", overlays: info.overlays });
  if (!url) return null;
  // The pin and the map credit are drawn over the picture on screen (as
  // SVG, MapPicture.tsx); a PDF needs them in the picture itself.
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  const k = canvas.width / SNAPSHOT_W;
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(k, k);
  // MapPicture.tsx's Pin, its point at the centre.
  ctx.fillStyle = MAP_PIN_COLOR;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.2;
  ctx.fill(new Path2D("M0 0c-5 -6 -8 -10 -8 -14a8 8 0 0 1 16 0c0 4 -3 8 -8 14z"));
  ctx.stroke(new Path2D("M0 0c-5 -6 -8 -10 -8 -14a8 8 0 0 1 16 0c0 4 -3 8 -8 14z"));
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(0, -14, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.font = `${9 * k}px system-ui, sans-serif`;
  const credit = MAP_CREDIT;
  const w = ctx.measureText(credit).width;
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.fillRect(canvas.width - w - 7 * k, canvas.height - 12 * k, w + 4 * k, 11 * k);
  ctx.fillStyle = "#333333";
  ctx.fillText(credit, canvas.width - w - 5 * k, canvas.height - 3.5 * k);
  const jpeg = canvas.toDataURL("image/jpeg", 0.9);
  const binary = atob(jpeg.slice(jpeg.indexOf(",") + 1));
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  return { data, format: "JPEG", width: canvas.width, height: canvas.height };
}
