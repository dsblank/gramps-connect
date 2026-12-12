// Draws a `chart` GrampletBlock (see types.ts) -- a plotly figure's plain
// JSON spec ({data, layout, ...}) -- with the app's own trusted, bundled
// plotly.js at /plotly.min.js. The Gramplet supplies only data; this file
// supplies the Plotly.newPlot() call. That's the whole point: the earlier
// path let `print(a plotly Figure)` emit plotly's own to_html()
// <div>+<script>, which GrampletResultView rebuilt and executed in the app's
// own page (reaching the viewer's token). Here the script that runs is ours,
// and the figure is inert data we hand to it.
//
// /plotly.min.js is a static, same-origin asset copy-wasm.mjs pre-bundles
// (not an API URL), so a plain <script src> injected by us -- never by
// Gramplet markup -- loads it once per page. A `script-src 'self'` CSP would
// still allow exactly this and nothing a Gramplet could add.
import { useEffect, useRef } from "react";

// Minimal shape of the globals plotly.js installs; we only touch these.
interface PlotlyGlobal {
  newPlot(el: HTMLElement, data: unknown[], layout?: Record<string, unknown>, config?: Record<string, unknown>): Promise<unknown>;
  purge(el: HTMLElement): void;
  Plots: { resize(el: HTMLElement): Promise<unknown> };
}
declare global {
  interface Window {
    Plotly?: PlotlyGlobal;
  }
}

const PLOTLY_SRC = "/plotly.min.js";
let plotlyLoader: Promise<PlotlyGlobal> | null = null;

/** Loads /plotly.min.js once for the page's lifetime, resolving to the global
 * it installs. Our own code, our own asset -- not anything a Gramplet can
 * influence. */
function loadPlotly(): Promise<PlotlyGlobal> {
  if (window.Plotly) return Promise.resolve(window.Plotly);
  if (plotlyLoader) return plotlyLoader;
  plotlyLoader = new Promise<PlotlyGlobal>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${PLOTLY_SRC}"]`);
    const onLoad = () => {
      if (window.Plotly) resolve(window.Plotly);
      else reject(new Error("plotly.js loaded but window.Plotly is missing"));
    };
    if (existing) {
      existing.addEventListener("load", onLoad, { once: true });
      existing.addEventListener("error", () => reject(new Error("failed to load " + PLOTLY_SRC)), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = PLOTLY_SRC;
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", () => reject(new Error("failed to load " + PLOTLY_SRC)), { once: true });
    document.head.appendChild(script);
  });
  return plotlyLoader;
}

export function ChartOutput({
  spec,
}: {
  spec: { data: unknown[]; layout?: Record<string, unknown> };
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Draw on mount / whenever the spec changes. The resize handling that
  // plotly's to_html() post_script used to inject (a debounced ResizeObserver
  // calling Plotly.Plots.resize) now lives here, in trusted code.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let first = true;

    loadPlotly()
      .then((Plotly) => {
        if (cancelled || !ref.current) return;
        // config.responsive:false -- we own resize via the observer below,
        // so plotly's own window-resize handler would only double-redraw.
        return Plotly.newPlot(el, spec.data ?? [], spec.layout ?? {}, { responsive: false }).then(() => {
          if (cancelled) return;
          observer = new ResizeObserver(() => {
            // Skip the observer's own first call (fires right after newPlot
            // at the size we just drew); debounce the rest so a burst of
            // nearby layout shifts collapses into one redraw.
            if (first) {
              first = false;
              return;
            }
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
              timer = null;
              if (!cancelled && el.offsetParent !== null) window.Plotly?.Plots.resize(el).catch(() => {});
            }, 150);
          });
          observer.observe(el);
        });
      })
      .catch((err) => {
        if (cancelled || !ref.current) return;
        el.textContent = "Could not draw chart: " + (err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (observer) observer.disconnect();
      if (window.Plotly && el) window.Plotly.purge(el);
    };
  }, [spec]);

  // Fixed height, same as the old to_html() default_height="450px": the panel
  // this sits in is content-driven, so a percentage height would collapse to
  // zero (see the old plotly hook's own note).
  return <div ref={ref} style={{ height: "450px", marginBottom: "var(--mantine-spacing-xs)" }} />;
}
