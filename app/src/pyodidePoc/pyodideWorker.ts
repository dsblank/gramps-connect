// See types.ts for what this PoC is for. Module worker (loaded via
// `new Worker(new URL(...), { type: "module" })` in PyodidePocPanel.tsx) so
// it can `import "pyodide"` directly -- Vite bundles the loader, while the
// actual asm/wasm/stdlib data files are fetched at runtime from indexURL
// (public/pyodide/, populated by scripts/copy-wasm.mjs).
import { loadPyodide, type PyodideInterface } from "pyodide";
import { API_BASE } from "../config";
import { AUTO_AWAIT_PY } from "./autoAwait";
import { OBJECT_QUERY_ENDPOINTS, grampletOrderBy, objectEndpointBase } from "./objectEndpoints";
import { preprocessPipInstalls } from "./pipInstall";
import { CHANGES_BOOTSTRAP_PY } from "./changesBootstrap";
import { ST_BOOTSTRAP_PY } from "./stBootstrap";
import { SESSION_EXPIRED_TEXT } from "./workerMessages";
import type { ChangeGroup, GrampletBlock, PyodideWorkerRequest, TransactionItem, PyodideWorkerResponse, RunGrampletRequest } from "./types";
import { apiFetch, MAX_RETRIES, retryDelayMs } from "../store/apiFetch";
import { DEFAULT_IN_LAW_PATTERN, getRelationshipPaths, type PathPerson, type ServerPath } from "../store/relationshipPath";
import { supportsOrderByStrings, withOrderByFallback } from "../store/serverCapabilities";
import { newId } from "../newId";
import {
  LIST_ENV_NAMES, SELECTED_ENV_NAME, SELECTION_ENV_NAME, envNamesIn, type GoqlEnv,
} from "../store/goqlEnvNames";

// Loaded once per worker instance and reused across messages -- the ~14MB
// fetch + WASM instantiation is a several-hundred-ms-to-few-seconds cost
// not worth paying per run.
let pyodidePromise: Promise<PyodideInterface> | null = null;
function getPyodide(): Promise<PyodideInterface> {
  if (!pyodidePromise) {
    // No `stdout` option -- a Gramplet's own print() calls are captured by
    // BOOTSTRAP_PY's own redefined print() (see pyodideWorker's BOOTSTRAP_PY
    // below), not this JS-level hook, so they land in call order alongside
    // html()/row() output instead of a separate side channel always shown
    // first regardless of when they were actually printed. Whatever else
    // still writes to real stdout (Pyodide's own bootstrap-time chatter,
    // an uncaught low-level warning, ...) just falls through to the
    // default console.log -- fine for a Gramplet dev tool with nothing
    // else consuming this worker's console.
    pyodidePromise = loadPyodide({ indexURL: "/pyodide/" });
  }
  return pyodidePromise;
}

// Pyodide's own CDN fallback for a package missing from indexURL --
// confirmed live by tracing pyodide.asm.mjs's PackageManager -- only fires
// when its internal IN_NODE check is true. In a real browser (main thread
// or Worker, no difference), that branch unconditionally rethrows the
// local 404 instead, so `pyodide.loadPackagesFromImports()` never reaches
// cdn.jsdelivr.net at all -- a package scripts/copy-wasm.mjs hasn't
// pre-fetched into public/pyodide/ is permanently, deterministically
// unavailable there, not just occasionally flaky. (This is exactly why a
// plain Node test script -- IN_NODE true -- "just works" for a package
// this app's browser build can't actually reach.) What follows is our own
// explicit, environment-independent replacement for that fallback: it
// never depends on Pyodide's internal branching, so it behaves the same
// under Node and in the real Worker.
interface LockPackage {
  file_name: string;
  imports: string[];
  depends: string[];
}
interface LockFile {
  packages: Record<string, LockPackage>;
}

let lockFilePromise: Promise<LockFile> | null = null;
function getLockFile(): Promise<LockFile> {
  if (!lockFilePromise) {
    lockFilePromise = fetch("/pyodide/pyodide-lock.json").then((res) => res.json() as Promise<LockFile>);
  }
  return lockFilePromise;
}

// Regex-scanned, not a real parser -- it runs before Pyodide (and so
// Python's own ast module) is needed for the code at all. Only catches the
// first name on a comma-separated `import a, b` line, and only top-level
// imports (not ones inside a function body) -- good enough for the
// one-per-line style every Gramplet we've seen uses, and no worse than
// Pyodide's own loadPackagesFromImports(), which has the identical
// static-scan limitation.
function scanTopLevelImports(code: string): string[] {
  const names = new Set<string>();
  const importRe = /^[ \t]*import\s+([A-Za-z_]\w*(?:\.\w+)*)/gm;
  const fromRe = /^[ \t]*from\s+([A-Za-z_]\w*(?:\.\w+)*)\s+import\b/gm;
  for (const re of [importRe, fromRe]) {
    for (const match of code.matchAll(re)) {
      names.add(match[1].split(".")[0]);
    }
  }
  return [...names];
}

function transitivePackageClosure(lock: LockFile, packageNames: string[]): string[] {
  const seen = new Set<string>();
  const stack = [...packageNames];
  while (stack.length > 0) {
    const name = stack.pop();
    if (name === undefined || seen.has(name)) continue;
    const pkg = lock.packages[name];
    if (!pkg) continue; // not a catalog package (e.g. gramps-gen-lib, or a genuine PyPI-only name) -- nothing more we can do automatically
    seen.add(name);
    stack.push(...pkg.depends);
  }
  return [...seen];
}

// Ensures every catalog package the code's own top-level imports need
// (transitively, via `depends`) is actually loaded, whether that means
// finding it in public/pyodide/ (everything scripts/copy-wasm.mjs
// pre-fetches -- the fast, fully-offline path) or, for anything not
// pre-fetched, fetching it directly from cdn.jsdelivr.net ourselves right
// here instead of relying on Pyodide's own browser-incompatible fallback.
// A genuine network failure at that point is allowed to throw for real
// (not swallowed the way loadPackagesFromImports()'s internal per-package
// handling does) -- surfaces as a clear error instead of a bare
// ModuleNotFoundError several lines into the Gramplet's own code.
// See runOne(): puts one Gramplet's zip on sys.path (or none) and
// returns the text of its other .py files.
const USE_GRAMPLET_ZIP_PY = `
def _use_gramplet_zip(z):
    import sys, zipfile, importlib
    sys.path[:] = [p for p in sys.path if not p.startswith("/gramplets/")]
    for name, m in list(sys.modules.items()):
        f = getattr(m, "__file__", None) or ""
        if f.startswith("/gramplets/") and not (z and f.startswith(z + "/")):
            del sys.modules[name]
    importlib.invalidate_caches()
    if not z:
        return ""
    sys.path.insert(0, z)
    with zipfile.ZipFile(z) as zf:
        return "\\n".join(zf.read(n).decode("utf-8", "replace") for n in zf.namelist() if n.endswith(".py") and n != "gramplet.py")
`;

async function ensureCatalogPackagesForCode(pyodide: PyodideInterface, code: string): Promise<void> {
  await pyodide.loadPackagesFromImports(code, { messageCallback: () => {} });

  const lock = await getLockFile();
  const importToPackage = new Map<string, string>();
  for (const [name, pkg] of Object.entries(lock.packages)) {
    for (const imp of pkg.imports) importToPackage.set(imp, name);
  }
  const topLevelPackages = scanTopLevelImports(code)
    .map((imp) => importToPackage.get(imp))
    .filter((name): name is string => name !== undefined);

  for (const name of transitivePackageClosure(lock, topLevelPackages)) {
    if (pyodide.loadedPackages[name]) continue;
    // Confirmed live: pyodide.loadPackage()'s own promise resolves (never
    // rejects) even when the package it was asked for fails to download --
    // true for a plain name AND for an explicit URL alike. It only ever
    // reports failure via messageCallback/errorCallback (both suppressed
    // here). So loadedPackages[name] after the call, not a try/catch
    // around it, is the only reliable way to tell whether either attempt
    // actually worked -- and if neither did, this throws itself instead of
    // silently leaving the package missing.
    await pyodide.loadPackage(name, { messageCallback: () => {}, errorCallback: () => {} });
    if (pyodide.loadedPackages[name]) continue;
    const cdnUrl = `https://cdn.jsdelivr.net/pyodide/v${pyodide.version}/full/${lock.packages[name].file_name}`;
    await pyodide.loadPackage(cdnUrl, { messageCallback: () => {}, errorCallback: () => {} });
    if (!pyodide.loadedPackages[name]) {
      throw new Error(`Could not load package '${name}' from public/pyodide/ or from ${cdnUrl}`);
    }
  }
}

// The RunGrampletRequest currently executing (see runOne() below) -- read
// by bridge.reportProgress() to tag its own message. Safe to keep as one shared
// variable rather than threading it through every call: onmessage below
// never runs two requests' Python concurrently, so there's only ever one
// meaningful value for this at a time.
let currentRunId = "";

// st.progress() throttling -- see bridge.reportRunProgress() below. A run
// moving its bar once per row would otherwise post thousands of messages
// a second, each one a main-thread re-render.
const RUN_PROGRESS_INTERVAL_MS = 100;
let lastRunProgressAt = 0;
let pendingRunProgress: PyodideWorkerResponse | null = null;
let pendingRunProgressTimer: ReturnType<typeof setTimeout> | null = null;

// A real run's save requests waiting on the main thread's commit-result
// (see bridge.commitChanges() below), by requestId.
const pendingCommits = new Map<string, { resolve: (idsJson: string) => void; reject: (err: Error) => void }>();

// Network calls waiting on the main thread's token-result (see
// requestToken() below), by requestId.
const pendingTokens = new Map<string, { resolve: (token: string) => void; reject: (err: Error) => void }>();

// Searches waiting on the main thread's env-result (see requestEnv()
// below), by requestId.
const pendingEnvs = new Map<string, { resolve: (env: GoqlEnv) => void; reject: (err: Error) => void }>();

// The current run's selected record and ticked records, for Env.SELECTED
// and Env.SELECTION in its searches. Set per run in runOne().
let runSelectedHandle: string | null = null;
let runSelectionHandles: string[] = [];

// Set when the main thread couldn't produce a token at all -- the session
// has ended (auth.ts already logged out) -- so runOne() reports
// SESSION_EXPIRED_TEXT rather than a traceback through whichever bridge
// call happened to notice first. Reset per run.
let sessionExpired = false;

// The most recent token from requestToken(), for bridge.getObjectSync(),
// which can't wait for the main thread to send one.
let syncToken: string | null = null;

/** An access token from the main thread (see `need-token` in types.ts) --
 * the worker can't call getToken() itself (sessionStorage isn't available
 * inside a Worker), and asking per call rather than keeping a copy is what
 * lets auth.ts refresh it ahead of expiry for a run of any length. */
function requestToken(force: boolean): Promise<string> {
  const requestId = newId();
  return new Promise((resolve, reject) => {
    pendingTokens.set(requestId, { resolve, reject });
    reply({ type: "need-token", runId: currentRunId, requestId, force });
  });
}

/** Values for the home person and bookmark `Env.NAME`s, from the main
 * thread (see `need-env` in types.ts): they live in localStorage and the
 * bookmarks cache, which a Worker can't read. */
function requestEnv(names: string[]): Promise<GoqlEnv> {
  const requestId = newId();
  return new Promise((resolve, reject) => {
    pendingEnvs.set(requestId, { resolve, reject });
    reply({ type: "need-env", runId: currentRunId, requestId, names });
  });
}

/** The `env` for whichever `Env.NAME`s these GOQL strings use, or
 * undefined when they use none (so most searches send no `env` and cost
 * no extra round trip). Env.SELECTED and Env.SELECTION come from the run
 * itself; the rest from the main thread. `name` is the Python-facing
 * function, for error messages. */
