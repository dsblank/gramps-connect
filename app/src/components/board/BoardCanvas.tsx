// The Evidence Board's drawing surface: an SVG with zoom and pan (d3-zoom),
// drawing yarn, cards and pins through the board's skin (skin.ts), in the
// order a corkboard has them: cards, then the yarn over them, then the pins
// the yarn is tied to. A card being dragged is lifted above the yarn's
// pins... but under the yarn itself, so it stays visibly tied.
//
// It reports what the user does (select, move, resize, pull yarn) and keeps
// no board state of its own beyond the drag in progress and the view.
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { t } from "../../i18n/i18n";
import type { CaseSticky } from "../../store/board/caseFile";
import { connectionLabel, type Yarn } from "../../store/board/view";
import { BoardPhysics, jiggle, swingTransform, yarnPath, type YarnGeometry } from "./physics";
import type { BoardSkin, CardBox, CardView } from "./skin";
import { LIFTED_CLASS } from "./corkboard/corkboardSkin";
import { isStickyKey, selectedKeys, stickyKey, type BoardSelection } from "./selection";

export interface Point {
  x: number;
  y: number;
}

export { isStickyKey, selectedKeys, stickyKey, type BoardSelection } from "./selection";

export interface BoardCanvasHandle {
  fit: () => void;
  /** The board point at the middle of what's on screen. */
  center: () => Point;
  /** Pans and zooms out just enough to show `handles` (no-op if they're
   * already in view). */
  reveal: (handles: string[]) => void;
}

interface Props {
  skin: BoardSkin;
  cards: CardView[];
  positions: Record<string, Point>;
  yarn: Yarn[];
  /** Yarn added on this board and not saved yet (drawn dashed). */
  newYarn: Set<string>;
  /** Yarn snipped on this board and not saved yet (drawn cut). */
  cutYarn?: Yarn[];
  photoUrls: Record<string, string | null>;
  /** Map pictures for place cards, by handle. */
  mapUrls?: Record<string, string | null>;
  /** Sticky notes (hunches): dragged like cards, moved through onMove with
   * their stickyKey(), never tied with yarn. A pencilled line runs from a
   * note to each card it's about. */
  stickies?: CaseSticky[];
  /** A line drawn from sticky note `sticky`'s tape and let go over card
   * `card`: the note is about that card. */
  onStickyLink?: (sticky: string, card: string) => void;
  selection: BoardSelection;
  /** `additive`: Ctrl/Cmd or Shift was held (adds to, or takes out of,
   * what's selected). */
  onSelect: (selection: BoardSelection, additive?: boolean) => void;
  /** A box drawn with Shift+drag on the empty board: the cards and sticky
   * notes it touches, by key. `additive`: Ctrl/Cmd was held too. */
  onSelectMany?: (keys: string[], additive: boolean) => void;
  /** Cards (and sticky notes) moved, by key; `done` on the drop. Dragging
   * one of several selected moves them all. */
  onMove: (moves: Record<string, Point>, done: boolean) => void;
  onCycleSize: (handle: string) => void;
  /** Yarn pulled from `from`'s pin and let go over card `to` (or empty board, null). */
  onPull?: (from: string, to: string | null, at: Point, screen: Point) => void;
  /** Receives the canvas's commands (fit). */
  canvasRef?: (handle: BoardCanvasHandle | null) => void;
}

