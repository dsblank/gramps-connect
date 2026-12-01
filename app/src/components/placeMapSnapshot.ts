// A still picture of the map around a place: on an Evidence Board place
// card at the Dossier size, and at the top of a place's Related pane
// (PlaceMapPicture.tsx). Board cards are SVG and move with the board, and a
// list pane can show many places in a row, so rather than a live map each,
// one hidden MapLibre map (the same basemap as View > Map) is moved to each
// place in turn and its canvas copied out.
// maplibre-gl is loaded only when the first picture is asked for.
import type { Map as MapLibreMap } from "maplibre-gl";
import { DEFAULT_PLACE_ZOOM } from "../store/placeZoom";

/** The picture's size on the card, in board units (CSS pixels at 100%). */
export const SNAPSHOT_W = 260;
export const SNAPSHOT_H = 140;
/** Drawn at 3x, so it stays sharp when the board is zoomed in. */
const PIXEL_RATIO = 3;
const TIMEOUT_MS = 20000;

const cache = new Map<string, Promise<string | null>>();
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

async function draw(lat: number, long: number, dark: boolean, zoom: number): Promise<string | null> {
  try {
    const map = await hiddenMap(dark);
    const settled = settle(map);
    map.jumpTo({ center: [long, lat], zoom });
    // Even when it's already there, so "idle" comes round again.
    map.triggerRepaint();
    const done = await settled;
    if (!done) return null;
    return map.getCanvas().toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}

/** A picture asked for and not started yet. Everyone asking for the same
 * picture shares one job; it's dropped if all of them stop waiting. */
interface Job {
  draw: () => Promise<string | null>;
  resolve: (url: string | null) => void;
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
  void job.draw().then((url) => {
    drawing = false;
    job.resolve(url);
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
}

/** A data: URL of the map centred on [lat, long] at `zoom` (placeZoom.ts,
 * from the place's type), or null if it can't be drawn (offline, no
 * WebGL) or stopped being wanted. One at a time, cached for the session. */
export function placeMapSnapshot(lat: number, long: number, dark: boolean, zoom: number = DEFAULT_PLACE_ZOOM, options: SnapshotOptions = {}): Promise<string | null> {
  const key = `${lat.toFixed(5)},${long.toFixed(5)},${zoom},${dark ? "d" : "l"}`;
  const high = options.priority === "high";
  const job = pending.get(key);
  let result = cache.get(key);
  if (job) {
    job.waiting++;
    job.high ||= high;
  } else if (!result) {
    let resolve!: (url: string | null) => void;
    result = new Promise<string | null>((r) => { resolve = r; });
    pending.set(key, { draw: () => draw(lat, long, dark, zoom), resolve, waiting: 1, high });
    // A failure isn't remembered, so the next look tries again.
    void result.then((url) => {
      if (!url && cache.get(key) === result) cache.delete(key);
    });
    cache.set(key, result);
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