async function grampletEnv(name: string, ...strings: unknown[]): Promise<GoqlEnv | undefined> {
  const names = envNamesIn(...strings);
  if (names.size === 0) return undefined;
  const env: GoqlEnv = {};
  if (names.has(SELECTED_ENV_NAME)) {
    if (runSelectedHandle === null) {
      throw new Error(`${name}(): nothing is selected, so Env.SELECTED has no value`);
    }
    env[SELECTED_ENV_NAME] = runSelectedHandle;
  }
  if (names.has(SELECTION_ENV_NAME)) env[SELECTION_ENV_NAME] = runSelectionHandles;
  const fromMain = [...names].filter((n) => LIST_ENV_NAMES.includes(n));
  if (fromMain.length > 0) {
    try {
      Object.assign(env, await requestEnv(fromMain));
    } catch (err) {
      throw new Error(`${name}(): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return Object.keys(env).length > 0 ? env : undefined;
}

/** apiFetch() with the session's Bearer token. A 401 is retried once with a
 * freshly minted token (requestToken(true)), for a token the server
 * already considers expired though the client's clock didn't. A token the
 * main thread can't produce marks the run sessionExpired; `name` is the
 * Python-facing function, for that error's message. */
async function authFetch(
  name: string,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<Response> {
  const send = async (force: boolean) => {
    let token: string;
    try {
      token = await requestToken(force);
      syncToken = token;
    } catch {
      sessionExpired = true;
      throw new Error(`${name}(): ${SESSION_EXPIRED_TEXT}`);
    }
    return apiFetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  };
  const res = await send(false);
  return res.status === 401 ? send(true) : res;
}

/** Sends the latest throttled-away run-progress now, if any -- from its
 * own trailing timer, and before a run's final blocks/error reply so the
 * bar never ends on a stale value. */
function flushRunProgress(): void {
  if (pendingRunProgressTimer !== null) {
    clearTimeout(pendingRunProgressTimer);
    pendingRunProgressTimer = null;
  }
  if (pendingRunProgress) {
    lastRunProgressAt = Date.now();
    reply(pendingRunProgress);
    pendingRunProgress = null;
  }
}

// The JS side of filter()/get_object() -- registered into Pyodide once
// (see BOOTSTRAP_PY) as the `_gramps_connect_bridge` module, wrapped by
// Python functions of the same name that are what a Gramplet actually
// calls. Plain positional args throughout (no reliance on Python-kwargs
// calling a JS function, which isn't a normal JsProxy feature) -- the
// Python wrappers are where the nicer keyword-argument surface lives.
// Every value crossing the boundary, in both directions, is a plain
// string -- found live, twice: an awaited JS async function's resolved
// object/array crosses as a PyProxy tied to Pyodide's internal
// coroutine-driving generator ("pyodide.ffi.JsException: ... This
// borrowed proxy was automatically destroyed when an iterator was
// exhausted"), and the *same* error recurred just from passing a Python
// list (`what`/`order`) as an argument into the JS call, not just from
// using a returned one. A plain string has no proxy lifetime to manage at
// all on either side, so this sidesteps the whole class of bug rather
// than finding the exact right place to pin/copy each proxy.
// gramps-web-api's /query/ endpoint caps a single request's `limit` at
// 1000 (object_query.py: validate.Range(min=1, max=1000)) -- confirmed
// live, a bare limit=1000+ request is rejected outright, not clamped.
// bridge.filter() below pages transparently past that itself, so a
// Gramplet's own filter(..., limit=5000) just works rather than erroring.
const MAX_PAGE_LIMIT = 1000;

/** A failed bridge call's error text: gramps-web-api's own message when
 * the body is its usual {"error": {"message": ...}} JSON (e.g. a GOQL
 * syntax error -- what a Gramplet author can act on), the raw body
 * otherwise. Prefixed with the Python-facing function name and status. */
async function bridgeError(name: string, res: Response): Promise<Error> {
  const body = await res.text();
  let message = body;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === "string") message = parsed.error.message;
  } catch {
    // Not JSON -- keep the raw body.
  }
  return new Error(`${name}(): ${res.status} ${message}`);
}

// Whether this server takes /query/ order_by as strings -- a guess from
// gramps-web-api's version (newer than 3.25.3), read once from
// /api/metadata/ per worker, until a rejected request teaches otherwise
// (withOrderByFallback() in filter() below). A failed read counts as no,
// the form every older server takes, and is retried on the next query.
let orderByStringsPromise: Promise<boolean> | null = null;
function orderByStringsSupported(): Promise<boolean> {
  orderByStringsPromise ??= authFetch("filter", `${API_BASE}/api/metadata/`)
    .then(async (res) => {
      if (!res.ok) throw new Error(String(res.status));
      return supportsOrderByStrings(String((await res.json())?.gramps_webapi?.version ?? ""));
    })
    .catch(() => {
      orderByStringsPromise = null; // ask again next time rather than keep a failed read
      return false;
    });
  return orderByStringsPromise;
}

const bridge = {
  async filter(objectType: string, argsJson: string): Promise<string> {
    const args = JSON.parse(argsJson) as {
      where: string | null;
      what: string[] | null;
      order: unknown;
      limit: number | null;
    };
    // limit=None in Python: every match. Infinity still pages in
    // MAX_PAGE_LIMIT chunks below, and stops on the last page's null
    // next_after like any other limit.
    const limit = args.limit ?? Number.POSITIVE_INFINITY;
    const endpoint = OBJECT_QUERY_ENDPOINTS[objectType];
    if (!endpoint) throw new Error(`filter(): unknown object type ${JSON.stringify(objectType)}`);
    // A `what` entry is passed straight through as a plain select-entry
    // string -- gramps-object-query-language's "almost Python" expression
    // grammar (gramps-web-api's /query/ `select`) resolves a dotted/bracketed
    // path ("birth.date", "primary_name.surname_list[0].surname") itself,
    // the same as it does for `where_expr`, so there's no need to
    // pre-split it into a {"json_path": [...]} entry here. (An older
    // version of that grammar only accepted a bare flat column as a
    // string, which is what the {json_path: entry.split(".")} workaround
    // this replaced was for.)
    const select = ["handle", ...(args.what ?? [])];
    // Both forms, checked up front so a bad `order` errors before any request.
    const orderByAs = { true: grampletOrderBy(args.order, true), false: grampletOrderBy(args.order, false) };
    // Once for every page, so each page runs the same query.
    const env = await grampletEnv("filter", args.where, select, orderByAs.true);
    // Keyset pagination (gramps-web-api's `after`, echoing its own
    // `next_after` back on the following request) rather than an offset --
    // `where_expr`/`order_by`/`select` stay identical across every page
    // below, which is what keeps the cursor well-defined; only `limit`/
    // `after` change per request. `next_after` is a handle, or null on the
    // last page (object_query.py: `next_after = ... if has_more else None`).
    const items: unknown[] = [];
    let after: string | undefined;
    while (items.length < limit) {
      const pageLimit = Math.min(limit - items.length, MAX_PAGE_LIMIT);
      const res = await withOrderByFallback(
        await orderByStringsSupported(),
        (strings) =>
          authFetch("filter", `${API_BASE}${endpoint}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              select,
              where_expr: args.where ?? undefined,
              order_by: orderByAs[`${strings}`],
              limit: pageLimit,
              after,
              env,
            }),
          }),
        (strings) => {
          orderByStringsPromise = Promise.resolve(strings);
        }
      );
      if (!res.ok) throw await bridgeError("filter", res);
      const page = (await res.json()) as { items: unknown[]; next_after: string | null };
      items.push(...page.items);
      if (!page.next_after) break;
      after = page.next_after;
    }
    return JSON.stringify(items);
  },
  // `missingOk`: a 404 comes back as "null" instead of an error -- for a
  // handle the app itself remembered (get_home_person()), which may no
  // longer exist, rather than one the Gramplet asked for.
  // get_object() for sync_db, in browsers without JavaScript Promise
  // Integration (JSPI), where Python can't wait on the async getObject().
  // A synchronous XMLHttpRequest (allowed in workers in every browser), so
  // it can't go through apiFetch(): it repeats apiFetch()'s 429 retry here,
  // and only ever has one request in flight. Uses the token runOne() fetched
  // when the run started; one that expires mid-run means rerunning.
  getObjectSync(objectType: string, handle: string, missingOk = false): string {
    const base = objectEndpointBase(objectType);
    if (!base) throw new Error(`get_object(): unknown object type ${JSON.stringify(objectType)}`);
    const url = `${API_BASE}${base}${encodeURIComponent(handle)}`;
    for (let attempt = 0; ; attempt++) {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url, false);
      if (syncToken) xhr.setRequestHeader("Authorization", `Bearer ${syncToken}`);
      xhr.send();
      if (xhr.status === 429 && attempt < MAX_RETRIES) {
        const wait = retryDelayMs(xhr.getResponseHeader("Retry-After"), attempt);
        if (wait !== null) {
          // No way to sleep synchronously without SharedArrayBuffer; this
          // only blocks the worker, and only after a rate-limit reply.
          const until = Date.now() + wait;
          while (Date.now() < until) {
            /* wait */
          }
          continue;
        }
      }
      if (xhr.status === 404 && missingOk) return "null";
      if (xhr.status === 401) throw new Error("get_object(): your sign-in expired during this run. Rerun this Gramplet.");
      if (xhr.status < 200 || xhr.status >= 300) {
        throw new Error(`get_object(): ${xhr.status} ${xhr.statusText || "request failed"}`.trim());
      }
      return xhr.responseText;
    }
  },
  async getObject(objectType: string, handle: string, missingOk = false): Promise<string> {
    const base = objectEndpointBase(objectType);
    if (!base) throw new Error(`get_object(): unknown object type ${JSON.stringify(objectType)}`);
    const res = await authFetch("get_object", `${API_BASE}${base}${encodeURIComponent(handle)}`);
    if (res.status === 404 && missingOk) return "null";
    if (!res.ok) throw await bridgeError("get_object", res);
    return res.text();
  },
  // The single-object GET endpoint's own `?backlinks=true` (base.py's
  // full_object(): `obj.backlinks = get_backlinks(self.db_handle, obj.handle)`)
  // -- the real database's own reverse-reference index
  // (find_backlink_handles()), computed server-side, not a client-side scan
  // over every object of every type. Only the `backlinks` field is worth
  // the round trip here (a handle map, {"family": [...], "citation": [...],
  // ...}), so this discards the rest of the response rather than also
  // reconstructing a whole object get_object() already exists for.
  // sync_db.get_dbname(): the tree's own name, from /api/metadata/.
  async getDbName(): Promise<string> {
    const res = await authFetch("get_dbname", `${API_BASE}/api/metadata/`);
    if (!res.ok) throw await bridgeError("get_dbname", res);
    const data = (await res.json()) as { database?: { name?: string } };
    return data.database?.name ?? "";
  },
  async getBacklinks(objectType: string, handle: string): Promise<string> {
    const base = objectEndpointBase(objectType);
    if (!base) throw new Error(`get_backlinks(): unknown object type ${JSON.stringify(objectType)}`);
    const res = await authFetch("get_backlinks", `${API_BASE}${base}${encodeURIComponent(handle)}?backlinks=true`);
    if (!res.ok) throw await bridgeError("get_backlinks", res);
    const data = (await res.json()) as { backlinks?: Record<string, string[]> };
    return JSON.stringify(data.backlinks ?? {});
  },
  // db.get_relationship()'s bridge half -- gramps-web-api's own
  // /relations/<handle1>/<handle2> (gramps_webapi/api/resources/
  // relations.py), which runs the real gramps.gen.relationship
  // calculator server-side. Deliberately a server call rather than
  // anything computed here: gen/relationship.py imports gen.plug, which
  // scripts/build-gramps-wheel.py's minimal gen.lib-only wheel doesn't
  // ship, and RelationshipCalculator walks the tree through *synchronous*
  // db.get_person_from_handle()/get_family_from_handle() calls -- every
  // `Db` method in this worker is `async def`, so it would only ever hand
  // the calculator coroutines. `depth` is the endpoint's own query arg
  // (max generations to search for a common ancestor); `locale` is left
  // unset, same as every other call in this file, so the server picks its
  // own default.
  async relationship(handle1: string, handle2: string, depth: number): Promise<string> {
    const path = `/api/relations/${encodeURIComponent(handle1)}/${encodeURIComponent(handle2)}`;
    const res = await authFetch("get_relationship", `${API_BASE}${path}?depth=${encodeURIComponent(String(depth))}`);
    if (!res.ok) throw await bridgeError("get_relationship", res);
    return res.text();
  },
  // db.get_relationships()'s bridge half -- the same endpoint's `/all`
  // variant (RelationsResource, vs. relationship()'s RelationResource
  // above), which returns every distinct path rather than only the most
  // relevant one, each with the common ancestors it goes through.
  // Same `depth` query arg and nothing else: the endpoint takes only
  // depth/locale, and an unrecognized query arg is a hard 422 (confirmed
  // live with `?limit=1`), so there is deliberately no count/limit to
  // pass through here.
  async relationships(handle1: string, handle2: string, depth: number): Promise<string> {
    const path = `/api/relations/${encodeURIComponent(handle1)}/${encodeURIComponent(handle2)}/all`;
    const res = await authFetch("get_relationships", `${API_BASE}${path}?depth=${encodeURIComponent(String(depth))}`);
    if (!res.ok) throw await bridgeError("get_relationships", res);
    return res.text();
  },
  // db.get_relationship_paths()'s bridge half -- gramps-web-api's
  // /relations/<h1>/<h2>/paths does the search; store/relationshipPath.ts
  // drops the detours, adds the parents above sibling links and the
  // ancestor couples, and builds a label for anyone Gramps has no word for
  // with the current run's translated pattern. `maxPaths` 0 means as many
  // as the server gives.
  async relationshipPaths(handle1: string, handle2: string, depth: number, maxPaths: number, bloodOnly: boolean): Promise<string> {
    const inLawPattern = currentInLawPattern;
    const paths = await getRelationshipPaths(
      handle1,
      handle2,
      {
        async fetchPaths(h1, h2, { depth, max, bloodOnly }) {
          const path = `/api/relations/${encodeURIComponent(h1)}/${encodeURIComponent(h2)}/paths`;
          const query = `depth=${depth}&max=${max}${bloodOnly ? "&blood_only=true" : ""}`;
          const res = await authFetch("get_relationship_paths", `${API_BASE}${path}?${query}`);
          if (!res.ok) throw await bridgeError("get_relationship_paths", res);
          return (await res.json()) as ServerPath[];
        },
        async fetchPeople(handles) {
          const chunks: string[][] = [];
          for (let i = 0; i < handles.length; i += 100) chunks.push(handles.slice(i, i + 100));
          const pages = await Promise.all(
            chunks.map(async (chunk) => {
              const query = `handles=${chunk.map(encodeURIComponent).join(",")}&extend=parent_family_list&keys=handle,gender,parent_family_list,extended`;
              const res = await authFetch("get_relationship_paths", `${API_BASE}/api/people/?${query}`);
              if (!res.ok) throw await bridgeError("get_relationship_paths", res);
              return (await res.json()) as PathPerson[];
            }),
          );
          return pages.flat();
        },
      },
      { depth, maxPaths: maxPaths > 0 ? maxPaths : undefined, bloodOnly, inLawPattern },
    );
    return JSON.stringify(paths);
  },
  // get_number_of_<type>()'s bridge half -- limit=1 (only one row's worth
  // of deserialize/privacy-sanitize work, same as filter()'s own per-page
  // cost) plus count=true, whose match total comes back in the
  // X-Total-Count response header rather than in the body (object_query.py
  // ~line 869) -- nothing about the matches themselves needs to cross the
  // network for this, just their count.
  async count(objectType: string, argsJson: string): Promise<string> {
    const { where } = JSON.parse(argsJson) as { where: string | null };
    const endpoint = OBJECT_QUERY_ENDPOINTS[objectType];
    if (!endpoint) throw new Error(`count(): unknown object type ${JSON.stringify(objectType)}`);
    const env = await grampletEnv("count", where);
    const res = await authFetch("count", `${API_BASE}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ select: ["handle"], where_expr: where ?? undefined, limit: 1, count: true, env }),
    });
    if (!res.ok) throw await bridgeError("count", res);
    const total = res.headers.get("X-Total-Count");
    if (total === null) throw new Error("count(): missing X-Total-Count response header");
    return total;
  },
  // A real run's group of changes (changesBootstrap.ts's _ch_flush()):
  // the main thread saves it (GrampletWindow.tsx, grampletCommit.ts) and
  // answers with a commit-result, which onmessage below resolves this with.
  // The main thread rather than a fetch() from here so it can keep the
  // saved transaction for Undo.
  // Resolves with the Gramps IDs chosen for the group's new() records, as
  // JSON {handle: gramps_id}.
  commitChanges(argsJson: string): Promise<string> {
    const { message, items } = JSON.parse(argsJson) as { message: string; items: TransactionItem[] };
    const requestId = newId();
    return new Promise((resolve, reject) => {
      pendingCommits.set(requestId, { resolve, reject });
      reply({ type: "commit-changes", runId: currentRunId, requestId, message, items });
    });
  },
  // Deliberately plain (not async), unlike every other bridge function --
  // BOOTSTRAP_PY's print() calls this synchronously, with no `await`, right
  // after buffering each line, so a live-updating loop (print() then
  // time.sleep()) shows each line as it's printed instead of only once the
  // whole run finishes. This works even though a Worker's own JS thread can
  // genuinely block afterward (Pyodide's time.sleep() uses Atomics.wait, or
  // a busy-wait if SharedArrayBuffer isn't available) because postMessage()
  // hands the message off to the browser's own cross-thread queue at call
  // time -- delivery to the main thread doesn't require this worker to
  // keep running JS afterward, so it still arrives and renders mid-sleep.
  reportProgress(blocksJson: string): void {
    reply({ type: "progress", blocks: JSON.parse(blocksJson) as GrampletBlock[], runId: currentRunId });
  },
  // st.progress()'s value (stBootstrap.ts), for a Gramplet window's
  // minimized chip -- the bar itself travels in the ordinary "progress"
  // output snapshot. Plain (not async) for the same reason
  // reportProgress() above is. Throttled to one message per
  // RUN_PROGRESS_INTERVAL_MS, leading edge sent at once; a call landing
  // inside the interval replaces the pending one, which a trailing timer
  // sends once the interval is up. That timer only fires when this
  // worker's event loop is free -- i.e. while the Python code is awaiting
  // a network call, which is exactly when a stale message would otherwise
  // sit on screen longest ("Loading people..." during a long filter()).
  // A CPU-bound loop keeps moving its bar, so it never needs the timer.
  reportRunProgress(argsJson: string): void {
    const { done, total, message } = JSON.parse(argsJson) as { done: number; total: number | null; message: string };
    pendingRunProgress = { type: "run-progress", done, total, message, runId: currentRunId };
    const wait = lastRunProgressAt + RUN_PROGRESS_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      flushRunProgress();
    } else if (pendingRunProgressTimer === null) {
      pendingRunProgressTimer = setTimeout(flushRunProgress, wait);
    }
  },
};

// filter()/get_object(): the Python-facing half of the bridge above.
// _fix_object_dict()/_get_class_name()/_set_type_from_string() are
// vendored from gramps-web-api (AGPL-3.0-or-later),
// gramps_webapi/api/resources/util.py -- Copyright (C) 2020-2025 David
// Straub, Copyright (C) 2020 Christopher Horn,
// https://github.com/gramps-project/gramps-web-api -- the exact converter
// gramps-web-api's own generic object PUT uses to turn its REST/editing
// JSON shape (enums as bare strings, no `_class` markers -- what
// get_object()'s raw fetch returns) back into the shape
// gramps.gen.lib.json_utils.data_to_object() actually expects (`_class`-
// tagged at every nested level) -- confirmed live: calling data_to_object()
// directly on the REST shape raises KeyError('_class') from inside
// convert_state_to_object(), since that shape and data_to_object()'s
// expected shape are two different gramps serializations that happen to
// look similar at the top level.
const BOOTSTRAP_PY = `
import _gramps_connect_bridge as _bridge_js
from pyodide.ffi import JsException as _JsException

def _plain_message(err):
    # A JavaScript Error reaches Python as a JsException whose text starts
    # with the Error's name ("Error: count(): ..."). The message after it is
    # what the worker wrote, already in plain words.
    text = str(err)
    name, sep, rest = text.partition(": ")
    return rest if sep and name.endswith("Error") else text

class _Bridge:
    # The worker's bridge, with its failures raised as RuntimeError and
    # just their message, so a Gramplet's traceback or its own
    # "except Exception as e: str(e)" reads "count(): No home person is
    # set ..." rather than "Error: count(): ...". A call returning a promise
    # comes back as a coroutine to await, as before.
    def __getattr__(self, name):
        fn = getattr(_bridge_js, name)

        async def awaiting(promise):
            try:
                return await promise
            except _JsException as err:
                raise RuntimeError(_plain_message(err)) from None

        def call(*args):
            try:
                result = fn(*args)
            except _JsException as err:
                raise RuntimeError(_plain_message(err)) from None
            return awaiting(result) if hasattr(result, "then") else result

        return call

_bridge = _Bridge()

async def filter(object_type, where=None, what=None, order=None, limit=50):
    """Cheap: gramps-web-api's existing fast /query/ endpoint, called
    directly from this worker. Returns each result as Gramps's own
    DataDict (gramps.gen.lib.json_utils) -- a plain dict of just the
    requested fields ('what'), with '.attr' access too -- never a real
    gramps.gen.lib object. A 'what' entry may cross one relationship with
    a dotted name (e.g. "birth.date", "father.gramps_id") to reach a
    field on the related record; the response key is that same dotted
    string. 'where' is a where_expr string (e.g. 'gender == 1'); 'order' is
    a list of column names, most significant first, each with a leading
    "-" for descending (e.g. ["surname", "-birth.date.sortval"]). 'limit' isn't
    capped at gramps-web-api's own per-request max of 1000 -- pass 5000
    and get 5000 (or every match, if fewer), or limit=None for every
    match: the JS bridge pages through multiple requests transparently, so
    this never needs to think about the server's own per-page limit."""
    import json as _json
    args_json = _json.dumps({"where": where, "what": what, "order": order, "limit": limit})
    items_json = await _bridge.filter(object_type, args_json)
    # A plain DataDict, or with Allow data changes on, one that refuses to
    # be changed (changesBootstrap.ts): it's only part of a record.
    return [_changes_partial(item) for item in _json.loads(items_json)]


async def count(object_type, where=None):
    """Cheap: a single /query/ request with count=true and limit=1 -- the
    match total comes back in the X-Total-Count response header, so
    nothing about the matches themselves (beyond the one row needed to
    prove any exist) crosses the network. 'where' is the same where_expr
    string filter() takes."""
    import json as _json
    args_json = _json.dumps({"where": where})
    total = await _bridge.count(object_type, args_json)
    return int(total)


def _set_type_from_string(type_obj, string_value):
    type_obj.set_from_xml_str(string_value)
    if type_obj.is_custom() and string_value not in type_obj._E2IMAP:
        type_obj.set(string_value)


def _get_class_name(super_name, key_name):
    if key_name == "date":
        return "Date"
    if key_name == "media_list":
        return "MediaRef"
    if key_name == "child_ref_list":
        return "ChildRef"
    if key_name == "event_ref_list":
        return "EventRef"
    if key_name == "address_list":
        return "Address"
    if key_name == "urls":
        return "Url"
    if key_name == "lds_ord_list":
        return "LdsOrd"
    if key_name == "person_ref_list":
        return "PersonRef"
    if key_name == "surname_list":
        return "Surname"
    if key_name == "text":
        return "StyledText"
    if key_name == "place_type":
        return "PlaceType"
    if key_name == "alt_loc":
        return "Location"
    if key_name == "reporef_list":
        return "RepoRef"
    if key_name == "placeref_list":
        return "PlaceRef"
    if key_name == "tags":
        return "StyledTextTag"
    if (key_name == "name" and super_name == "Place") or key_name == "alt_names":
        return "PlaceName"
    if key_name in ["primary_name", "alternate_names"]:
        return "Name"
    if key_name == "attribute_list" and (super_name == "Citation" or super_name == "Source"):
        return "SrcAttribute"
    elif key_name == "attribute_list":
        return "Attribute"
    raise ValueError(f"Unknown classes: {super_name}, {key_name}")


def _fix_object_dict(object_dict, class_name=None):
    import gramps.gen.lib
    from gramps.gen.lib.json_utils import object_to_dict

    d_out = {}
    class_name = class_name or object_dict.get("_class")
    if not class_name:
        raise ValueError("No class name specified!")
    d_out["_class"] = class_name
    for k, v in object_dict.items():
        if k in ["type", "place_type", "media_type", "frel", "mrel"] or (
            k == "name" and class_name == "StyledTextTag"
        ):
            if isinstance(v, str):
                if class_name == "Family":
                    _class = "FamilyRelType"
                elif class_name == "RepoRef":
                    _class = "SourceMediaType"
                else:
                    _class = f"{class_name}Type"
                obj = gramps.gen.lib.__dict__[_class]()
                _set_type_from_string(obj, v)
                d_out[k] = object_to_dict(obj)
            else:
                d_out[k] = v
        elif k == "role":
            if isinstance(v, str):
                obj = gramps.gen.lib.__dict__["EventRoleType"]()
                _set_type_from_string(obj, v)
                d_out[k] = object_to_dict(obj)
            else:
                d_out[k] = v
        elif k == "origintype":
            if isinstance(v, str):
                obj = gramps.gen.lib.__dict__["NameOriginType"]()
                _set_type_from_string(obj, v)
                d_out[k] = object_to_dict(obj)
            else:
                d_out[k] = v
        elif k in ["rect", "mother_handle", "father_handle", "famc"] and not v:
            d_out[k] = None
        elif isinstance(v, dict):
            d_out[k] = _fix_object_dict(v, _get_class_name(class_name, k))
        elif isinstance(v, list):
            d_out[k] = [
                _fix_object_dict(item, _get_class_name(class_name, k)) if isinstance(item, dict) else item
                for item in v
            ]
        elif k == "complete":
            pass
        elif k == "date" and v is None:
            d_out[k] = {"_class": "Date", "dateval": [0, 0, 0, False]}
        else:
            d_out[k] = v
    return d_out


async def get_object(object_type, handle, _missing_ok=False):
    """Expensive: a real network round trip plus reconstructing a genuine
    gramps.gen.lib object. Only call this for the specific item(s) you
    actually need it for -- never inside a loop over filter() results."""
    import json as _json
    # With Allow data changes on, the same handle again in a run is the
    # same object, changes and all (changesBootstrap.ts).
    known = _changes_lookup(object_type, handle, "object")
    if known is not _CH_MISS:
        return known
    raw_json = await _bridge.getObject(object_type, handle, _missing_ok)
    if raw_json == "null":
        return None
    data = _json.loads(raw_json)
    return _changes_track_object(object_type, handle, _fix_object_dict(data, object_type.capitalize()))


async def get_backlinks(object_type, handle):
    """Every other record that refers to this one, grouped by object type
    (e.g. {"family": [...], "citation": [...]}) -- values are handles, not
    resolved objects (resolve the ones you actually display with
    get_<type>_from_handle(), the same handle-indirection every other list
    here already uses). A single real network round trip, backed by the
    tree's own reverse-reference index server-side (gramps-web-api's
    find_backlink_handles()) -- not a client-side scan over every object of
    every type, so this is safe to call for one record, the same way
    get_object() is."""
    import json as _json
    backlinks_json = await _bridge.getBacklinks(object_type, handle)
    return _json.loads(backlinks_json)


async def get_raw_object(object_type, handle):
    """Cheaper than get_object(): a full object fetch (still a real network
    round trip -- only call this for the specific item(s) you actually
    need, never inside a loop over filter() results for every match), but
    returned as Gramps's own DataDict instead of an eagerly-reconstructed
    real gramps.gen.lib object. Unlike filter()'s partial, arbitrary-field
    results, this is a genuine whole-object shape, so DataDict's own
    fallback works too: '.attr' for a raw field is free, but reaching for
    a real method or computed attribute (e.g. .get_primary_name()) lazily
    builds the real object on that first access and delegates to it."""
    import json as _json
    known = _changes_lookup(object_type, handle, "raw")
    if known is not _CH_MISS:
        return known
    raw_json = await _bridge.getObject(object_type, handle)
    data = _json.loads(raw_json)
    return _changes_track_raw(object_type, handle, _fix_object_dict(data, object_type.capitalize()))


def _make_object_list_function(object_type):
    """Builds one of the people()/families()/.../tags() convenience
    functions below: one filter() request (per 1000 matches) that asks for
    every top-level field of the type, so each result is already the whole
    object, exactly as Gramps stores it -- the same DataDict Gramps
    desktop's db._iter_raw_<type>_data() yields. The field names are the
    ones Gramps itself stores for the
    class (object_to_dict() of an empty one -- what json_data holds), so a
    field added there is picked up with no change here. Not get_schema():
    it leaves out a few stored fields (Family.complete, Media.thumb).

    With 'what', just those fields instead, the same as filter(). Not
    given a "_class": a DataDict with one is taken for a whole record, and
    printing it would build a real Gramps object from the partial data."""
    class_name = object_type.capitalize()
    fields = None
    booleans = None

    async def _list_function(where=None, what=None, order=None, limit=50):
        nonlocal fields, booleans
        import json as _json
        if what is not None:
            items = await filter(object_type, where=where, what=what, order=order, limit=limit)
            # Skips what this run deleted, like the whole records below.
            return [item for item in items if _changes_lookup(object_type, item["handle"], "raw") is not None]
        if fields is None:
            import gramps.gen.lib
            from gramps.gen.lib.json_utils import object_to_dict
            stored = object_to_dict(getattr(gramps.gen.lib, class_name)())
            # filter() always asks for handle already.
            fields = [name for name in stored if name != "handle"]
            # A field that's also an indexed column (private) comes back as
            # that column's value -- 0/1 on SQLite, not the JSON's true/false.
            booleans = [name for name, value in stored.items() if isinstance(value, bool)]
        args_json = _json.dumps({"where": where, "what": fields, "order": order, "limit": limit})
        records = []
        for item in _json.loads(await _bridge.filter(object_type, args_json)):
            handle = item["handle"]
            # Same as get_raw_object(): this run's own copy wins, if it has one.
            record = _changes_lookup(object_type, handle, "raw")
            if record is _CH_MISS:
                for name in booleans:
                    if item.get(name) is not None:
                        item[name] = bool(item[name])
                # Already what json_data holds -- no _fix_object_dict(), which
                # would drop Family.complete the way it does for a POST body.
                record = _changes_track_raw(object_type, handle, item)
            # None: deleted earlier in this run (changesBootstrap.ts's delete()),
            # which a dry run's server-side filter() can't know about.
            if record is not None:
                records.append(record)
        return records

    return _list_function


# One convenience function per object type, for a Gramplet that wants whole
# objects rather than filter()'s chosen fields. One request per 1000
# matches, the same as filter() -- just more data per match.
people = _make_object_list_function("person")
families = _make_object_list_function("family")
events = _make_object_list_function("event")
places = _make_object_list_function("place")
repositories = _make_object_list_function("repository")
sources = _make_object_list_function("source")
citations = _make_object_list_function("citation")
media = _make_object_list_function("media")
notes = _make_object_list_function("note")
tags = _make_object_list_function("tag")


class Db:
    """Named and shaped after Gramps desktop's own \`DbReadBase\`
    (gramps/gen/db/generic.py): \`get_<type>_from_handle(handle)\` wraps
    get_object() (a real gramps.gen.lib object, installing the minimal
    wheel on first use), \`get_raw_<type>_data(handle)\` wraps
    get_raw_object() (a DataDict), \`iter_<type>_handles()\` wraps filter()
    (just the matching handles), \`iter_<plural>()\` wraps the module-level
    plural (e.g. people()/families()), \`get_<type>_from_gramps_id(id)\`
    wraps filter()+get_object() (Tag has no gramps_id field in
    gramps.gen.lib, so it alone skips this one), and
    \`get_number_of_<plural>()\` wraps count() with no filter, and
    \`get_<type>_backlinks(handle)\` wraps get_backlinks() -- for each of
    person/family/event/place/repository/source/citation/media/note/tag.
    \`get_number_of(object_type, where=...)\`, defined once below (not
    per-type, since it already takes object_type as an argument), is the
    conditional counterpart -- reach for this one over the bare top-level
    count() function. Unlike DbReadBase's real
    iter_* methods, these take the same where/order/limit as filter() and
    are capped at limit (default 50) rather than always walking every row
    in the tree -- there's no local cache here, every call is a real
    network round trip, so an uncapped iterator would be an unbounded
    number of requests. No forward relationship traversal (that's
    SimpleAccess-territory on Gramps desktop, and not cheap even there --
    every access is still a real lookup, just against an already-loaded
    local database this worker doesn't have) -- get_<type>_backlinks() is
    the one exception, since find_backlink_handles() is a genuine
    DbReadBase primitive (backed by the tree's own reverse-reference
    index), not a SimpleAccess convenience built on top of one. A single
    instance (\`db\`, below) is what a Gramplet actually uses."""

    async def get_relationship(self, person1, person2, depth=15):
        """The most direct relationship between two people, as the same
        human-readable string Gramps desktop's own status bar shows (e.g.
        "great grandson", "first cousin twice removed", "wife") -- None
        when the two aren't related within \`depth\` generations, when
        they're the same person, or when either argument is None (so a
        Gramplet can hand this get_home_person()/get_selected() straight
        through without guarding each first).

        Direction matters, exactly as it does in Gramps desktop: the result
        describes person2 *in terms of* person1, so
        db.get_relationship(get_home_person(), get_selected()) is the status
        bar's own "Relationship to home person" (see gui/displaystate.py's
        display_relationship(), which calls the calculator the same way
        round). Either argument may be a Person object or a bare handle.

        One real network round trip -- gramps-web-api's own
        /relations/<h1>/<h2>, which runs the genuine
        gramps.gen.relationship calculator server-side against the whole
        tree (see this file's bridge.relationship() for why that can't
        happen in here). Not cheap for the server (it walks ancestors of
        both people), so call it for the one or two pairs a Gramplet
        actually displays, never inside a loop over filter() results --
        same rule as get_object().

        The endpoint also returns the two generation distances to the common
        ancestor; those are dropped here in favour of the one string a
        Gramplet actually displays, the same way get_backlinks() keeps only
        the field it exists for."""
        import json as _json
        if person1 is None or person2 is None:
            return None
        handle1 = person1 if isinstance(person1, str) else person1.handle
        handle2 = person2 if isinstance(person2, str) else person2.handle
        data = _json.loads(await _bridge.relationship(handle1, handle2, depth))
        # An empty relationship_string is the endpoint's own "no
        # relationship found" (confirmed live against gramps-web-api: two
        # unrelated people, and a person compared with themselves, both
        # come back ""), returned as None so it can't render as a blank
        # cell. NOT keyed off distance_common_origin == -1, which looks
        # like the same signal and isn't: a spouse has no common ancestor
        # at all, so "wife"/"husband" comes back with -1/-1 distances and
        # a perfectly good string.
        return data["relationship_string"] or None

    async def get_relationships(self, person1, person2, depth=15):
        """Every distinct way two people are related, where
        get_relationship() above gives only the single most relevant one
        -- a list of {"relationship_string": ..., "common_ancestors":
        [handle, ...]} dicts, in the order the calculator found them, and
        an empty list when they aren't related at all.

        Worth reaching for when a pair can be related more than one way at
        once: cousins who married, someone descended from one ancestor
        down two different lines, half-sibling tangles. On ordinary data
        this is a one-element list saying what get_relationship() already
        said, so prefer the singular unless you specifically want to show
        every path -- this is the more expensive of the two (it doesn't
        stop at the first answer).

        Same direction and same argument handling as get_relationship():
        each string describes person2 in terms of person1, and either
        argument may be a Person object or a bare handle.
        \`common_ancestors\` are handles, not resolved objects -- pass the
        ones you actually display through db.get_person_from_handle(),
        the same way get_backlinks() leaves its handles to the caller.

        There's no way to ask for just the first N: the endpoint takes
        \`depth\` and nothing else, and an unrecognized query argument is a
        422 rather than being ignored (confirmed live). Slice the list
        yourself if you only want to show a few."""
        import json as _json
        if person1 is None or person2 is None:
            return []
        handle1 = person1 if isinstance(person1, str) else person1.handle
        handle2 = person2 if isinstance(person2, str) else person2.handle
        items = _json.loads(await _bridge.relationships(handle1, handle2, depth))
        # "No relationship" comes back as [{}] -- a one-element list of an
        # empty dict, not an empty list (relations.py: \`if result == []:
        # result = [{}]\`), confirmed live for both an unrelated pair and a
        # person compared with themselves. Dropping entries with no
        # relationship_string normalizes that to a plain empty list, so
        # \`if not db.get_relationships(...)\` means what it looks like.
        return [item for item in items if item.get("relationship_string")]

    async def get_relationship_paths(self, person1, person2, depth=15, max_paths=None, blood_only=False):
        """The people connecting two people, not just the wording: a list
        of paths, shortest first, each {"steps": [...]} from person1 to
        person2. Each step is a dict:

        "handle", "gender"; "link", how that person is linked to the one
        before them ("parent", "child", "sibling" or "spouse"; None for
        person1); "relationship_string", their relationship to person1 in
        Gramps' own words ("" for person1, and where Gramps has none); and
        "label", the text to show: relationship_string, or for someone
        Gramps has no word for, one built from the person before them in
        the user's language ("brother-in-law's wife").

        A "sibling" step also has "parents", the two siblings' parents (the
        same keys, no "link"). A step where the chain goes up to an
        ancestor and back down has "partner", that ancestor's spouse when
        both sides come down through the same family, else None.

        depth is the most links in a path (at most 15), max_paths the most
        paths (None: as many as the server finds), and blood_only=True
        keeps only paths up to a common ancestor and down again. The search
        runs on the server and only reads the people near the two ends, so
        it's quick even on a large tree; an empty list means not connected
        within depth links. relationship_chart(paths) draws them."""
        import json as _json
        if person1 is None or person2 is None:
            return []
        handle1 = person1 if isinstance(person1, str) else person1.handle
        handle2 = person2 if isinstance(person2, str) else person2.handle
        return _json.loads(await _bridge.relationshipPaths(handle1, handle2, depth, max_paths or 0, bool(blood_only)))

    async def get_number_of(self, object_type, where=None):
        """A conditional count, as a \`db\` method rather than the bare
        top-level \`count(object_type, where=...)\` -- same underlying call
        (in fact, calls that function directly), just namespaced the same
        way every other db operation already is
        (\`get_<type>_from_handle\`, \`iter_<plural>\`, ...), and clearly
        distinct from GOQL's own \`count(...)\`/\`len(...)\` (a where_expr
        keyword, not a Python call) -- the two happening to share a name
        was worth a db-namespaced alternative. \`get_number_of_<plural>()\`
        below (no \`where\`) stays the shorthand for an unconditional count;
        this is the one to reach for with a filter."""
        return await count(object_type, where=where)



def _bind_db_handle_method(object_type):
    async def _get_from_handle(self, handle):
        return await get_object(object_type, handle)

    _get_from_handle.__name__ = f"get_{object_type}_from_handle"
    setattr(Db, _get_from_handle.__name__, _get_from_handle)


def _bind_db_raw_method(object_type):
    async def _get_raw_data(self, handle):
        return await get_raw_object(object_type, handle)

    _get_raw_data.__name__ = f"get_raw_{object_type}_data"
    setattr(Db, _get_raw_data.__name__, _get_raw_data)


def _bind_db_iter_handles_method(object_type):
    async def _iter_handles(self, where=None, order=None, limit=50):
        results = await filter(object_type, where=where, order=order, limit=limit)
        return [result["handle"] for result in results]

    _iter_handles.__name__ = f"iter_{object_type}_handles"
    setattr(Db, _iter_handles.__name__, _iter_handles)


# object_type -> (plural method-name suffix, the module-level plural
# function it aliases) -- can't just read the plural name off the
# function itself (people.__name__ etc. are all "_list_function", the
# one closure _make_object_list_function returns every time) and the
# plural isn't a mechanical "{object_type}s" either (person -> people,
# media stays media). DbReadBase's own names (iter_people, not
# iter_persons) are the reference for the irregular ones.
_ITER_PLURALS = {
    "person": ("people", people),
    "family": ("families", families),
    "event": ("events", events),
    "place": ("places", places),
    "repository": ("repositories", repositories),
    "source": ("sources", sources),
    "citation": ("citations", citations),
    "media": ("media", media),
    "note": ("notes", notes),
    "tag": ("tags", tags),
}


def _bind_db_iter_objects_method(object_type):
    plural_name, plural_fn = _ITER_PLURALS[object_type]

    async def _iter_objects(self, where=None, order=None, limit=50):
        return await plural_fn(where=where, order=order, limit=limit)

    _iter_objects.__name__ = f"iter_{plural_name}"
    setattr(Db, _iter_objects.__name__, _iter_objects)


def _bind_db_gramps_id_method(object_type):
    async def _get_from_gramps_id(self, gramps_id):
        # repr() rather than hand-rolled quoting -- a correctly-escaped
        # Python string literal for whatever gramps_id contains, in the
        # same where_expr grammar filter()'s own 'where' string speaks.
        matches = await filter(object_type, where=f"gramps_id == {gramps_id!r}", limit=1)
        if not matches:
            return None
        return await get_object(object_type, matches[0]["handle"])

    _get_from_gramps_id.__name__ = f"get_{object_type}_from_gramps_id"
    setattr(Db, _get_from_gramps_id.__name__, _get_from_gramps_id)


def _bind_db_count_method(object_type):
    plural_name, _ = _ITER_PLURALS[object_type]

    async def _get_number_of(self):
        return await count(object_type)

    _get_number_of.__name__ = f"get_number_of_{plural_name}"
    setattr(Db, _get_number_of.__name__, _get_number_of)


def _bind_db_backlinks_method(object_type):
    async def _get_backlinks(self, handle):
        return await get_backlinks(object_type, handle)

    _get_backlinks.__name__ = f"get_{object_type}_backlinks"
    setattr(Db, _get_backlinks.__name__, _get_backlinks)


for _object_type in (
    "person",
    "family",
    "event",
    "place",
    "repository",
    "source",
    "citation",
    "media",
    "note",
    "tag",
):
    _bind_db_handle_method(_object_type)
    _bind_db_raw_method(_object_type)
    _bind_db_iter_handles_method(_object_type)
    _bind_db_iter_objects_method(_object_type)
    if _object_type != "tag":  # Tag has no gramps_id field in gramps.gen.lib
        _bind_db_gramps_id_method(_object_type)
    _bind_db_count_method(_object_type)
    _bind_db_backlinks_method(_object_type)
del _object_type

db = Db()


class SyncDb:
    """A synchronous, read-only database for Gramps code written against
    Gramps desktop's own DbReadBase (gramps.gen.utils.db's
    get_birth_or_fallback() & co., or an addon's own code), which calls
    db.get_person_from_handle() and friends without awaiting. Each call
    blocks on the same get_object() round trip \`db\` uses, through
    pyodide.ffi.run_sync() where the browser supports JavaScript Promise
    Integration (JSPI), else through a synchronous request
    (_get_object_sync(), below), so it works in every browser. Results are
    cached for the rest of the run, since such code tends to look the same
    record up repeatedly. A single instance (\`sync_db\`, below) is what a
    Gramplet uses."""

    # None: use run_sync() where the browser supports it, else the
    # synchronous-request fallback. False forces the fallback (for testing).
    _jspi = None

    # Most records one lookup miss fetches at once (see _get()).
    _batch = 200

    def __init__(self):
        self._cache = {}
        # Handles the loaded records refer to, not loaded yet: type -> {handle: None}.
        self._nearby = {}
        self.requests = 0  # round trips this run, for measuring

    def _clear(self):
        self._cache.clear()
        self._nearby.clear()
        self.requests = 0

    def _keep(self, object_type, handle, obj):
        """Caches a record, and notes the records it refers to as nearby."""
        self._cache[(object_type, handle)] = obj
        self._nearby.get(object_type, {}).pop(handle, None)
        if obj is None:
            return
        try:
            refs = obj.get_referenced_handles_recursively()
        except Exception:
            return
        for class_name, ref in refs:
            ref_type = class_name.lower()
            if ref and (ref_type, ref) not in self._cache:
                self._nearby.setdefault(ref_type, {})[ref] = None

    def _get(self, object_type, handle):
        """One record. On a miss, fetches it together with the other
        records of that type the loaded ones refer to (a family's children,
        a person's parents' families...), in one request: code written for
        desktop Gramps looks records up one at a time, and is usually about
        to ask for those next. Wrong guesses only cost fetching a record
        that isn't used."""
        if not handle:
            return None
        key = (object_type, handle)
        if key not in self._cache:
            from pyodide.ffi import can_run_sync, run_sync
            if self._jspi is not False and can_run_sync():
                nearby = [h for h in self._nearby.get(object_type, {})
                          if h != handle and (object_type, h) not in self._cache]
                if nearby:
                    run_sync(self.preload(object_type, [handle] + nearby[:self._batch - 1]))
                    if key not in self._cache:  # not found, or not visible
                        self._keep(object_type, handle, None)
                else:
                    self.requests += 1
                    self._keep(object_type, handle, run_sync(get_object(object_type, handle, True)))
            else:
                self.requests += 1
                self._keep(object_type, handle, _get_object_sync(object_type, handle))
        return self._cache[key]

    async def preload(self, object_type, handles):
        """Fetches many records at once into this run's cache, so the
        lookups that follow don't each wait on their own request. Uses
        filter() (one /query/ request per 200 handles, several in flight
        at once) and reads each record whole, in the form Gramps stores
        it. Handles already cached, or empty, are skipped; ones that don't
        exist are left to the normal lookup. Async: Gramplet code needn't
        write await (autoAwait.ts adds it)."""
        import asyncio
        import json as _json
        wanted = []
        for handle in dict.fromkeys(handles):
            if not handle or (object_type, handle) in self._cache:
                continue
            known = _changes_lookup(object_type, handle, "object")
            if known is not _CH_MISS:
                self._keep(object_type, handle, known)
                continue
            wanted.append(handle)
        if not wanted:
            return
        class_name, fields = _sync_db_fields(object_type)

        async def batch(chunk):
            self.requests += 1
            rows = await filter(object_type, where="handle in " + _json.dumps(chunk),
                                what=fields, limit=None)
            for row in rows:
                stored = {"_class": class_name, "handle": row["handle"]}
                stored.update((k, row[k]) for k in fields)
                self._keep(object_type, row["handle"], _changes_track_object(
                    object_type, row["handle"], stored))

        await asyncio.gather(*(batch(wanted[i:i + 200]) for i in range(0, len(wanted), 200)))

    def get_dbname(self):
        """The tree's name, as Gramps Connect shows it ("" in browsers
        without JSPI). Fetched once per run."""
        if "dbname" not in self._cache:
            from pyodide.ffi import can_run_sync, run_sync
            self._cache["dbname"] = (run_sync(_bridge.getDbName())
                                     if self._jspi is not False and can_run_sync() else "")
        return self._cache["dbname"]

    def get_name_group_mapping(self, surname):
        # No server-side name grouping table: each surname is its own group.
        return surname

    def is_open(self):
        return True

    # Gramps desktop code connects to database signals (person-update and
    # so on). A run never sees a later change: the app re-runs the Gramplet.
    def connect(self, signal, method):
        return 0

    def disconnect(self, signal_id):
        pass


_SYNC_DB_FIELDS = {}


def _sync_db_fields(object_type):
    """(class name, top-level field names but handle) of a record type."""
    if object_type not in _SYNC_DB_FIELDS:
        import gramps.gen.lib
        from gramps.gen.lib.json_utils import object_to_dict
        class_name = {"repository": "Repository", "media": "Media"}.get(object_type, object_type.capitalize())
        fields = [k for k in object_to_dict(getattr(gramps.gen.lib, class_name)())
                  if k not in ("_class", "handle")]
        _SYNC_DB_FIELDS[object_type] = (class_name, fields)
    return _SYNC_DB_FIELDS[object_type]


def _get_object_sync(object_type, handle):
    """get_object(), but blocking: bridge.getObjectSync() in the worker."""
    import json as _json
    known = _changes_lookup(object_type, handle, "object")
    if known is not _CH_MISS:
        return known
    raw_json = _bridge.getObjectSync(object_type, handle, True)
    if raw_json == "null":
        return None
    data = _json.loads(raw_json)
    return _changes_track_object(object_type, handle, _fix_object_dict(data, object_type.capitalize()))


# Synchronous like Gramps' own, and never awaited (autoAwait.ts's _DB_SYNC):
# the same as sync_db's.
Db.get_dbname = lambda self: sync_db.get_dbname()
Db.get_name_group_mapping = lambda self, surname: sync_db.get_name_group_mapping(surname)


def _bind_sync_db_methods(object_type):
    def get_from_handle(self, handle):
        return self._get(object_type, handle)

    def has_handle(self, handle):
        return self._get(object_type, handle) is not None

    get_from_handle.__name__ = f"get_{object_type}_from_handle"
    has_handle.__name__ = f"has_{object_type}_handle"
    setattr(SyncDb, get_from_handle.__name__, get_from_handle)
    setattr(SyncDb, has_handle.__name__, has_handle)


for _object_type in (
    "person", "family", "event", "place", "repository",
    "source", "citation", "media", "note", "tag",
):
    _bind_sync_db_methods(_object_type)
del _object_type

sync_db = SyncDb()


# The run context -- what the app told this particular run about the view
# it's running under (see RunGrampletRequest in types.ts): which record is
# selected, which filter is applied, and which person the user has set as
# their Home person. Held as plain handles/strings, set synchronously by
# _set_run_context() before every run (see runOne() in this file), and
# only turned into real Gramps objects by get_selected()/get_home_person()
# below -- a Gramplet that never asks for them pays nothing, where the
# earlier \`selected\` *global* this replaces cost an unconditional network
# round trip on every run whether or not the code touched it. \`_where_expr\`
# needs no such lazy fetch (get_filter() below just hands back the raw
# string), but lives here alongside the other two since it's set by the
# same call at the same time, for the same reason (RunGrampletRequest's own
# whereExpr, see types.ts).
_selected_type = None
_selected_handle = None
_selection_handles = []
_home_person_handle = None
_where_expr = None
_filter_type = None

# Per-run memo for the two functions below, so calling get_selected()
# twice in one Gramplet is one fetch, not two -- keyed by nothing (there's
# at most one of each per run), cleared by _set_run_context() so a
# previous run's object can never leak into the next one's.
_UNFETCHED = object()
_selected_object = _UNFETCHED
_home_person_object = _UNFETCHED


def _set_run_context(new_selected_type, new_selected_handle, new_home_person_handle, new_where_expr, new_filter_type,
                     new_selection_handles=None):
    global _selected_type, _selected_handle, _home_person_handle, _where_expr, _filter_type
    global _selected_object, _home_person_object, _selection_handles
    _selected_type = new_selected_type
    _selected_handle = new_selected_handle
    _selection_handles = list(new_selection_handles or [])
    _home_person_handle = new_home_person_handle
    _where_expr = new_where_expr
    _filter_type = new_filter_type
    _selected_object = _UNFETCHED
    _home_person_object = _UNFETCHED
    # Desktop Gramplet classes left from a run that failed before
    # _run_desktop_gramplets() took them.
    import sys
    if "gramps.gen.plug._gramplet" in sys.modules:
        sys.modules["gramps.gen.plug._gramplet"]._DEFINED.clear()


# The tree's Preferences that Gramps itself has a setting for
# (RunGrampletRequest.grampsSettings, see grampletSettings.ts), set as
# Gramps' own config and name/place formats before every run, so Gramps
# code in a Gramplet shows names and places, and decides who may still be
# living, the way the rest of the app does.
def _apply_gramps_settings(settings_json):
    import json
    from gramps.gen.config import config
    from gramps.gen.display.name import displayer as name_displayer
    from gramps.gen.display.place import displayer as place_displayer, PlaceFormat
    settings = json.loads(settings_json)
    formats = [
        PlaceFormat(f["name"], f["levels"], f["language"], f["street"], f["reverse"])
        for f in settings["placeFormats"]
    ] or [PlaceFormat("Full", ":", "", 0, False)]
    place_displayer.set_formats(formats)
    for key, value in settings["config"].items():
        if key == "preferences.place-format":
            value = value if 0 <= value < len(formats) else 0
        config.set(key, value)
    # The tree's own name formats under their own numbers (a name's
    # "Display as" names one by number), replacing an earlier run's; then
    # the chosen format, by its number if it is already one of them.
    for num in [n for n in name_displayer.name_formats if n < 0]:
        name_displayer.del_name_format(num)
    name_displayer.set_name_format([
        (f["number"], f["name"], f["format"], f["active"]) for f in settings["customNameFormats"]
    ])
    name_displayer.set_default_format(name_displayer.add_name_format("Default", settings["nameFormat"]))


async def get_selected():
    """The record currently shown in the detail pane of the view this
    Gramplet is running on (the same one the app's own Related Panel
    shows -- see ViewStore's own selectedHandle), fetched as a real Gramps
    object (Person, Family, ...): the closest equivalent here to Gramps
    Desktop's own "active person" a sidebar gramplet can react to. None
    when nothing is selected (an empty list, for instance) or when there's
    no list behind it at all (a Gramplet window opened from Home, or the
    editor's Run on list set to No list).

    A Gramplet author never has to know which of the 10 types they got or
    call the right db.get_<type>_from_handle() itself -- deliberately not
    exposed as a separate type+handle pair, precisely to avoid that
    dispatch boilerplate; type(get_selected()).__name__ (e.g. "Person") is
    there if a Gramplet genuinely needs to branch on it. No \`await\`
    needed either (autoAwait.ts inserts it), same as every other builtin
    here.

    One real network round trip the first time it's called in a run (the
    same cost as calling db.get_<type>_from_handle() by hand, just
    automatic), then memoized for the rest of that run."""
    global _selected_object
    if _selected_object is _UNFETCHED:
        _selected_object = (
            await get_object(_selected_type, _selected_handle) if _selected_handle is not None else None
        )
    return _selected_object


async def get_home_person():
    """The Person the user has picked as their Home person, as a real
    gramps.gen.lib.Person -- None if they haven't set one. The app-side
    preference behind it (store/homePersonPreference.ts) is a per-browser,
    tree-scoped localStorage value, the same convention gramps-web itself
    uses, NOT Gramps' own db.default_person -- so this can differ from
    what Gramps desktop would call the home person for the same tree, and
    is None on a browser that has simply never set one, even when the
    tree does have a default_person.

    Same shape as get_selected() above: one round trip on first call in a
    run, memoized after that, no \`await\` needed. Also None when the
    remembered person no longer exists in this tree (deleted, or picked in
    a different tree) -- the same as the Home page, which then shows no
    Home person either."""
    global _home_person_object
    if _home_person_object is _UNFETCHED:
        _home_person_object = (
            await get_object("person", _home_person_handle, _missing_ok=True)
            if _home_person_handle is not None
            else None
        )
    return _home_person_object


async def get_selection(limit=None):
    """Every record selected on the list this Gramplet is running under
    (Ctrl/Shift+click, or Ctrl+A), as real Gramps objects, in the order
    they were selected. It always includes get_selected()'s record: with
    one row selected it is just that record. [] when nothing is selected,
    or there's no list at all.

    A selection can be thousands of records, all of which this fetches:
    give limit to get only the first that many. How many are selected in
    all, without fetching them: count(type, where="handle in Env.SELECTION").
    Fetched together, a request per 200 records, several at once, and kept
    for the rest of the run, so sync_db/db lookups of them cost nothing
    more. No await needed (autoAwait.ts adds it)."""
    if _selected_type is None:
        return []
    handles = list(dict.fromkeys(h for h in _selection_handles if h))
    if _selected_handle and _selected_handle not in handles:
        handles.insert(0, _selected_handle)
    if limit is not None:
        handles = handles[:max(int(limit), 0)]
    await sync_db.preload(_selected_type, handles)
    # A record deleted since, or one this user can't see, is left out.
    found = (sync_db._cache.get((_selected_type, handle)) for handle in handles)
    return [obj for obj in found if obj is not None]


def get_filter(object_type=None):
    """The where_expr string currently applied on the view this Gramplet is
    running on -- FilterBar's own search box and the "Filters" picker's
    saved filter/Custom Rule, ANDed together when both are active (see
    PyodidePocPanel.tsx's grampletFilterExpr()) -- the same string filter()'s
    own \`where\` argument takes, or None when no filter is active from
    either surface, or there's no list behind it at all. Unlike get_selected()/get_home_person() this
    is a plain string already, not a handle needing a fetch -- no \`await\`
    needed, and no round trip either way.

    get_filter("person") (or any other object type) returns the filter only
    if it's a filter on that type -- None if the open list is some other
    type, so it's always safe to pass straight to filter("person", ...).
    Matters for a Gramplet in its own window, which runs against whichever
    list happens to be open."""
    if object_type is not None and object_type != _filter_type:
        return None
    return _where_expr


def and_filters(*clauses):
    """ANDs together where_expr clauses, skipping any that are None/empty --
    e.g. and_filters(get_filter(), "gender == 1") builds on the view's
    current filter without needing an \`if\` to avoid a leading/dangling
    "and". Returns None (filter()'s own default) if every clause is
    falsy, never an empty string. Each clause is parenthesized, so one
    with an "or" in it ("a or b") stays together rather than binding to
    its neighbor."""
    return " and ".join(f"({c})" for c in clauses if c) or None


# set_column_titles()/row(): named and shaped after Gramps desktop's own
# GrampyScript addon (../addons-source/GrampyScript/) -- call
# set_column_titles(...) once (optional) and row(...) per row to build a
# table instead of returning a plain
# string; PyodidePocPanel.tsx/GrampletEditDialog.tsx render it as a real
# GUI table (GrampletResultView.tsx) rather than a Code block whenever any
# rows were appended. Reset before every run (see onmessage below), not
# just once at bootstrap, so a previous run's table can't leak into the
# next one's result. A row() argument can be a whole primary object
# (Person/Event/...), not just a hand-picked field -- see _cell()/
# _describe_object() below -- and renders as a link, not a repr. html(markup)
# is a second way to add to the result, for raw HTML/SVG instead of a
# table -- see html() below. print() is a third (redefined below, not left
# as the real builtin hooked via pyodide's own stdout option): all three
# accumulate into _gramplet_blocks, one block per table (a run of row()
# calls), per html() call, and per run of consecutive print() calls, in
# call order -- see _flush_table()/_flush_print()/html()/print() below and
# GrampletBlock in types.ts. A Gramplet that only ever calls one of the
# three still gets exactly the single block it always did.
_gramplet_columns = None
_gramplet_rows = []
# One set per column index, of every _cell_kind() seen there across every
# row() call -- how _build_table() names an un-set_column_titles()'d column
# "Person"/"Date"/... instead of "Column N" when every value it saw agreed on one
# kind (a None in some rows doesn't break that -- _cell_kind(None) is None
# and contributes nothing to the set).
_gramplet_column_kinds = []
# Appended to by _flush_table()/_flush_print()/html() -- see above. Empty
# means the code never called row(), html(), or print(). Always the *first*
# entry of _gramplet_sink_stack below (never appended to directly by name
# any more) -- it's what _report_progress()/_finalize_blocks() serialize as
# the whole run's output, nested "columns" blocks included.
_gramplet_blocks = []
# The append target every table/html/print flush actually writes to --
# _gramplet_blocks until st.columns() (stBootstrap.ts) is in play, at which
# point a 'with col:' block (stBootstrap.ts's _Column) pushes that column's
# own list here for its duration, so anything a Gramplet writes inside it
# (row()/html()/print(), or another st.* widget) lands nested inside that
# column's block instead of at the top level. Always at least one entry
# deep, and always back to exactly [_gramplet_blocks] by the time a run
# ends -- _Column.__exit__ pops what it pushed.
_gramplet_sink_stack = [_gramplet_blocks]
# Text from consecutive print() calls, not yet flushed into its own block --
# see print()/_flush_print() below.
_gramplet_print_buffer = []

def _reset_table():
    # Name kept from when this only reset the table (still called that way
    # from onmessage below) -- now the one place every per-run global gets
    # cleared, table or not, so nothing from one run leaks into the next.
    global _gramplet_columns, _gramplet_rows, _gramplet_column_kinds, _gramplet_blocks, _gramplet_sink_stack, _gramplet_print_buffer
    _gramplet_columns = None
    _gramplet_rows = []
    _gramplet_column_kinds = []
    _gramplet_blocks = []
    _gramplet_sink_stack = [_gramplet_blocks]
    _gramplet_print_buffer = []
    _unlabeled_family_cells.clear()
    sync_db._clear()

def set_column_titles(*names):
    # NOT the same thing as st.columns() (stBootstrap.ts) -- this one only
    # names the header row of the *next* row()-built table; st.columns()
    # lays out side-by-side regions of the result. Named apart (was
    # columns()) after that name clash caused a real bug: a Gramplet that
    # assigned columns = st.columns(...) shadowed this bare builtin in the
    # shared Pyodide global namespace (gramplet runs don't get a fresh
    # globals dict each time, see pyodideWorker's runOne()) for every run
    # afterward, in every Gramplet, until the worker restarted.
    global _gramplet_columns
    # Flushes any print() output buffered since the last row()/html() call
    # into its own block first, so a print() -> set_column_titles()/row()
    # sequence keeps the print output's place ahead of the table it
    # precedes instead of folding it into whatever comes next.
    _flush_print()
    _gramplet_columns = [str(n) for n in names]

def html(markup, key=None):
    # Adds a block to the result, for raw HTML/SVG -- e.g. an SVG string
    # built by hand, or a chart library's own .render() output (pygal's Pie,
    # say): html(chart.render(is_unicode=True)). Unsanitized here, and
    # GrampletResultView.tsx no longer sanitizes it either (DOMPurify
    # removed there -- Gramplet authors are trusted, see that file's own
    # HtmlOutput doc comment): markup reaches the DOM exactly as given,
    # <script> tags included -- which is what actually makes pygal's own
    # embedded hover-tooltip script run, for exactly that example. Flushes
    # any pending print buffer and/or table first, so html()/row()/print()
    # calls interleaved in any order each keep their own place in the result
    # instead of one silently discarding another.
    # pygal (and other chart libs) default render() to bytes, not str --
    # str(b"...") would give the literal "b'...'" repr instead of the
    # markup, so decode bytes here rather than requiring every Gramplet to
    # remember render(is_unicode=True).
    if isinstance(markup, (bytes, bytearray)):
        markup = markup.decode("utf-8")
    _flush_print()
    _flush_table()
    # With a key, a click on a record link in this markup (e.g. a person
    # in a Cairo drawing, from tag_begin(cairo.TAG_LINK, ...)) reruns the
    # Gramplet instead of showing the app's own popup, and this call
    # returns that record's handle on that rerun (None on every other).
    block = {"type": "html", "markup": str(markup)}
    if key is not None:
        block["key"] = str(key)
    _gramplet_sink_stack[-1].append(block)
    if key is not None and _st_event_key == str(key):
        return _st_event_value
    return None

def relationship_chart(paths, start_label=None):
    """Draws paths from db.get_relationship_paths() as the app's own
    relationship chart, the way a family tree shows them: a run of parents
    or children one column, one row per generation, the common ancestor
    (or ancestor couple) above the two sides, a marriage across with
    rings, and the parents above a sibling link. So an ordinary
    relationship is the "inverted V", and a chain through marriages is
    several side by side. Each card shows that person's name and years
    (from the app, in the user's display settings) and their "label";
    start_label names the first person, who has none ("Home Person", in
    the user's language, when left out).

    paths is one path or a list of them: with more than one, a pager
    above the chart switches between them. A path is plain data, so it can
    be changed first: relabel someone (step["label"] = "..."), or build one
    by hand in the same shape. Clicking a card offers the same choices as
    a person in a row() table."""
    import json as _json
    if isinstance(paths, dict):
        paths = [paths]
    if not isinstance(paths, (list, tuple)) or not paths or not all(
        isinstance(p, dict) and isinstance(p.get("steps"), list) and p["steps"] for p in paths
    ):
        raise TypeError("relationship_chart() takes a path from db.get_relationship_paths(), or a list of them")
    _flush_print()
    _flush_table()
    # Round-tripped through JSON so a DataDict or other dict subclass in
    # it arrives as plain data, and a value JSON can't carry fails here
    # with a Python error rather than later in the worker.
    _gramplet_sink_stack[-1].append({
        "type": "relationship-chart",
        "paths": _json.loads(_json.dumps(list(paths))),
        "startLabel": None if start_label is None else str(start_label),
    })

def bibliography(cited, title=None):
    """Lists citations as a numbered bibliography, the way Gramps' reports
    print endnotes: each source once, numbered, with its citations lettered
    below it. Every citation is written exactly as its own Formatted
    citation shows it: its manual text if it has some, otherwise in the
    format chosen for it, for its source, or for the tree. The list has its
    own Copy button.

    cited is one citation or a list of them: Citation objects, records from
    citations(), or their handles. Repeats are listed once. They're sorted
    by repository, then source, then date, then page. title, if given,
    heads the list."""
    if isinstance(cited, (str, dict)) or hasattr(cited, "handle"):
        cited = [cited]
    handles = []
    for item in cited:
        if isinstance(item, str):
            handle = item
        elif isinstance(item, dict):
            handle = item.get("handle")
        else:
            handle = getattr(item, "handle", None)
        if not isinstance(handle, str) or not handle:
            raise TypeError("bibliography() takes citations: Citation objects, records from citations(), or their handles")
        if handle not in handles:
            handles.append(handle)
    _flush_print()
    _flush_table()
    _gramplet_sink_stack[-1].append({
        "type": "bibliography",
        "handles": handles,
        "title": None if title is None else str(title),
    })

def _matplotlib_figure_from(obj):
    # Never imports matplotlib itself -- only recognizes it if the
    # Gramplet's own code already did (sys.modules lookup), so a Gramplet
    # that never touches matplotlib never pays for loading it just because
    # print() knows how to handle one. Handles both \`print(fig)\` and the
    # bare \`print(plt)\` case (the latter matching the habit of ending a
    # matplotlib script with a trailing \`plt\`, e.g. from JupyterLite/IPython,
    # where it means "the current figure").
    import sys
    plt_mod = sys.modules.get("matplotlib.pyplot")
    if plt_mod is None:
        return None
    if obj is plt_mod:
        return plt_mod.gcf()
    figure_mod = sys.modules.get("matplotlib.figure")
    if figure_mod is not None and isinstance(obj, figure_mod.Figure):
        return obj
    return None

def _plotly_figure_from(obj):
    # Mirrors _matplotlib_figure_from above: never imports plotly itself,
    # only recognizes a Figure once the Gramplet's own code already
    # imported plotly.graph_objects (sys.modules lookup) -- a plain
    # \`import plotly.express as px\` pulls that in as a dependency, so
    # px.bar(...)'s return value (a real go.Figure under the hood) is
    # recognized the same way a graph_objects.Figure built by hand is.
    import sys
    go_mod = sys.modules.get("plotly.graph_objects")
    if go_mod is None:
        return None
    if isinstance(obj, go_mod.Figure):
        return obj
    return None

def print(*args, sep=" ", end="\\n", **kwargs):
    # Redefined rather than left as the real builtin captured via pyodide's
    # own stdout option (see getPyodide() below) -- that captures every
    # line written to sys.stdout into one buffer for the whole run, always
    # shown before the run's own html()/row() output no matter when it was
    # actually printed relative to them. Routing print() through the same
    # _gramplet_blocks list as html()/row() instead keeps it in true call
    # order with them. Buffers consecutive calls into one block (like row()
    # does for a table) rather than one block per call, flushed by
    # _flush_print() -- called from set_column_titles()/row()/html() when one of
    # those interrupts a run of prints, and from _finalize_blocks() at the
    # run's end. Swallows **kwargs (file=, flush=, ...) -- none of them
    # mean anything without a real stdout stream to honor them.
    if len(args) == 1:
        fig = _matplotlib_figure_from(args[0])
        if fig is not None:
            # html() itself calls _flush_print()/_flush_table(), so any
            # print() output queued before this call keeps its place ahead
            # of the image rather than being reordered.
            import io, base64, sys
            buf = io.BytesIO()
            fig.savefig(buf, format="png", bbox_inches="tight")
            sys.modules["matplotlib.pyplot"].close(fig)
            html(f'<img src="data:image/png;base64,{base64.b64encode(buf.getvalue()).decode()}">')
            return
        fig = _plotly_figure_from(args[0])
        if fig is not None:
            # Render the figure as *data*, not code: emit its plain JSON
            # spec ({data, layout, ...}) as a "chart" block, which
            # ChartOutput.tsx draws with the app's own trusted, bundled
            # plotly.js (Plotly.newPlot). The earlier path instead dropped
            # plotly's own to_html() <div>+<script> into an html() block, and
            # GrampletResultView rebuilt and ran that <script> in the app's
            # own page -- code the Gramplet supplied, with the viewer's token
            # in reach. A chart the app renders from the Gramplet's data has
            # no such reach. The ResizeObserver redraw that to_html()'s
            # post_script used to carry now lives in ChartOutput.tsx too.
            #
            # plotly.io.to_json picks its JSON engine via
            # plotly.io.json.config.default_engine, "auto" by default --
            # "auto" means "orjson if it imports cleanly, else json", and our
            # own gi/orjson stub wheel (scripts/build-stub-wheels.py, loaded
            # for gramps.gen.lib's own minimal json_utils needs) does import
            # cleanly, so plotly picks "orjson" and then promptly breaks on
            # the real orjson-only API surface it needs (orjson.OPT_NON_STR_KEYS
            # et al, which our stub was never meant to provide). Forcing
            # "json" sidesteps orjson entirely, using plotly's pure-Python
            # json.dumps()-based path -- cheap/idempotent to set per call, and
            # it doesn't touch the shared orjson stub gramps.gen.lib needs.
            import json as _json
            import plotly.io as pio
            pio.json.config.default_engine = "json"
            _flush_print()
            _flush_table()
            _gramplet_sink_stack[-1].append({
                "type": "chart",
                "engine": "plotly",
                # to_json handles numpy arrays and other plotly types the
                # plain dict wouldn't; round-tripped back to a dict so it
                # travels as ordinary data over postMessage.
                "spec": _json.loads(pio.to_json(fig)),
            })
            return
    _flush_table()
    _gramplet_print_buffer.append(sep.join(_safe_str(a) for a in args) + end)
    # Pushes what the result would look like right now (not yet flushed
    # into _gramplet_blocks -- see _report_progress() below) back to the
    # main thread immediately, so a print()-then-time.sleep() loop shows
    # each line as it's printed instead of only once the whole run
    # finishes and _finalize_blocks() is called.
    _report_progress()

# No install_packages()-style builtin needed for pygal (or anything else
# scripts/copy-wasm.mjs pre-bundles this way): those are registered as
# real entries in public/pyodide/pyodide-lock.json, the same registry
# Pyodide's own distribution and micropip itself live in, so a Gramplet
# just writes a plain import pygal -- see onmessage below, which calls
# pyodide.loadPackagesFromImports() (Pyodide's own static-import scanner)
# on the code before running it, exactly the mechanism that makes any of
# Pyodide's hundreds of built-in packages "just importable" with no
# explicit load call. Confirmed live: import pygal alone, no prior
# get_object()/filter() call to have warmed anything up first, correctly
# pulls in its full dependency chain (importlib-metadata, zipp) via
# Pyodide's own dependency resolution, no micropip/PyPI round trip at all.

# Gramps' own gen.datehandler.displayer (locale-aware, calendar-aware,
# ~30 per-locale parser modules) isn't in the minimal wheel (see
# scripts/build-gramps-wheel.py) -- deliberately excluded, it's a lot of
# weight just for a table cell. This is a plain-English subset covering
# the common cases (a single date, before/after/about, range/span, a
# year-only date), not full Gramps date-display fidelity: modifier/
# quality constants copied from gramps.gen.lib.date.Date (MOD_BEFORE=1,
# MOD_AFTER=2, MOD_ABOUT=3, MOD_RANGE=4, MOD_SPAN=5, MOD_TEXTONLY=6) since
# that module isn't necessarily loaded (get_object() hasn't been called).
_MONTH_NAMES = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_MODIFIER_PREFIX = {1: "before ", 2: "after ", 3: "about "}

def _format_single_date(day, month, year):
    if not day and not month and not year:
        return ""
    parts = []
    if day:
        parts.append(str(day))
    if month:
        parts.append(_MONTH_NAMES[month] if 1 <= month <= 12 else str(month))
    if year:
        parts.append(str(year))
    return " ".join(parts)

def _format_date(modifier, dateval, text):
    if modifier == 6 or not dateval:  # MOD_TEXTONLY, or no dateval at all
        return text or ""
    start = _format_single_date(*dateval[0:3])
    if modifier in (4, 5) and len(dateval) >= 7:  # MOD_RANGE, MOD_SPAN
        stop = _format_single_date(*dateval[4:7])
        if start and stop:
            return f"{'between' if modifier == 4 else 'from'} {start} {'and' if modifier == 4 else 'to'} {stop}"
    if start:
        return f"{_MODIFIER_PREFIX.get(modifier, '')}{start}"
    return text or ""

def _is_date_dict(value):
    return isinstance(value, dict) and value.get("_class") == "Date"

def _is_date_object(value):
    # type(value).__name__ rather than an isinstance/gramps.gen.lib.Date
    # check -- that class may not even be imported yet (get_object() is
    # lazy), and this is enough to recognize one without forcing it.
    return type(value).__name__ == "Date" and hasattr(value, "dateval")

def _is_stdlib_datetime(value):
    # A plain Python datetime.date/datetime.datetime -- distinct from
    # gramps.gen.lib.Date above (e.g. datetime.datetime.fromtimestamp(
    # person.change), the usual way to turn a primary object's Unix-epoch
    # "change" field into something row()-able). isinstance rather than
    # the name-check _is_date_object uses -- datetime is always-available
    # stdlib, no lazy gramps wheel install to avoid forcing here.
    import datetime
    return isinstance(value, datetime.date)

def _format_stdlib_datetime(value):
    import datetime
    label = f"{value.day} {_MONTH_NAMES[value.month]} {value.year}"
    if isinstance(value, datetime.datetime):
        label += value.strftime(" %H:%M:%S")
    return label

def _pp(value):
    # Dtype-aware, not just str(value) -- a Date (either the REST/query
    # struct dict a filter() json_path select can return, e.g.
    # what=["birth.date"], or a real gramps.gen.lib.Date from an object
    # get_object() returned) formats as a real date, not a raw dict/repr.
    # GrampyScript's own pp() special-cases many more gramps.gen.lib
    # object types (Person/Event/Family/...); this can grow the same way.
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return "; ".join(_pp(v) for v in value)
    if _is_date_dict(value):
        return _format_date(value.get("modifier", 0), value.get("dateval"), value.get("text", ""))
    if _is_date_object(value):
        return _format_date(value.modifier, tuple(value.dateval), value.text)
    if _is_stdlib_datetime(value):
        return _format_stdlib_datetime(value)
    return _safe_str(value)

def _safe_str(value):
    # str() that can't fail, for print() and _pp(). Never Gramps' own
    # DataDict.__str__: it builds a real object from the dict first, which
    # raises for a partial record (a filter() result has no "_class"),
    # raises again for a read-only one (it caches the object into the
    # dict), and for a whole record only gives "<...Person object at 0x..>".
    if isinstance(value, str):
        return value
    if _is_primary_dict(value) or _is_primary_object(value):
        return _describe_object(value)
    if _is_date_dict(value) or _is_date_object(value):
        return _pp(value)
    if isinstance(value, dict):
        plain = {k: v for k, v in value.items() if k != "_object"}
        if "_class" in plain:
            # A type, name, ... -- Gramps' own text if it has any
            # ("Birth"), the plain dict if it's only the default repr.
            try:
                from gramps.gen.lib.json_utils import data_to_object
                text = str(data_to_object(plain))
                if not (text.startswith("<") and " object at 0x" in text):
                    return text
            except Exception:
                pass
        return dict.__repr__(plain)
    try:
        return str(value)
    except Exception:
        try:
            return repr(value)
        except Exception:
            return object.__repr__(value)

# Primary-object cells: a row() argument that's a whole Person/Event/...
# (real gramps.gen.lib object, or its raw JSON/DataDict form -- the same
# two shapes _is_date_dict/_is_date_object tell apart above) renders as a
# link instead of a stringified repr -- see ObjectCell in types.ts and
# ObjectCellButton.tsx, which turns {kind, objectType, handle, text} into
# clickable text with an "Open in <view>" (+ Map/Timeline/Tree) popup.
_PRIMARY_CLASSES = {
    "Person", "Family", "Event", "Place", "Repository",
    "Source", "Citation", "Media", "Note", "Tag",
}

def _is_primary_dict(value):
    return isinstance(value, dict) and value.get("_class") in _PRIMARY_CLASSES

def _is_primary_object(value):
    # Same reasoning as _is_date_object: name-check rather than isinstance,
    # so this doesn't force gramps.gen.lib to be imported just to ask.
    return type(value).__name__ in _PRIMARY_CLASSES and hasattr(value, "handle")

def _field(value, key):
    # Normalizes DataDict/plain-dict access (.get) against real-object
    # access (getattr) -- every helper below reads through this so it
    # works on whichever of the two shapes _cell() handed it.
    return value.get(key) if isinstance(value, dict) else getattr(value, key, None)

def _type_label(value):
    # A GrampsType-valued field (Event.type, Note.type, ...) serializes as
    # {"_class": "EventType", "value": 12, "string": ""} -- "string" is
    # only populated for a *custom* type, so a built-in type (e.g. Birth)
    # needs decoding via the real GrampsType subclass. That class is only
    # importable once the minimal gramps wheel is installed, which by this
    # point it always is: every path that can hand row() a primary
    # dict/object (filter()/get_object()/get_raw_object(), see this file's
    # top doc comment) already installed it to build the DataDict/object
    # in the first place. The real-object form (already a GrampsType
    # instance) just needs str().
    if value is None:
        return ""
    if not isinstance(value, dict):
        return str(value)
    string = value.get("string") or ""
    if string:
        return string
    cls, num = value.get("_class"), value.get("value")
    if cls and num is not None:
        try:
            import gramps.gen.lib as _gen_lib
            type_cls = getattr(_gen_lib, cls, None)
            if type_cls is not None:
                return str(type_cls(num))
        except Exception:
            pass
    return string

def _name_label(name):
    if name is None:
        return ""
    given = _field(name, "first_name") or ""
    surnames = " ".join(
        s for s in (_field(sn, "surname") for sn in (_field(name, "surname_list") or [])) if s
    )
    return f"{given} {surnames}".strip()

def name_of(person_or_name):
    """A person's display name -- given name, then surnames ("Root
    Ancestor"), the label row() shows without the Gramps ID. Takes a
    person (a real Person, or a record from people()/get_raw_object(), or
    a filter() result with "primary_name" in what=) or one of their names
    (person.primary_name, an entry of person.alternate_names). "" for
    None."""
    if person_or_name is None:
        return ""
    primary = _field(person_or_name, "primary_name")
    return _name_label(primary if primary is not None else person_or_name)

# One-hop relations _describe_object()/_summary_fields() read a label
# from -- a family's father/mother names, a citation's source title --
# when a filter() call asked for them with a dotted what= entry
# ("father.primary_name", "source.title"), which arrives as that flat
# dotted key, or already nested (a dict under "father"/"source").
_SUMMARY_RELATIONS = ("father", "mother", "source")

def _related(value, rel):
    nested = _field(value, rel)
    if isinstance(nested, dict):
        return nested
    if not isinstance(value, dict):
        return None
    prefix = rel + "."
    found = {k[len(prefix):]: v for k, v in value.items() if isinstance(k, str) and k.startswith(prefix) and v is not None}
    return found or None

def _describe_object(value):
    # Dbase-free counterpart to the app's own summaryLine() (components/
    # related/summary.ts, what "Referenced by" and every other reference
    # row shows): the Gramps ID first, then the same per-type text, built
    # from whatever fields this record carries. GrampletResultView.tsx
    # relabels a table's links with summaryLine() itself from
    # _summary_fields() below (so names and dates follow the tree's
    # Preferences); this text is the fallback, and what change summaries
    # (changesBootstrap.ts) show.
    cls = value.get("_class") if isinstance(value, dict) else type(value).__name__
    gid = _field(value, "gramps_id")
    text = ""
    if cls == "Person":
        text = _name_label(_field(value, "primary_name")) or "Person"
    elif cls == "Family":
        names = [_name_label(_field(p, "primary_name")) for p in (_related(value, "father"), _related(value, "mother")) if p]
        text = " & ".join(n for n in names if n) or "Family"
    elif cls == "Event":
        date = _field(value, "date")
        date_text = _pp(date) if date is not None else ""
        text = ": ".join(x for x in (_type_label(_field(value, "type")), date_text) if x) or _field(value, "description") or "Event"
    elif cls == "Place":
        text = _field(value, "title") or _field(_field(value, "name"), "value") or "Place"
    elif cls == "Media":
        text = _field(value, "desc") or _field(value, "path") or "Media"
    elif cls == "Source":
        text = _field(value, "title") or "Source"
    elif cls == "Repository":
        text = _field(value, "name") or "Repository"
    elif cls == "Citation":
        source = _related(value, "source")
        text = ", ".join(x for x in (_field(source, "title") if source else "", _field(value, "page")) if x) or "Citation"
    elif cls == "Note":
        raw = _field(_field(value, "text"), "string") or ""
        text = raw.strip().replace("\\n", " ")[:40] or "Note"
    elif cls == "Tag":
        return _field(value, "name") or "Tag"
    else:
        text = cls
        if not gid:
            handle = _field(value, "handle")
            return f"{cls} [{str(handle)[:8]}]" if handle else cls
    return f"[{gid}] {text}" if gid else text

# The fields of a record summaryLine() (components/related/summary.ts)
# reads, copied into an ObjectCell's "fields" so the app can label the
# link exactly as "Referenced by" would. Only what's there: a filter()
# result has just its what= fields.
_SUMMARY_KEYS = ("gramps_id", "primary_name", "date", "description", "title", "name", "desc", "path", "page")

def _summary_fields(value):
    if not isinstance(value, dict):
        try:
            from gramps.gen.lib.json_utils import object_to_dict
            value = object_to_dict(value)
        except Exception:
            return None
    fields = {k: value[k] for k in _SUMMARY_KEYS if value.get(k) is not None}
    if value.get("type") is not None:
        fields["type"] = _type_label(value.get("type"))
    text = _field(value.get("text"), "string") if isinstance(value.get("text"), dict) else None
    if text:
        fields["text"] = {"string": text[:200]}
    for rel in _SUMMARY_RELATIONS:
        nested = _related(value, rel)
        if nested:
            fields[rel] = {k: v for k, v in nested.items() if k in ("primary_name", "title", "gramps_id")}
    return fields

# Family cells row() made from a record without its parents' names (a
# whole record, or a real Family, has only father_handle/mother_handle):
# _label_families() looks those names up for the whole run in one request
# once it ends, so the link reads "[F0001] Ann Smith & John Smith" rather
# than "[F0001] Family". Cleared per run by _reset_table().
_unlabeled_family_cells = []

def _cell(value):
    if _is_primary_dict(value) or _is_primary_object(value):
        cls = value.get("_class") if isinstance(value, dict) else type(value).__name__
        cell = {
            "kind": "object",
            "objectType": cls.lower(),
            "handle": _field(value, "handle"),
            "text": _describe_object(value),
        }
        fields = _summary_fields(value)
        if fields:
            cell["fields"] = fields
        if (
            cls == "Family"
            and cell["handle"]
            and not (_related(value, "father") or _related(value, "mother"))
            and (_field(value, "father_handle") or _field(value, "mother_handle"))
        ):
            _unlabeled_family_cells.append(cell)
        return cell
    if _is_date_dict(value) or _is_date_object(value) or _is_stdlib_datetime(value):
        # Text plus a key to sort by (types.ts's DateCell), so a column of
        # dates sorts by date rather than alphabetically.
        return {"kind": "date", "text": _pp(value), "sort": _date_sort_key(value)}
    return _pp(value)

def _date_sort_key(value):
    # Gramps Dates by sortval (their day number; 0 = no usable date, which
    # sorts last like an empty cell), Python dates by their ISO form. The
    # two kinds don't sort sensibly against each other in one column, but a
    # column holds one kind.
    if _is_stdlib_datetime(value):
        return value.isoformat()
    sortval = value.get("sortval") if isinstance(value, dict) else getattr(value, "sortval", 0)
    return f"{sortval:08d}" if sortval else ""

async def _label_families():
    # See _unlabeled_family_cells above. The same fields a filter() call
    # with what=["father.primary_name", ...] gets, so the cell is then
    # labeled exactly as that one would be. Calls the bridge directly, not
    # filter(): a Gramplet can rebind that name. A parent this user can't
    # see just leaves that name out, as elsewhere.
    global _unlabeled_family_cells
    import json as _json
    cells, _unlabeled_family_cells = _unlabeled_family_cells, []
    handles = sorted({cell["handle"] for cell in cells})
    found = {}
    for i in range(0, len(handles), 100):
        chunk = handles[i : i + 100]
        args = {
            "where": "handle in [%s]" % ", ".join("'%s'" % h for h in chunk),
            "what": ["gramps_id", "father.primary_name", "mother.primary_name"],
            "order": None,
            "limit": None,
        }
        for item in _json.loads(await _bridge.filter("family", _json.dumps(args))):
            item["_class"] = "Family"
            found[item["handle"]] = item
    for cell in cells:
        item = found.get(cell["handle"])
        if item is None or not (_related(item, "father") or _related(item, "mother")):
            continue
        cell["text"] = _describe_object(item)
        fields = _summary_fields(item)
        if fields:
            cell["fields"] = {**cell.get("fields", {}), **fields}

def _cell_kind(value):
    # What a default (un-set_column_titles()'d) header should call this column, if
    # every row agrees -- the primary object's own _class ("Person",
    # "Family", ...) or "Date"; anything else (plain strings/numbers, or a
    # column mixing kinds) has no opinion, so _build_table() falls back to
    # "Column N" for it exactly as before.
    if _is_primary_dict(value):
        return value.get("_class")
    if _is_primary_object(value):
        return type(value).__name__
    if _is_date_dict(value) or _is_date_object(value) or _is_stdlib_datetime(value):
        return "Date"
    return None

def row(*values):
    # Flushes any print() output buffered since the last flush into its
    # own block first -- same reasoning as set_column_titles() above, since
    # a Gramplet can call row() straight off without ever calling
    # set_column_titles().
    _flush_print()
    for i, v in enumerate(values):
        if i >= len(_gramplet_column_kinds):
            _gramplet_column_kinds.append(set())
        kind = _cell_kind(v)
        if kind:
            _gramplet_column_kinds[i].add(kind)
    _gramplet_rows.append([_cell(v) for v in values])

def _build_table():
    if _gramplet_columns:
        cols = _gramplet_columns
    else:
        cols = []
        for i in range(len(_gramplet_rows[0])):
            kinds = _gramplet_column_kinds[i] if i < len(_gramplet_column_kinds) else set()
            cols.append(next(iter(kinds)) if len(kinds) == 1 else f"Column {i + 1}")
    return {"columns": cols, "rows": _gramplet_rows}

def _flush_table():
    # Turns whatever row()/set_column_titles() have built up since the last flush
    # into a table block and clears them, so a later html() call (or the
    # run ending, via _finalize_blocks()) starts a fresh table instead of
    # folding more rows into one already emitted. No-op if row() wasn't
    # called since the last flush.
    global _gramplet_columns, _gramplet_rows, _gramplet_column_kinds
    if not _gramplet_rows:
        return
    table = _build_table()
    block = {"type": "table", "columns": table["columns"], "rows": table["rows"]}
    if not _gramplet_columns:
        # Named by the app, not the Gramplet: the page shows them in its language.
        block["autoTitles"] = True
    _gramplet_sink_stack[-1].append(block)
    _gramplet_columns = None
    _gramplet_rows = []
    _gramplet_column_kinds = []

def _print_buffer_block():
    # The print buffer's contents (see print() above), as the same
    # escaped/<pre>-wrapped html block shape _flush_print()/_report_
    # progress() below each append -- factored out since both need it,
    # one destructively (clearing the buffer) and one not.
    import html as _html_stdlib
    text = "".join(_gramplet_print_buffer)
    return {"type": "html", "markup": f"<pre>{_html_stdlib.escape(text)}</pre>"}

def _flush_print():
    # Turns whatever print() calls have built up since the last flush into
    # one block and clears the buffer -- see print() above. Reuses the same
    # {type:"html"} block kind an explicit html() call produces (rather than
    # needing a whole separate "this one is plain text" kind) precisely
    # because _print_buffer_block() above already html.escape()s the text
    # first -- print()'s own semantics are "show this value", never "render
    # this as markup", so it stays plain text regardless of what a Gramplet
    # passes it, unlike html()'s markup argument (which reaches the DOM
    # completely unsanitized, see html()'s own doc comment above). No-op if
    # print() wasn't called since the last flush.
    global _gramplet_print_buffer
    if not _gramplet_print_buffer:
        return
    _gramplet_sink_stack[-1].append(_print_buffer_block())
    _gramplet_print_buffer = []

def _report_progress():
    # Sends what _finalize_blocks() would return right now -- every block
    # already flushed, plus the print buffer's contents so far as one more
    # (without actually flushing it, so a later print() call still keeps
    # accumulating into the same block rather than starting a new one each
    # time) -- back to the main thread as a {type: "progress"} message, so
    # a print()-then-time.sleep() loop's output shows up live instead of
    # only once the whole run finishes. See print()'s own call to this and
    # bridge.reportProgress()/pyodideWorker.ts's onmessage for the JS side.
    # Known PoC gap: if the pending print buffer was accumulated inside a
    # still-open 'with col:' block (st.columns(), stBootstrap.ts), this
    # snapshot appends it at the top level rather than nested in that
    # column -- it only lands in the right place once the column actually
    # exits (or the run ends, via _finalize_blocks()) and really flushes.
    # Not fixing here: a live progress snapshot mid-column is a narrow
    # enough case (print()-in-a-loop inside a 'with col:' block) not to be
    # worth complicating this with a nested-copy of the sink stack for.
    import json as _json
    blocks = list(_gramplet_blocks)
    if _gramplet_print_buffer:
        blocks.append(_print_buffer_block())
    _bridge.reportProgress(_json.dumps(blocks))

class _DesktopGrampletHost:
    """What gramps.gen.plug.Gramplet (Gramps Connect's stand-in, see
    scripts/pyodide-stubs/gramps/gen/plug/_gramplet.py) needs from the
    app: the synchronous database and the selected record."""

    db = sync_db

    def get_active(self, nav_type):
        if _selected_type is not None and _selected_type.lower() == str(nav_type).lower():
            return _selected_handle
        return None


def _run_desktop_gramplets():
    # A Gramps desktop text Gramplet (a subclass of gramps.gen.plug's
    # Gramplet defined by this run's code) is constructed and run here,
    # after the code itself, and its text becomes an html() block.
    import sys
    module = sys.modules.get("gramps.gen.plug._gramplet")
    if module is None:
        return
    for cls in module._take_defined("__main__"):
        markup = module.run(cls, _DesktopGrampletHost())
        if markup:
            html(markup)


def _finalize_blocks():
    # Called once from onmessage after the code has finished running --
    # flushes any print buffer and/or table still pending (the common
    # cases: a Gramplet that calls print() and/or row() and never flushes
    # mid-run by also calling html()) and hands back every block the run
    # produced, in call order.
    import json as _json
    _flush_print()
    _flush_table()
    return _json.dumps(_gramplet_blocks)
`;

let bootstrapPromise: Promise<void> | null = null;
function ensureBootstrap(pyodide: PyodideInterface): Promise<void> {
  if (!bootstrapPromise) {
    pyodide.registerJsModule("_gramps_connect_bridge", bridge);
    // ST_BOOTSTRAP_PY (stBootstrap.ts, the `st.*` widget API PoC) runs
    // right after, in the same pyodide global namespace -- it calls
    // BOOTSTRAP_PY's own html() builtin, so it can't run before html()
    // itself is defined. CHANGES_BOOTSTRAP_PY (changesBootstrap.ts) likewise
    // uses BOOTSTRAP_PY's _describe_object()/_pp()/get_backlinks().
    bootstrapPromise = (async () => {
      await pyodide.runPythonAsync(BOOTSTRAP_PY);
      await pyodide.runPythonAsync(AUTO_AWAIT_PY);
      await pyodide.runPythonAsync(ST_BOOTSTRAP_PY);
      await pyodide.runPythonAsync(CHANGES_BOOTSTRAP_PY);
    })();
  }
  return bootstrapPromise;
}

function reply(response: PyodideWorkerResponse): void {
  postMessage(response);
}

// For the code's own trailing expression value -- see onmessage below.
// No DOM available in a worker to lean on for this (no `document` to build
// a text node and read back its escaped innerHTML), and this only ever
// feeds a `<pre>...</pre>` text node's contents (see _flush_print()'s own
// html.escape() call in BOOTSTRAP_PY, which this mirrors), so this doesn't
// need to also escape quotes the way an attribute value would.
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Queue of (at most) one -- see self.onmessage below. A newer request
// replaces whatever was queued, never appends: switching tabs three times
// while the first is still running should run the first request, then
// (once it's done) skip straight to the third, not visibly run the second
// too on the way there.
let queuedRequest: RunGrampletRequest | null = null;
let running = false;

/** The running Gramplet's RunGrampletRequest.inLawPattern, read by
 * db.get_relationship_paths(). Runs never overlap (see runOne). */
let currentInLawPattern = DEFAULT_IN_LAW_PATTERN;

async function runOne(request: RunGrampletRequest): Promise<void> {
  currentInLawPattern = request.inLawPattern || DEFAULT_IN_LAW_PATTERN;
  const { code, runId } = request;
  currentRunId = runId;
  sessionExpired = false;
  // sync_db's fallback (bridge.getObjectSync()) can't ask for a token
  // mid-call, so have a fresh one ready when the code uses it.
  if (code.includes("sync_db")) {
    try {
      syncToken = await requestToken(false);
    } catch {
      syncToken = null;
    }
  }
  // A previous run's throttled-away progress belongs to that run --
  // drop it rather than send it tagged with this one's runId.
  if (pendingRunProgressTimer !== null) clearTimeout(pendingRunProgressTimer);
  pendingRunProgressTimer = null;
  pendingRunProgress = null;
  lastRunProgressAt = 0;
  // Sent right as this request is dequeued and actually starts using the
  // interpreter -- the gap between postMessage() and this arriving is how
  // the caller tells "queued behind another Gramplet" apart from
  // "running" (see RunStatus/PyodideWorkerResponse's own doc comments).
  reply({ type: "started", runId });
  try {
    const pyodide = await getPyodide();
    await ensureBootstrap(pyodide);
    // Unconditional, not gated behind the code calling filter()/
    // get_object() first: those internally do `from gramps.gen.lib.
    // json_utils import DataDict`, an import loadPackagesFromImports()
    // below can't see (it only scans the Gramplet's own code text, not
    // BOOTSTRAP_PY's), so this needs its own explicit call regardless of
    // whether the Gramplet's own code ever mentions "gramps" literally --
    // most don't (they just call filter()/get_object()). Loads via
    // Pyodide's own package registry now (public/pyodide/pyodide-lock.
    // json, registered by scripts/copy-wasm.mjs from scripts/
    // build-gramps-wheel.py's output) rather than a bespoke micropip +
    // runtime-stub-injection dance -- gi/orjson (its own `depends`) come
    // along automatically the same way any package's dependencies do.
    // Cheap after the first call regardless: loadPackage() is idempotent
    // for an already-installed package, confirmed live.
    await pyodide.loadPackage("gramps-gen-lib", { messageCallback: () => {} });
    // Scans the code's own `import` statements against Pyodide's package
    // registry (public/pyodide/pyodide-lock.json, extended by
    // scripts/copy-wasm.mjs -- see BOOTSTRAP_PY's own comment on this) and
    // pre-loads anything found, e.g. `import pygal`, before the code that
    // uses it runs -- then, for anything that's a real Pyodide catalog
    // package but wasn't pre-fetched into public/pyodide/, fetches it
    // directly from cdn.jsdelivr.net (see ensureCatalogPackagesForCode's
    // own comment for why this can't just be left to Pyodide's own
    // fallback). messageCallback suppressed the same way getGramps()'s own
    // pyodide.loadPackage("micropip", ...) call is: this is a separate
    // JS-side progress callback, not routed through Python's sys.stdout
    // (and so not something BOOTSTRAP_PY's redefined print() ever sees
    // either) -- suppressed purely so it doesn't spam the real browser
    // console for every run.
    // A zip Gramplet (MULTIFILE_GRAMPLETS_PLAN.md): its zip goes first on
    // sys.path, named by checksum so changed content is imported fresh;
    // other Gramplets' zips and modules come off. Its other .py files are
    // scanned for package imports along with the code.
    let zipPath = "";
    if (request.zip) {
      zipPath = `/gramplets/${request.grampletId.replace(/[^A-Za-z0-9_-]/g, "_")}-${request.zipChecksum || "0"}.zip`;
      pyodide.FS.mkdirTree("/gramplets");
      if (!pyodide.FS.analyzePath(zipPath).exists) pyodide.FS.writeFile(zipPath, request.zip);
    }
    pyodide.runPython(USE_GRAMPLET_ZIP_PY);
    const zipHelperCode: string = pyodide.runPython(`_use_gramplet_zip(${JSON.stringify(zipPath)})`);
    await ensureCatalogPackagesForCode(pyodide, zipHelperCode ? code + "\n" + zipHelperCode : code);
    // `%pip install ...` lines (Jupyter-magic syntax, not real Python) get
    // rewritten to `await micropip.install([...])` before _run_gramplet()
    // parses it -- micropip itself isn't part of the catalog scan above (it's
    // not an `import` the Gramplet's code contains), so it's loaded here, only
    // when a run actually needs it.
    const { code: pipInstalledCode, usesMicropip } = preprocessPipInstalls(code);
    if (usesMicropip) {
      await pyodide.loadPackage("micropip", { messageCallback: () => {} });
      await pyodide.runPythonAsync("import micropip");
    }
    await pyodide.runPythonAsync("_reset_table()");
    // Selects/creates this Gramplet's own st.session_state instance (see
    // stBootstrap.ts) and, if this run was triggered by clicking/changing a
    // previously rendered widget, tells it which key/value -- both
    // JSON-encoded, then JS-string-encoded again, so they land as valid
    // embedded Python string literals (or the bare literal `None` for
    // widgetEvent) -- consistent with every other JS/Python crossing in
    // this file being a plain string (see bridge's own doc comment above).
    const grampletIdArg = JSON.stringify(request.grampletId);
    const widgetEventArg = request.widgetEvent ? JSON.stringify(JSON.stringify(request.widgetEvent)) : "None";
    await pyodide.runPythonAsync(`_st_begin_run(${grampletIdArg}, ${widgetEventArg})`);
    // The run context get_selected()/get_home_person()/get_filter() read
    // (see this file's own _set_run_context(), just above
    // set_column_titles()/row()) -- same
    // JSON-then-JS-string encoding as grampletIdArg/widgetEventArg above,
    // so `None` lands as the bare Python literal rather than the string
    // `"None"`. Checked against `undefined` too, not just `null` --
    // JSON.stringify(undefined) returns the actual JS value `undefined`
    // (not a string), which the template literal below would otherwise
    // splice in as the bare, unquoted word `undefined` -- a Python
    // NameError, not a Python `None`.
    // Plain (no `await`, unlike the `_set_selected` this replaces): it
    // only stores handles now, and the get_object() fetch that used to
    // happen here unconditionally is deferred into get_selected()/
    // get_home_person() themselves, so a Gramplet that doesn't ask for
    // either costs no round trip at all.
    runSelectedHandle = request.selectedHandle ?? null;
    runSelectionHandles = request.selectionHandles ?? (runSelectedHandle !== null ? [runSelectedHandle] : []);
    const selectedTypeArg = request.selectedType != null ? JSON.stringify(request.selectedType) : "None";
    const selectedHandleArg = request.selectedHandle != null ? JSON.stringify(request.selectedHandle) : "None";
    const homePersonHandleArg = request.homePersonHandle != null ? JSON.stringify(request.homePersonHandle) : "None";
    const whereExprArg = request.whereExpr != null ? JSON.stringify(request.whereExpr) : "None";
    const filterTypeArg = request.filterType != null ? JSON.stringify(request.filterType) : "None";
    // A JSON list is also a Python list literal of strings.
    const selectionHandlesArg = JSON.stringify(runSelectionHandles);
    await pyodide.runPythonAsync(
      `_set_run_context(${selectedTypeArg}, ${selectedHandleArg}, ${homePersonHandleArg}, ${whereExprArg}, ${filterTypeArg}, ${selectionHandlesArg})`
    );
    if (request.grampsSettings) {
      await pyodide.runPythonAsync(`_apply_gramps_settings(${JSON.stringify(JSON.stringify(request.grampsSettings))})`);
    }
    // Allow data changes (changesBootstrap.ts): a dry run unless the request
    // says dryRun: false. jsonschema checks each changed record against its
    // Gramps schema.
    const allowChanges = request.allowChanges === true;
    if (allowChanges) await pyodide.loadPackage("jsonschema", { messageCallback: () => {} });
    const changesMessageArg = JSON.stringify(request.grampletLabel ?? "Gramplet");
    const dryRunArg = request.dryRun === false ? "False" : "True";
    await pyodide.runPythonAsync(
      `_changes_begin_run(${allowChanges ? "True" : "False"}, ${changesMessageArg}, ${dryRunArg})`
    );
    // autoAwait.ts's _run_gramplet() adds the missing `await`s on the parsed
    // AST, then runs it.
    const result = await pyodide.runPythonAsync(`await _run_gramplet(${JSON.stringify(pipInstalledCode)})`);
    // A Gramps desktop Gramplet class the code defined runs now; see
    // _run_desktop_gramplets().
    await pyodide.runPythonAsync("_run_desktop_gramplets()");
    // Closes the group still open, if any -- after the code's own result
    // but before its blocks are collected, so a validation error lands on
    // the error path below with the output so far.
    const changes = JSON.parse((await pyodide.runPythonAsync("await _changes_finish()")) as string) as ChangeGroup[];
    // _finalize_blocks() flushes any pending print buffer and/or table
    // (see pyodideWorker's BOOTSTRAP_PY) and hands back every block the
    // run produced -- one per table, per html() call, and per run of
    // consecutive print() calls, all in call order.
    // Fills in the parents' names on family links (one request for the
    // whole run) before the blocks go out -- see _label_families().
    await pyodide.runPythonAsync("await _label_families()");
    const blocksJson = (await pyodide.runPythonAsync("_finalize_blocks()")) as string;
    const blocks = JSON.parse(blocksJson) as GrampletBlock[];
    // The code's own trailing expression value, if it has one -- appended
    // last (it's always chronologically last: everything above already
    // flushed by the time runPythonAsync resolves) as one more block, the
    // same pre-wrapped/escaped shape print() output gets. runPythonAsync()
    // returns Python's `None` (a code body that never reaches a trailing
    // expression -- e.g. a `for` loop, whether or not it ever iterated) as
    // JS `undefined`, not the string "None" -- found live from `for person
    // in filter(...): row(person)` with zero matches: nothing was ever
    // appended, so this is skipped and blocks stays whatever _finalize_
    // blocks() returned (empty, here), rendered as a friendlier "no
    // output" message by GrampletResultView.tsx rather than the literal
    // text "undefined".
    if (result !== undefined) {
      blocks.push({ type: "html", markup: `<pre>${escapeHtml(String(result))}</pre>` });
    }
    flushRunProgress();
    reply({ type: "blocks", blocks, runId, ...(changes.length > 0 ? { changes } : {}) });
  } catch (err) {
    // Whatever the run produced before the crash -- often the most useful
    // part of a traceback-only failure, so it isn't dropped on the error
    // path. Best-effort: pyodide/BOOTSTRAP_PY may not have finished
    // loading yet if the crash happened that early, in which case there's
    // nothing to recover.
    let blocks: GrampletBlock[] = [];
    let changes: ChangeGroup[] = [];
    try {
      const pyodide = await getPyodide();
      const blocksJson = (await pyodide.runPythonAsync("_finalize_blocks()")) as string;
      blocks = JSON.parse(blocksJson) as GrampletBlock[];
      // Groups closed before the error (end_changes()); the open one is
      // dropped, like a failed transaction.
      changes = JSON.parse((await pyodide.runPythonAsync("_changes_groups_json()")) as string) as ChangeGroup[];
    } catch {
      // Nothing to recover -- fall through with the empty defaults.
    }
    flushRunProgress();
    reply({
      type: "error",
      text: sessionExpired ? SESSION_EXPIRED_TEXT : err instanceof Error ? err.message : String(err),
      blocks,
      runId,
      ...(changes.length > 0 ? { changes } : {}),
    });
  }
}

