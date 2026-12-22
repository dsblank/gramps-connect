// Still pictures of the map: around one place (an Evidence Board place
// card, a place's Related pane, the Places hierarchy's tiles), or fitted
// to a set of places (pinMapSnapshot: the places inside a place, for
// PinMapPicture.tsx). Board cards are SVG and move with the board, and a
// grid can show many places at once, so rather than a live map each, one
// hidden MapLibre map (the same basemap as View > Map) is moved to each
// picture in turn and its canvas copied out, one at a time.
// maplibre-gl is loaded only when the first picture is asked for.
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Feature } from "geojson";
import { getToken } from "../auth/auth";
import { fetchAuthedBlobUrl } from "../store/authedFetch";
import { fetchShapesInYear, fetchAllKmlImageOverlays } from "../store/kmlMedia";
import { overlayBounds, type Bounds } from "../store/placeOverlays";
import { DEFAULT_PLACE_ZOOM } from "../store/placeZoom";

/** The picture's size on the card, in board units (CSS pixels at 100%). */
export const SNAPSHOT_W = 260;
export const SNAPSHOT_H = 140;
/** Drawn at 3x, so it stays sharp when the board is zoomed in. */
const PIXEL_RATIO = 3;
const TIMEOUT_MS = 20000;

const cache = new Map<string, Promise<unknown>>();
let mapPromise: Promise<{ map: MapLibreMap; dark: boolean; setDark: (dark: boolean) => Promise<void> }> | null = null;

async function hiddenMap(dark: boolean) {
  if (!mapPromise) {
    mapPromise = (async () => {
      const [maplibregl, { mapStyleUrl }] = await Promise.all([import("maplibre-gl"), import("./visuals/mapStyles")]);
      const container = document.createElement("div");
      // Off screen but laid out, so WebGL draws it.
      Object.assign(container.style, { position: "fixed", left: "-10000px", top: "0", width: `${SNAPSHOT_W}px`, height: `${SNAPSHOT_H}px`, pointerEvents: "none" });
      container.setAttribute("aria-hidden", "true");
      document.body.appendChild(container);
      const map = new maplibregl.Map({
        container,
        style: mapStyleUrl(dark, null),
        center: [0, 0],
        zoom: DEFAULT_PLACE_ZOOM,
        interactive: false,
        attributionControl: false,
        pixelRatio: PIXEL_RATIO,
        fadeDuration: 0,
        canvasContextAttributes: { preserveDrawingBuffer: true },
      });
      await new Promise<void>((resolve) => map.once("style.load", () => resolve()));
      const state = {
        map,
        dark,
        setDark: async (next: boolean) => {
          if (state.dark === next) return;
          state.dark = next;
          map.setStyle(mapStyleUrl(next, null));
          await new Promise<void>((resolve) => map.once("style.load", () => resolve()));
        },
      };
      return state;
    })();
    mapPromise.catch(() => {
      mapPromise = null;
    });
  }
  const state = await mapPromise;
  await state.setDark(dark);
  return state.map;
}

function settle(map: MapLibreMap): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), TIMEOUT_MS);
    map.once("idle", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/** Sets the hidden map to `width` x `height` CSS pixels, when it isn't. */
function resizeTo(map: MapLibreMap, width: number, height: number): void {
  const container = map.getContainer();
  if (container.clientWidth === width && container.clientHeight === height) return;
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  map.resize();
}

/** The most a picture zooms in to fit a small overlay (a single building's
 * plan would otherwise fill the frame with no streets round it). */
const OVERLAY_MAX_ZOOM = 18;
const OVERLAY_PADDING = 16;
const SHAPE_COLOR = "#c0392b";
const SNAP_SOURCE = "snapshot-overlay";

/** Draws a place's overlays on the hidden map: its shapes (outlines, routes,
 * points) and the old maps laid over it, in their own stacking order. The
 * Maps view's own look on a map of no particular year, without its
 * per-session switches.
 * Returns what was added's cleanup, since the one hidden map is shared by
 * every picture. */
async function addOverlays(map: MapLibreMap, kmlHandles: string[]): Promise<() => void> {
  const [features, images, token] = await Promise.all([
    fetchShapesInYear(kmlHandles, null).catch(() => [] as Feature[]),
    fetchAllKmlImageOverlays(kmlHandles).catch(() => []),
    getToken(),
  ]);
  const layers: string[] = [];
  const sources: string[] = [];
  const urls: string[] = [];
  const cleanup = () => {
    for (const id of layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of sources) if (map.getSource(id)) map.removeSource(id);
    for (const url of urls) URL.revokeObjectURL(url);
  };
  try {
    // Old maps first, so shapes draw on top of them.
    const ordered = [...images].sort((a, b) => kmlHandles.indexOf(a.kmlHandle) - kmlHandles.indexOf(b.kmlHandle) || a.order - b.order);
    for (const [i, overlay] of ordered.entries()) {
      const id = `${SNAP_SOURCE}-image-${i}`;
      const url = await fetchAuthedBlobUrl(`/api/media/${encodeURIComponent(overlay.imageHandle)}/file`, token);
      urls.push(url);
      map.addSource(id, { type: "image", url, coordinates: overlay.corners });
      sources.push(id);
      map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": overlay.opacity } });
      layers.push(id);
    }
    if (features.length) {
      map.addSource(SNAP_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features } });
      sources.push(SNAP_SOURCE);
      const colour = ["coalesce", ["get", "color"], SHAPE_COLOR] as unknown as string;
      map.addLayer({
        id: `${SNAP_SOURCE}-fill`, type: "fill", source: SNAP_SOURCE, filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": colour, "fill-opacity": ["coalesce", ["to-number", ["get", "opacity"]], 0.25] },
      });
      map.addLayer({
        id: `${SNAP_SOURCE}-line`, type: "line", source: SNAP_SOURCE,
        filter: ["any", ["==", ["geometry-type"], "Polygon"], ["==", ["geometry-type"], "LineString"]],
        paint: { "line-color": colour, "line-width": 2 },
      });
      map.addLayer({
        id: `${SNAP_SOURCE}-point`, type: "circle", source: SNAP_SOURCE, filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 4, "circle-color": colour, "circle-stroke-width": 1, "circle-stroke-color": "#ffffff" },
      });
      layers.push(`${SNAP_SOURCE}-fill`, `${SNAP_SOURCE}-line`, `${SNAP_SOURCE}-point`);
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}

