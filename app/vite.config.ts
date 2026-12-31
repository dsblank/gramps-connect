/// <reference types="vitest/config" />
import { defaultClientConditions, defaultServerConditions, defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// Reported by Help > System Information (see src/vite-env.d.ts). Imported
// here, in the config, rather than from src/ -- that would bundle the whole
// file, dependency list and all, into the client. An import (unlike the
// createRequire() this used to be) makes package.json one of the config's
// own dependencies, so the dev server restarts itself on a version bump
// instead of reporting whatever version it started with until restarted
// by hand.
import pkg from "./package.json" with { type: "json" };
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  // Workspace packages (packages/story) export their TypeScript source under
  // a "source" condition and a built dist/ otherwise; this app compiles
  // the source, so it never needs a dist/ build. Setting conditions replaces
  // Vite's defaults, so they're listed too; `ssr` is what the tests and
  // vite-node scripts use.
  resolve: { conditions: ["source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // The repo's own gramplet-store/, which the dev server's Gramplet Store
    // reads instead of the published one (grampletStore.ts). Unused, and
    // dropped, in a production build.
    __GRAMPLET_STORE_DIR__: JSON.stringify(fileURLToPath(new URL("../gramplet-store", import.meta.url))),
  },
  // The browsers Vite 5 built for. Vite 8's own default leaves out older
  // ones, such as Safari before 16.4, that people may still have.
  build: {
    target: ["es2020", "edge88", "firefox78", "chrome87", "safari14"],
    // Not Vite 8's default, Lightning CSS: for the browsers above it rewrites
    // light-dark() into variables that only it defines, and only where it
    // sees a plain `color-scheme: light dark`. Mantine sets color-scheme
    // through a variable, so every light-dark() color was lost (#425).
    // scripts/check-built-css.mjs checks this in CI.
    cssMinify: "esbuild",
  },
  // Default worker output format ("iife") can't code-split -- pyodideWorker.ts
  // (PoC, see src/pyodidePoc/) imports "pyodide", whose loader dynamically
  // imports Node builtins that Vite splits into their own externalized
  // chunks, which only the "es" format supports emitting for a worker entry.
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: [
      // Workspace-linked @gramps-connect/gramps-date ships raw .ts with no
      // "exports" map -- excluding it from Vite's dependency pre-bundler
      // avoids stale-pre-bundle HMR issues when it changes (see PLAN.md's
      // notes on this package's build-less setup).
      "@gramps-connect/gramps-date",
      // maplibre-gl (the Map view) spawns a web worker to parse vector
      // tiles and GeoJSON, found at runtime via `new Worker(new URL(
      // `./${name}`, import.meta.url))` -- a template literal, which Vite's
      // static asset scanner can't see, so it never emits the worker file
      // and the map is left with no worker at all, dev server or
      // `vite build` alike (see the setWorkerUrl() call in MapCanvas.tsx,
      // which is the actual fix -- this exclude alone does not solve it).
      // Pre-bundled instead of excluded, this failed differently but just
      // as silently: Vite rewrote the worker entry into an ESM module and
      // served it as .vite/deps/maplibre-gl-worker.mjs, which the *classic*
      // worker maplibre-gl falls back to constructing can't parse, so it
      // dies on its first `import` with no error reaching the page. Either
      // way the symptom is a map that looks *almost* fine: raster basemap
      // tiles need no worker and draw normally, while everything that does
      // need one silently never loads -- the style's own vector layers (no
      // roads, borders or labels) and our places source alike, with
      // isSourceLoaded() stuck false and not one .pbf ever requested.
      "maplibre-gl",
    ],
  },
  test: {
    // Plain store/logic tests (*.test.ts) stay on this default "node" --
    // cheaper, and the vast majority of this suite. A component-rendering
    // test (*.test.tsx) opts into a real DOM itself, via a leading
    // `// @vitest-environment jsdom` comment (Vitest's own per-file
    // override) rather than flipping the default here: a global jsdom
    // environment would slow down every one of the *.test.ts files for no
    // benefit, since none of them touch the DOM. (Vitest has no
    // `environmentMatchGlobs` config option -- confirmed against the
    // installed version's own type declarations -- so this is the only
    // per-file mechanism available; requires no config of its own beyond
    // the "jsdom" package being installed.)
    environment: "node",
    // The slowest tests take 4-5 s when every core is busy, too close to the
    // default limit of 5 s.
    testTimeout: 15_000,
    setupFiles: ["./src/testSetup.ts"],
    include: ["src/**/__tests__/*.test.{ts,tsx}"],
  },
});