const reduceMotion = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function BoardCanvas(props: Props) {
  const { skin, cards, positions: cardPositions, yarn, newYarn, cutYarn = [], photoUrls, mapUrls = {}, stickies = [], onStickyLink, selection, onSelect, onSelectMany, onMove, onCycleSize, onPull, canvasRef } = props;
  const positions = useMemo(
    () => ({ ...cardPositions, ...Object.fromEntries(stickies.map((n) => [stickyKey(n.id), { x: n.x, y: n.y }])) }),
    [cardPositions, stickies],
  );
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [view, setView] = useState<ZoomTransform>(zoomIdentity.translate(80, 90));
  const viewRef = useRef(view);
  viewRef.current = view;
  const physics = useMemo(() => new BoardPhysics(reduceMotion), []);
  useEffect(() => () => physics.stop(), [physics]);
  const [dragging, setDragging] = useState<string | null>(null);
  /** A line being drawn: yarn from a card's pin, or from a sticky note's
   * tape (`from` is then its stickyKey()). */
  const [pull, setPull] = useState<{ from: string; to: Point } | null>(null);
  /** The Shift+drag selection box, in board coordinates. */
  const [band, setBand] = useState<{ a: Point; b: Point } | null>(null);
  /** The click that ends a selection box mustn't clear the selection. */
  const bandJustEnded = useRef(false);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const boxes = useMemo(
    () => ({ ...Object.fromEntries(cards.map((c) => [c.handle, skin.cardBox(c)])), ...Object.fromEntries(stickies.map((n) => [stickyKey(n.id), skin.stickyBox(n.text)])) }),
    [cards, stickies, skin],
  );
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;

  // New cards drop in and swing. (The ones there when the case opens are
  // set swinging once the board has zoomed to them: see openFit below.)
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const now = new Set([...cards.map((c) => c.handle), ...stickies.map((n) => stickyKey(n.id))]);
    for (const h of now) if (seen.current && !seen.current.has(h)) physics.dropIn(h);
    seen.current = now;
  }, [cards, stickies, physics]);

  // Zoom and pan: wheel anywhere; drag only on the empty board.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.15, 2.5])
      .extent((): [[number, number], [number, number]] => {
        const r = svg.getBoundingClientRect();
        return [[0, 0], [r.width || 1, r.height || 1]];
      })
      // Shift+drag draws a selection box instead of panning.
      .filter((e: Event) => e.type === "wheel" || (!(e.target as Element).closest("[data-nozoom]") && !(e as MouseEvent).button && !(e as MouseEvent).ctrlKey && !(e as MouseEvent).shiftKey))
      .on("zoom", (e: { transform: ZoomTransform }) => setView(e.transform));
    select(svg).call(z).on("dblclick.zoom", null);
    select(svg).call(z.transform, viewRef.current);
    zoomRef.current = z;
  }, []);

  /** `done` runs when the zoom has finished (or right away if there was
   * nothing to fit). */
  const fit = useCallback((done?: () => void) => {
    const svg = svgRef.current;
    const z = zoomRef.current;
    const handles = Object.keys(positionsRef.current).filter((h) => boxesRef.current[h]);
    const r = svg?.getBoundingClientRect();
    if (!svg || !z || !r || !handles.length || r.width < 50 || r.height < 50) {
      done?.();
      return;
    }
    const u = handles.reduce(
      (a, h) => {
        const p = positionsRef.current[h];
        const b = boxesRef.current[h];
        return [Math.min(a[0], p.x + b.x0), Math.min(a[1], p.y + b.y0 - 8), Math.max(a[2], p.x + b.x0 + b.w), Math.max(a[3], p.y + b.y0 + b.h)];
      },
      [Infinity, Infinity, -Infinity, -Infinity],
    );
    const pad = 48;
    const k = Math.min(1.25, (r.width - 2 * pad) / (u[2] - u[0]), (r.height - 2 * pad) / (u[3] - u[1]));
    const cx = (u[0] + u[2]) / 2;
    const cy = (u[1] + u[3]) / 2;
    const zoomIn = select(svg).transition().duration(450);
    if (done) zoomIn.on("end interrupt", done);
    zoomIn.call(z.transform, zoomIdentity.translate(r.width / 2 - cx * k, r.height / 2 - cy * k).scale(k));
  }, []);

  const center = useCallback((): Point => {
    const r = svgRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    if (!r) return { x: 0, y: 0 };
    return { x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - 60 - v.y) / v.k };
  }, []);

  const reveal = useCallback((handles: string[]) => {
    const svg = svgRef.current;
    const z = zoomRef.current;
    if (!svg || !z) return;
    const r = svg.getBoundingClientRect();
    const v = viewRef.current;
    const boxes = handles
      .filter((h) => positionsRef.current[h] && boxesRef.current[h])
      .map((h) => {
        const p = positionsRef.current[h];
        const b = boxesRef.current[h];
        return [p.x + b.x0, p.y + b.y0 - 8, p.x + b.x0 + b.w, p.y + b.y0 + b.h];
      });
    if (!boxes.length || r.width < 50) return;
    const m = 30 / v.k;
    const view = [-v.x / v.k, -v.y / v.k, (r.width - v.x) / v.k, (r.height - v.y) / v.k];
    if (boxes.every((b) => b[0] >= view[0] + m && b[1] >= view[1] + m && b[2] <= view[2] - m && b[3] <= view[3] - m)) return;
    const u = boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], view);
    const k = Math.min(v.k, r.width / (u[2] - u[0] + 120 / v.k), r.height / (u[3] - u[1] + 120 / v.k));
    select(svg).transition().duration(450).call(z.transform, zoomIdentity.translate(r.width / 2 - ((u[0] + u[2]) / 2) * k, r.height / 2 - ((u[1] + u[3]) / 2) * k).scale(k));
  }, []);

  useEffect(() => {
    canvasRef?.({ fit, center, reveal });
    return () => canvasRef?.(null);
  }, [canvasRef, fit, center, reveal]);

  // Fit once the board has a real size (it can start at 0x0 in a layout
  // that's still settling), and once cards have arrived.
  const fitted = useRef(false);
  /** The fit when the case opens: once the board has zoomed to its cards,
   * every one is set swinging, each its own way. */
  const openFit = useCallback(() => {
    fit(() => physics.stirAll(Object.keys(positionsRef.current)));
  }, [fit, physics]);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const r = svg.getBoundingClientRect();
      if (fitted.current || r.width < 50 || r.height < 50 || !Object.keys(positionsRef.current).length) return;
      fitted.current = true;
      setTimeout(openFit, 60);
    });
    ro.observe(svg);
    return () => ro.disconnect();
  }, [openFit]);
  useEffect(() => {
    if (!fitted.current && Object.keys(positions).length && svgRef.current && svgRef.current.getBoundingClientRect().width > 50) {
      fitted.current = true;
      setTimeout(openFit, 60);
    }
  }, [positions, openFit]);

  const toBoard = (clientX: number, clientY: number): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
  };

  const cardAt = (p: Point, except: string): string | null => {
    for (const [h, pos] of Object.entries(positionsRef.current)) {
      const b = boxesRef.current[h];
      if (h === except || !b || isStickyKey(h)) continue;
      if (p.x >= pos.x + b.x0 && p.x <= pos.x + b.x0 + b.w && p.y >= pos.y + b.y0 - 8 && p.y <= pos.y + b.y0 + b.h) return h;
    }
    return null;
  };

  const onCardDown = (e: ReactPointerEvent, handle: string, selectAs: BoardSelection = { kind: "card", id: handle }) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY };
    const from = positionsRef.current[handle];
    // A card that's one of several selected brings the rest along.
    const keys = selectedKeys(selectionRef.current);
    const group = keys.length > 1 && keys.includes(handle) ? keys.filter((k) => positionsRef.current[k]) : [handle];
    const froms = Object.fromEntries(group.map((k) => [k, positionsRef.current[k]]));
    const movesBy = (dx: number, dy: number) => Object.fromEntries(group.map((k) => [k, { x: froms[k].x + dx, y: froms[k].y + dy }]));
    let moved = false;
    let last = { x: e.clientX, t: performance.now() };
    let vx = 0;
    let at = from;
    let moves: Record<string, Point> = {};
    const attached = yarn.filter((y) => group.includes(y.a) || group.includes(y.b)).map((y) => y.id);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) {
        moved = true;
        physics.startDrag(handle);
        setDragging(handle);
      }
      const now = performance.now();
      vx = vx * 0.6 + ((ev.clientX - last.x) / Math.max(8, now - last.t)) * 1000 * 0.4;
      last = { x: ev.clientX, t: now };
      physics.dragSpeed(handle, vx);
      for (const id of attached) physics.kickYarn(id, Math.max(-25, Math.min(25, Math.abs(vx) * 0.005)));
      const k = viewRef.current.k;
      at = { x: from.x + dx / k, y: from.y + dy / k };
      moves = movesBy(dx / k, dy / k);
      onMove(moves, false);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved) {
        onSelect(selectAs, e.ctrlKey || e.metaKey || e.shiftKey);
        physics.kickCard(handle, jiggle(40));
        return;
      }
      physics.endDrag(handle, vx);
      setDragging(null);
      for (const [other, p] of Object.entries(positionsRef.current)) {
        if (group.includes(other)) {
          if (other !== handle) physics.kickCard(other, jiggle(30));
        } else if (Math.hypot(p.x - at.x, p.y - at.y) < 330) physics.kickCard(other, jiggle(22));
      }
      for (const id of attached) physics.kickYarn(id, 70);
      onMove(moves, true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onPinDown = (e: ReactPointerEvent, handle: string) => {
    if (e.button !== 0 || !onPull) {
      onCardDown(e, handle);
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    const start = toBoard(e.clientX, e.clientY);
    setPull({ from: handle, to: start });
    const move = (ev: PointerEvent) => setPull({ from: handle, to: toBoard(ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPull(null);
      const end = toBoard(ev.clientX, ev.clientY);
      if (Math.hypot(end.x - start.x, end.y - start.y) < 8) {
        onSelect({ kind: "card", id: handle }, ev.ctrlKey || ev.metaKey || ev.shiftKey);
        return;
      }
      const r = svgRef.current!.getBoundingClientRect();
      physics.kickCard(handle, jiggle(50));
      const target = cardAt(end, handle);
      if (target) physics.kickCard(target, jiggle(50));
      onPull(handle, target, end, { x: ev.clientX - r.left, y: ev.clientY - r.top });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Drawing a line from sticky note `id`'s tape to the card it's about. */
  const onTapeDown = (e: ReactPointerEvent, id: string) => {
    const key = stickyKey(id);
    if (e.button !== 0 || !onStickyLink) {
      onCardDown(e, key, { kind: "sticky", id });
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    const start = toBoard(e.clientX, e.clientY);
    setPull({ from: key, to: start });
    const move = (ev: PointerEvent) => setPull({ from: key, to: toBoard(ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPull(null);
      const end = toBoard(ev.clientX, ev.clientY);
      if (Math.hypot(end.x - start.x, end.y - start.y) < 8) {
        onSelect({ kind: "sticky", id }, ev.ctrlKey || ev.metaKey || ev.shiftKey);
        return;
      }
      const target = cardAt(end, key);
      if (!target) return;
      physics.kickCard(key, jiggle(40));
      physics.kickCard(target, jiggle(40));
      onStickyLink(id, target);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Shift+drag on the empty board: a box that selects every card and
   * sticky note it touches. */
  const onBoardDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !e.shiftKey || !onSelectMany) return;
    if (e.target !== svgRef.current && !(e.target as Element).hasAttribute("data-board-background")) return;
    e.preventDefault();
    const a = toBoard(e.clientX, e.clientY);
    setBand({ a, b: a });
    const move = (ev: PointerEvent) => setBand({ a, b: toBoard(ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setBand(null);
      const b = toBoard(ev.clientX, ev.clientY);
      const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
      // A click with Shift held isn't a box: leave it to the click.
      if ((x1 - x0) * viewRef.current.k < 4 && (y1 - y0) * viewRef.current.k < 4) return;
      bandJustEnded.current = true;
      setTimeout(() => (bandJustEnded.current = false), 0);
      const keys = Object.entries(positionsRef.current)
        .filter(([key, p]) => {
          const box = boxesRef.current[key];
          return box && p.x + box.x0 <= x1 && p.x + box.x0 + box.w >= x0 && p.y + box.y0 - 8 <= y1 && p.y + box.y0 + box.h >= y0;
        })
        .map(([key]) => key);
      onSelectMany(keys, ev.ctrlKey || ev.metaKey);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // --- drawing -----------------------------------------------------------------
  const showTags = view.k >= 0.5;
  const selectedSet = new Set(selectedKeys(selection));
  const pairCount: Record<string, number> = {};
  const yarnEls = yarn.map((y) => {
    const A = positions[y.a];
    const B = positions[y.b];
    if (!A || !B) return null;
    const pair = [y.a, y.b].sort().join("|");
    const i = (pairCount[pair] = (pairCount[pair] ?? 0) + 1) - 1;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const len = Math.hypot(dx, dy) || 1;
    const off = (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 26;
    const g: YarnGeometry = { x1: A.x, y1: A.y, x2: B.x, y2: B.y, ox: (-dy / len) * off, oy: (dx / len) * off, sag: Math.min(70, 8 + len * 0.09) };
    const { d, mx, my } = yarnPath(g, physics.wobble(y.id));
    const selected = selection?.kind === "yarn" && selection.id === y.id;
    const touchesSelected = selectedSet.has(y.a) || selectedSet.has(y.b);
    return (
      <g
        key={y.id}
        ref={(el) => physics.attachYarn(y.id, el, g)}
        data-nozoom
        style={{ cursor: "pointer" }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => {
          onSelect({ kind: "yarn", id: y.id });
          physics.kickYarn(y.id, 80);
        }}
      >
        {skin.renderYarn({ yarn: { ...y, label: connectionLabel(y.label) }, d, mx, my, selected, isNew: newYarn.has(y.id), cut: false, showTag: showTags || selected || touchesSelected })}
      </g>
    );
  });
  const cutEls = cutYarn.map((y) => {
    const A = positions[y.a];
    const B = positions[y.b];
    if (!A || !B) return null;
    const len = Math.hypot(B.x - A.x, B.y - A.y);
    const { d, mx, my } = yarnPath({ x1: A.x, y1: A.y, x2: B.x, y2: B.y, ox: 0, oy: 0, sag: Math.min(70, 8 + len * 0.09) });
    const selected = selection?.kind === "yarn" && selection.id === y.id;
    return (
      <g key={`cut-${y.id}`} data-nozoom style={{ cursor: "pointer" }} onPointerDown={(e) => e.stopPropagation()} onClick={() => onSelect({ kind: "yarn", id: y.id })}>
        {skin.renderYarn({ yarn: { ...y, label: connectionLabel(y.label) }, d, mx, my, selected, isNew: false, cut: true, showTag: true, ends: { x1: A.x, y1: A.y, x2: B.x, y2: B.y } })}
      </g>
    );
  });

  const cardEl = (c: CardView) => {
    const p = positions[c.handle];
    const box: CardBox | undefined = boxes[c.handle];
    if (!p || !box) return null;
    const selected = selectedSet.has(c.handle);
    return (
      <g
        key={c.handle}
        className={dragging === c.handle ? LIFTED_CLASS : undefined}
        transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
        data-nozoom
        data-card={c.handle}
        style={{ cursor: dragging === c.handle ? "grabbing" : "grab" }}
        onPointerDown={(e) => onCardDown(e, c.handle)}
        onDoubleClick={() => {
          onCycleSize(c.handle);
          physics.kickCard(c.handle, jiggle(70), 1.2);
        }}
      >
        <g ref={(el) => physics.attachCard(c.handle, el)} transform={swingTransform(physics.card(c.handle))}>
          {skin.renderCard(c, box, { selected, photoUrl: photoUrls[c.handle] ?? null, mapUrl: mapUrls[c.handle] ?? null })}
        </g>
      </g>
    );
  };
  const pinEl = (c: CardView) => {
    const p = positions[c.handle];
    if (!p) return null;
    return (
      <g
        key={`pin-${c.handle}`}
        transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
        data-nozoom
        style={{ cursor: onPull ? "crosshair" : "grab" }}
        onPointerDown={(e) => onPinDown(e, c.handle)}
      >
        <title>{t("Drag from here to tie yarn to another card")}</title>
        <circle r={16} fill="transparent" />
        {skin.renderPin(c)}
      </g>
    );
  };

  const stickyEl = (n: CaseSticky) => {
    const key = stickyKey(n.id);
    const box = boxes[key];
    if (!box) return null;
    return (
      <g
        key={key}
        className={dragging === key ? LIFTED_CLASS : undefined}
        transform={`translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`}
        data-nozoom
        style={{ cursor: dragging === key ? "grabbing" : "grab" }}
        onPointerDown={(e) => onCardDown(e, key, { kind: "sticky", id: n.id })}
      >
        <g ref={(el) => physics.attachCard(key, el)} transform={swingTransform(physics.card(key))}>
          {skin.renderSticky(n.text, box, { selected: selectedSet.has(key), placeholder: t("A hunch…") })}
        </g>
        {onStickyLink && (
          // The tape: drag from it to a card to say what the note is about.
          <rect x={-30} y={-22} width={60} height={24} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={(e) => onTapeDown(e, n.id)}>
            <title>{t("Drag from here to a card this note is about")}</title>
          </rect>
        )}
      </g>
    );
  };

  // A sticky note's lines start at its tape: a slight bow, so they read as
  // drawn by hand rather than ruled.
  const stickyLinkPath = (a: Point, b: Point) => {
    const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.06;
    const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.06;
    return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  };
  const stickyLinkEls = stickies.flatMap((n) =>
    (n.about ?? []).map((h) => {
      const B = positions[h];
      if (!B || isStickyKey(h)) return null;
      const highlighted = selectedSet.has(stickyKey(n.id)) || selectedSet.has(h);
      return (
        <g
          key={`about-${n.id}-${h}`}
          data-nozoom
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onSelect({ kind: "sticky", id: n.id })}
        >
          {skin.renderStickyLink(stickyLinkPath({ x: n.x, y: n.y - 10 }, B), { highlighted })}
        </g>
      );
    }),
  );

  const still = cards.filter((c) => c.handle !== dragging);
  const lifted = cards.find((c) => c.handle === dragging);
  let pullEl = null;
  if (pull && isStickyKey(pull.from) && positions[pull.from]) {
    const p = positions[pull.from];
    pullEl = skin.renderStickyLink(stickyLinkPath({ x: p.x, y: p.y - 10 }, pull.to), { highlighted: true });
  } else if (pull && positions[pull.from]) {
    const p = positions[pull.from];
    const len = Math.hypot(pull.to.x - p.x, pull.to.y - p.y);
    pullEl = skin.renderPull(yarnPath({ x1: p.x, y1: p.y, x2: pull.to.x, y2: pull.to.y, ox: 0, oy: 0, sag: Math.min(60, 4 + len * 0.08) }).d);
  }

  return (
    <svg
      ref={svgRef}
      className={skin.className}
      style={{ width: "100%", height: "100%", display: "block", userSelect: "none", touchAction: "none" }}
      onPointerDown={onBoardDown}
      onClick={(e) => {
        if (bandJustEnded.current) return;
        if (e.target === svgRef.current || (e.target as Element).hasAttribute("data-board-background")) onSelect(null);
      }}
    >
      <g transform={view.toString()}>{skin.renderBackground()}</g>
      {skin.renderLighting?.()}
      <g transform={view.toString()}>
        {still.map(cardEl)}
        {lifted && cardEl(lifted)}
        {stickyLinkEls}
        {stickies.filter((n) => stickyKey(n.id) !== dragging).map(stickyEl)}
        <g>{yarnEls}{cutEls}</g>
        {still.map(pinEl)}
        {lifted && pinEl(lifted)}
        {pullEl}
        {band && (
          <rect
            x={Math.min(band.a.x, band.b.x)}
            y={Math.min(band.a.y, band.b.y)}
            width={Math.abs(band.b.x - band.a.x)}
            height={Math.abs(band.b.y - band.a.y)}
            fill="var(--mantine-color-blue-filled)"
            fillOpacity={0.08}
            stroke="var(--mantine-color-blue-filled)"
            strokeWidth={1.5 / view.k}
            strokeDasharray={`${6 / view.k} ${4 / view.k}`}
            pointerEvents="none"
          />
        )}
        {stickies.filter((n) => stickyKey(n.id) === dragging).map(stickyEl)}
      </g>
    </svg>
  );
}
