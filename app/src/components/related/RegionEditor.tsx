import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { clampPct } from "../../store/mediaCrop";

// Moving, resizing and drawing the box on an image, shared by
// MediaRegionDialog.tsx ("Select region") and ImageLightbox.tsx ("Change the
// box"), so a box is changed the same way in both.
//
// All coordinates are percent of the *rendered* image (0-100).

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
const OPPOSITE: Record<Corner, Corner> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };

// Below this (in percent of the image, either dimension), a drag reads as
// "clicked without meaning to draw anything" rather than a real region --
// dropped on pointer-up instead of saving a sliver nobody meant to crop to.
const MIN_SIZE_PCT = 2;

function cornerPoint(rect: number[], corner: Corner): { x: number; y: number } {
  const [x1, y1, x2, y2] = rect;
  return {
    x: corner === "nw" || corner === "sw" ? x1 : x2,
    y: corner === "nw" || corner === "ne" ? y1 : y2,
  };
}

type DragState =
  | { mode: "new"; start: { x: number; y: number } }
  | { mode: "move"; start: { x: number; y: number }; startRect: number[] }
  | { mode: "resize"; anchor: { x: number; y: number } };

/** The pointer handling. `image` is the element the percents are of;
 * `surface` the one given onPointerDown/Move/Up, which keeps the pointer
 * while dragging. With `keep`, a click or a sliver leaves the box as it was
 * rather than clearing it. */
export function useRegionDrag({ rect, setRect, image, surface, keep = false }: {
  rect: number[] | null;
  setRect: (rect: number[] | null) => void;
  image: RefObject<HTMLElement | null>;
  surface: RefObject<HTMLElement | null>;
  keep?: boolean;
}) {
  const drag = useRef<DragState | null>(null);
  const before = useRef<number[] | null>(null);
  /** The box as last dragged: `rect` can be a move behind when a quick drag ends. */
  const latest = useRef<number[] | null>(null);

  function put(next: number[] | null) {
    latest.current = next;
    setRect(next);
  }

  function point(e: ReactPointerEvent): { x: number; y: number } {
    const box = image.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return {
      x: clampPct(((e.clientX - box.left) / box.width) * 100),
      y: clampPct(((e.clientY - box.top) / box.height) * 100),
    };
  }

  function between(a: { x: number; y: number }, b: { x: number; y: number }): number[] {
    return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
  }

  function begin(e: ReactPointerEvent, state: DragState) {
    surface.current?.setPointerCapture(e.pointerId);
    before.current = rect;
    latest.current = rect;
    drag.current = state;
  }

  function onPointerDown(e: ReactPointerEvent) {
    const p = point(e);
    if (rect && p.x > rect[0] && p.x < rect[2] && p.y > rect[1] && p.y < rect[3]) {
      begin(e, { mode: "move", start: p, startRect: rect });
    } else {
      begin(e, { mode: "new", start: p });
      put([p.x, p.y, p.x, p.y]);
    }
  }

  function onCornerDown(e: ReactPointerEvent, corner: Corner) {
    e.stopPropagation();
    if (rect) begin(e, { mode: "resize", anchor: cornerPoint(rect, OPPOSITE[corner]) });
  }

  function onPointerMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    if (d.mode === "new") put(between(d.start, p));
    else if (d.mode === "resize") put(between(d.anchor, p));
    else {
      const [x1, y1, x2, y2] = d.startRect;
      const w = x2 - x1;
      const h = y2 - y1;
      const nx1 = Math.min(Math.max(x1 + (p.x - d.start.x), 0), 100 - w);
      const ny1 = Math.min(Math.max(y1 + (p.y - d.start.y), 0), 100 - h);
      put([nx1, ny1, nx1 + w, ny1 + h]);
    }
  }

  function onPointerUp() {
    if (!drag.current) return;
    const { mode } = drag.current;
    drag.current = null;
    const r = latest.current;
    // Moving can't make a box too small, however small it was already.
    if (mode === "move" || (r && r[2] - r[0] >= MIN_SIZE_PCT && r[3] - r[1] >= MIN_SIZE_PCT)) return;
    put(keep ? before.current : null);
  }

  return { onPointerDown, onPointerMove, onPointerUp, onCornerDown };
}

/** The box being changed, with a handle at each corner. `scale` is how far
 * the image is zoomed in: the handles and border stay the same size. */
export function RegionBox({ rect, onCornerDown, scale = 1 }: {
  rect: number[];
  onCornerDown: (e: ReactPointerEvent, corner: Corner) => void;
  scale?: number;
}) {
  const size = 14 / scale;
  return (
    <div
      style={{
        position: "absolute",
        left: `${rect[0]}%`, top: `${rect[1]}%`,
        width: `${rect[2] - rect[0]}%`, height: `${rect[3] - rect[1]}%`,
        border: `${2 / scale}px solid var(--mantine-color-blue-5)`,
        background: "rgba(34, 139, 230, 0.15)",
        boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.35)",
        cursor: "move",
      }}
    >
      {CORNERS.map((corner) => (
        <div
          key={corner}
          data-corner={corner}
          onPointerDown={(e) => onCornerDown(e, corner)}
          style={{
            position: "absolute",
            width: size, height: size,
            background: "var(--mantine-color-blue-5)",
            border: `${1 / scale}px solid white`,
            borderRadius: 2 / scale,
            top: corner === "nw" || corner === "ne" ? -size / 2 : undefined,
            bottom: corner === "sw" || corner === "se" ? -size / 2 : undefined,
            left: corner === "nw" || corner === "sw" ? -size / 2 : undefined,
            right: corner === "ne" || corner === "se" ? -size / 2 : undefined,
            cursor: corner === "nw" || corner === "se" ? "nwse-resize" : "nesw-resize",
          }}
        />
      ))}
    </div>
  );
}