self.onmessage = (event: MessageEvent<PyodideWorkerRequest>) => {
  if (event.data.type === "token-result") {
    // Not a run: the answer a waiting requestToken() call needs, and
    // never touches queuedRequest.
    const pending = pendingTokens.get(event.data.requestId);
    pendingTokens.delete(event.data.requestId);
    if (event.data.ok) pending?.resolve(event.data.token);
    else pending?.reject(new Error(event.data.error));
    return;
  }
  if (event.data.type === "env-result") {
    // Not a run either: the answer a waiting requestEnv() call needs.
    const pending = pendingEnvs.get(event.data.requestId);
    pendingEnvs.delete(event.data.requestId);
    if (event.data.ok) pending?.resolve(event.data.env as GoqlEnv);
    else pending?.reject(new Error(event.data.error));
    return;
  }
  if (event.data.type === "commit-result") {
    // Not a run either: the answer a waiting commitChanges() call needs.
    const pending = pendingCommits.get(event.data.requestId);
    pendingCommits.delete(event.data.requestId);
    if (event.data.ok) pending?.resolve(JSON.stringify(event.data.ids ?? {}));
    else pending?.reject(new Error(event.data.error));
    return;
  }
  // Replaces (never appends to) whatever was queued -- see queuedRequest's
  // own doc comment above.
  queuedRequest = event.data;
  if (running) {
    // A Gramplet is already executing Python in this worker -- its own
    // globals (_gramplet_blocks and friends, all module-level in
    // BOOTSTRAP_PY, not per-run) would be corrupted by a second one
    // running concurrently, so this new request just waits in
    // queuedRequest; the loop below picks it up once the current one ends.
    // It can't be cancelled early either -- once Python's actually
    // running (e.g. mid time.sleep()), there's no clean way to interrupt
    // it from here.
    return;
  }
  running = true;
  (async () => {
    // queuedRequest may itself be replaced again *while* runOne() below is
    // still awaiting (a third tab switch before the first request even
    // starts) -- re-reading it fresh each iteration, rather than capturing
    // one value up front, is what makes that "always run the latest, skip
    // whatever was superseded in between" behavior work.
    while (queuedRequest) {
      const request = queuedRequest;
      queuedRequest = null;
      await runOne(request);
    }
    running = false;
  })();
};
