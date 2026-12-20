// Zoom and pan for a Gramplet's Cairo drawings (the Cairo stand-in's
// surface.to_svg(), scripts/pyodide-stubs/cairo, marks its <svg> with
// data-gramplet-drawing). Done in the browser on the finished SVG, not by
// re-running the Gramplet: the drawing is vector, so it scales with no
// redraw. d3-zoom as in the tree and fan charts (drag to pan, with no limit
// on how far), except that a plain mouse wheel scrolls the Gramplet and
// Ctrl/Cmd + wheel (or a trackpad pinch) zooms: a drawing sits in a panel
// that scrolls, and zooming on a plain wheel took the wheel from the
// panel -- worse, d3-zoom lets a wheel turn through once the zoom is at
// either end, so the same wheel zoomed, then scrolled (#254). Plus a small
// -/+/fit control and,
// when the caller passes onExport, an "Export image" button (the same
// ChartExportDialog the other charts use). Double-click is left alone for
// the Gramplet's own use.
//
// The markup arrives through dangerouslySetInnerHTML (GrampletResultView's
// HtmlOutput), so this works on the DOM directly, after each render.
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import "d3-transition";
import { t } from "../i18n/i18n";

const MAX_ZOOM = 8;
const STEP = 1.5;

/** Wheel zoom only with Ctrl or Cmd held (a trackpad pinch arrives as a
 * wheel event with ctrlKey). Anything else as d3-zoom's own filter has it:
 * no Ctrl-drag, no right or middle button. */
function zoomFilter(event: MouseEvent | WheelEvent): boolean {
  if (event.type === "wheel") return event.ctrlKey || event.metaKey;
  return !event.ctrlKey && !event.button;
}

/** d3-zoom's own wheel step, but no more than one -/+ step per event: its
 * Ctrl speed-up suits a pinch's small deltas, while a Ctrl + mouse wheel
 * notch would otherwise zoom 4x at once. */
function wheelDelta(event: WheelEvent): number {
  const delta = -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002) * (event.ctrlKey ? 10 : 1);
  const limit = Math.log2(STEP);
  return Math.max(-limit, Math.min(limit, delta));
}

/** Ctrl/Cmd + wheel over a drawing never zooms the browser page, even when
 * the drawing is already zoomed all the way in or out (d3-zoom leaves
 * those events alone). */
function keepPageZoom(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}

/** Adds zoom and pan to every Cairo drawing inside `container`, and an
 * export button calling `onExport` with that drawing's `<svg>` when given.
 * Returns a function that removes it again. */
export function attachDrawingZoom(
  container: HTMLElement,
  onExport?: (svg: SVGSVGElement) => void,
): () => void {
  const cleanups: Array<() => void> = [];
  container.querySelectorAll<SVGSVGElement>("svg[data-gramplet-drawing]").forEach((svg) => {
    cleanups.push(setUp(svg, onExport));
  });
  return () => cleanups.forEach((undo) => undo());
}

/** Sets up one drawing. Safe to call again on a drawing set up before and
 * then cleaned up (React runs an effect, its cleanup, and the effect again
 * in development): the wrapper and content group are reused, and the zoom
 * starts again from fit. */
function setUp(svg: SVGSVGElement, onExport?: (svg: SVGSVGElement) => void): () => void {
  // Everything drawn goes into one group that carries the zoom. Marked
  // data-export-content too, so "Whole chart" export frames the drawing
  // itself rather than the current zoom (prepareSvg.ts).
  let content = svg.querySelector<SVGGElement>(":scope > g[data-zoom-content]");
  if (!content) {
    content = document.createElementNS("http://www.w3.org/2000/svg", "g");
    content.setAttribute("data-zoom-content", "");
    content.setAttribute("data-export-content", "");
    while (svg.firstChild) content.appendChild(svg.firstChild);
    svg.appendChild(content);
  }
  content.removeAttribute("transform");
  // Its shape, for growing to fit a Gramplet window (stWidgets.css).
  const box = svg.viewBox.baseVal;
  if (box && box.width > 0 && box.height > 0) {
    svg.style.setProperty("--drawing-ratio", String(box.width / box.height));
  }
  // The Cairo stand-in writes height:auto inline; stWidgets.css sets it
  // instead, so a Gramplet window can make the box taller than the
  // drawing's own shape (room to drag into).
  svg.style.removeProperty("height");

  let frame = svg.parentElement;
  if (!frame?.classList.contains("gramplet-drawing")) {
    frame = document.createElement("div");
    frame.className = "gramplet-drawing";
    svg.replaceWith(frame);
    frame.appendChild(svg);
  }
  frame.querySelector(":scope > .gramplet-drawing-controls")?.remove();
  const zoomContent = content;
  const zoomFrame = frame;

  const behavior: ZoomBehavior<SVGSVGElement, unknown> = zoom<SVGSVGElement, unknown>()
    .scaleExtent([1, MAX_ZOOM])
    // A click that moves a pixel or two is still a click (on a link), not a pan.
    .clickDistance(4)
    .filter(zoomFilter)
    .wheelDelta(wheelDelta)
    // No translateExtent: as in CFT's own Gramps view (and the tree and fan
    // charts), the drawing can be dragged past the frame's edges; Fit brings
    // it back.
    .on("zoom", (event) => {
      zoomContent.setAttribute("transform", event.transform.toString());
      zoomFrame.classList.toggle("zoomed", event.transform.k > 1);
    });
  const selection = select(svg);
  selection.call(behavior).on("dblclick.zoom", null);
  svg.addEventListener("wheel", keepPageZoom, { passive: false });

  const controls = document.createElement("div");
  controls.className = "gramplet-drawing-controls";
  const button = (label: string, title: string, action: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", (event) => {
      event.stopPropagation();
      action();
    });
    controls.appendChild(b);
  };
  button("−", t("Zoom out (Ctrl + scroll)"), () => selection.transition().duration(200).call(behavior.scaleBy, 1 / STEP));
  button("+", t("Zoom in (Ctrl + scroll)"), () => selection.transition().duration(200).call(behavior.scaleBy, STEP));
  button("⤢", t("Fit"), () => selection.transition().duration(200).call(behavior.transform, zoomIdentity));
  if (onExport) button("⭳", t("Export image"), () => onExport(svg));
  frame.appendChild(controls);

  return () => {
    selection.on(".zoom", null);
    svg.removeEventListener("wheel", keepPageZoom);
    selection.property("__zoom", null);
    controls.remove();
  };
}