/** `bounds` grown to be symmetrical about the place, so a picture framed on
 * it keeps the place in the middle. */
export function centredOn(bounds: Bounds, lat: number, long: number): Bounds {
  const dLng = Math.max(Math.abs(bounds[0] - long), Math.abs(bounds[2] - long), 1e-4);
  const dLat = Math.max(Math.abs(bounds[1] - lat), Math.abs(bounds[3] - lat), 1e-4);
  return [long - dLng, Math.max(-85, lat - dLat), long + dLng, Math.min(85, lat + dLat)];
}

async function draw(
  lat: number, long: number, dark: boolean, zoom: number, overlays: string[] = [], size: [number, number] = [SNAPSHOT_W, SNAPSHOT_H],
): Promise<string | null> {
  let cleanup: (() => void) | null = null;
  try {
    const map = await hiddenMap(dark);
    resizeTo(map, size[0], size[1]);
    // With overlays the picture is framed around them, whatever their size,
    // and not at the zoom a kind of place would otherwise get.
    let bounds: Bounds | null = null;
    if (overlays.length) {
      bounds = await overlayBounds(overlays);
      if (bounds) cleanup = await addOverlays(map, overlays).catch(() => null);
    }
    const settled = settle(map);
    // The place stays at the centre, where the pin is drawn: the zoom is the
    // one that fits the overlays on both sides of it.
    const camera = bounds && cleanup
      ? map.cameraForBounds(centredOn(bounds, lat, long), { padding: OVERLAY_PADDING, maxZoom: OVERLAY_MAX_ZOOM })
      : undefined;
    map.jumpTo({ center: [long, lat], zoom: camera?.zoom ?? zoom });
    // Even when it's already there, so "idle" comes round again.
    map.triggerRepaint();
    const done = await settled;
    if (!done) return null;
    return map.getCanvas().toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  } finally {
    cleanup?.();
  }
}

/** A picture asked for and not started yet. Everyone asking for the same
 * picture shares one job; it's dropped if all of them stop waiting. */
interface Job {
  draw: () => Promise<unknown>;
  resolve: (result: unknown) => void;
  waiting: number;
  high: boolean;
}

/** Waiting jobs by key, oldest first. */
const pending = new Map<string, Job>();
let drawing = false;

/** Draws the next picture: the oldest high-priority one, else the oldest. */
function pump(): void {
  if (drawing) return;
  let next: [string, Job] | undefined;
  for (const entry of pending) {
    if (entry[1].high) { next = entry; break; }
    next ??= entry;
  }
  if (!next) return;
  const [key, job] = next;
  pending.delete(key);
  drawing = true;
  void job.draw().then((result) => {
    drawing = false;
    job.resolve(result);
    pump();
  });
}

export interface SnapshotOptions {
  /** "high" for a picture someone is looking at by itself (a place's side
   * panel), drawn before any waiting "low" ones (tiles in a grid). */
  priority?: "high" | "low";
  /** Aborted when the picture is no longer wanted (a tile scrolled out of
   * view): a picture nobody is waiting for any more isn't drawn. */
  signal?: AbortSignal;
  /** The place's map overlay files (placeOverlays.ts's placeOverlayHandles):
   * drawn on the picture, which is then framed around them. */
  overlays?: string[];
  /** The picture's size in CSS pixels; a place card's by default. */
  size?: [number, number];
}

/** Queues a picture under `key` (shared by everyone asking for the same
 * one), drawn one at a time and cached for the session. Null when it
 * can't be drawn or stopped being wanted. */
function enqueue<T>(key: string, drawIt: () => Promise<T | null>, options: SnapshotOptions): Promise<T | null> {
  const high = options.priority === "high";
  const job = pending.get(key);
  let result = cache.get(key) as Promise<T | null> | undefined;
  if (job) {
    job.waiting++;
    job.high ||= high;
  } else if (!result) {
    let resolve!: (value: T | null) => void;
    const created = new Promise<T | null>((r) => { resolve = r; });
    result = created;
    pending.set(key, { draw: drawIt, resolve: resolve as (value: unknown) => void, waiting: 1, high });
    // A failure isn't remembered, so the next look tries again.
    void created.then((value) => {
      if (!value && cache.get(key) === created) cache.delete(key);
    });
    cache.set(key, created);
    pump();
  }
  const { signal } = options;
  if (signal && pending.has(key)) {
    const stop = () => {
      const waitingJob = pending.get(key);
      if (!waitingJob || --waitingJob.waiting > 0) return;
      pending.delete(key);
      cache.delete(key);
      waitingJob.resolve(null);
    };
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  }
  return result!;
}

/** A data: URL of the map centred on [lat, long] at `zoom` (placeZoom.ts,
 * from the place's type), or null if it can't be drawn (offline, no
 * WebGL) or stopped being wanted. One at a time, cached for the session. */
export function placeMapSnapshot(lat: number, long: number, dark: boolean, zoom: number = DEFAULT_PLACE_ZOOM, options: SnapshotOptions = {}): Promise<string | null> {
  const overlays = options.overlays ?? [];
  const size = options.size ?? [SNAPSHOT_W, SNAPSHOT_H];
  const key = `${lat.toFixed(5)},${long.toFixed(5)},${zoom},${dark ? "d" : "l"},${size.join("x")},${overlays.join("+")}`;
  return enqueue(key, () => draw(lat, long, dark, zoom, overlays, size), options);
}

// ---- fitted to several places ----------------------------------------------

/** The pin map's size, in CSS pixels: wider than a place's own picture, to
 * spread a set of places out. */
export const PIN_MAP_W = 480;
export const PIN_MAP_H = 220;
/** Room kept round the edge of the fit, so a pin (drawn upward from its
 * spot) isn't cut off. */
const PIN_MAP_PADDING = { top: 28, bottom: 12, left: 16, right: 16 };

export interface PinMapSnapshot {
  url: string;
  /** Where each of the points falls on the picture, in the same order, in
   * CSS pixels of PIN_MAP_W x PIN_MAP_H. */
  positions: [number, number][];
  /** Where `extra` (the enclosing place's own spot) falls, when given. */
  extraPosition: [number, number] | null;
}

async function drawFitted(points: [number, number][], extra: [number, number] | null, dark: boolean, maxZoom: number): Promise<PinMapSnapshot | null> {
  try {
    const map = await hiddenMap(dark);
    resizeTo(map, PIN_MAP_W, PIN_MAP_H);
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const [lat, long] of points) {
      west = Math.min(west, long); east = Math.max(east, long);
      south = Math.min(south, lat); north = Math.max(north, lat);
    }
    const camera = map.cameraForBounds([[west, south], [east, north]], { padding: PIN_MAP_PADDING, maxZoom });
    if (!camera) return null;
    const settled = settle(map);
    map.jumpTo(camera);
    map.triggerRepaint();
    if (!(await settled)) return null;
    const at = ([lat, long]: [number, number]): [number, number] => {
      const point = map.project([long, lat]);
      return [point.x, point.y];
    };
    return {
      url: map.getCanvas().toDataURL("image/jpeg", 0.85),
      positions: points.map(at),
      extraPosition: extra ? at(extra) : null,
    };
  } catch {
    return null;
  }
}

/** A picture of the map fitted to `points` ([lat, long]), zoomed in no
 * further than `maxZoom`, with where each point (and `extra`, not part of
 * the fit) falls on it; null as for placeMapSnapshot. Same queue and
 * cache. */
export function pinMapSnapshot(points: [number, number][], extra: [number, number] | null, dark: boolean, maxZoom: number, options: SnapshotOptions = {}): Promise<PinMapSnapshot | null> {
  if (!points.length) return Promise.resolve(null);
  const round = ([lat, long]: [number, number]) => `${lat.toFixed(5)},${long.toFixed(5)}`;
  const key = `pins:${maxZoom},${dark ? "d" : "l"},${extra ? round(extra) : "-"}|${points.map(round).join(";")}`;
  return enqueue(key, () => drawFitted(points, extra, dark, maxZoom), options);
}
