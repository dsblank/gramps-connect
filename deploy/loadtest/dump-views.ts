// Dumps the exact POST /api/<type>/query/ bodies gramps-connect's list
// views send (see store/api.ts's fetchPage()), so locustfile.py replays the
// app's real select/order_by instead of a hand-copied guess that drifts.
// Run from the repo root: npx vite-node --root app deploy/loadtest/dump-views.ts
import { writeFileSync } from "node:fs";
import { VIEWS } from "../../app/src/store/views";
import { toSelectEntry } from "../../app/src/store/sql";
import { endpointBaseFor } from "../../app/src/store/objectDetail";
import { nameFormatParam } from "../../app/src/store/nameDisplay";

const out = VIEWS.map((view) => ({
  key: view.key,
  endpoint: view.endpoint,
  detail_base: endpointBaseFor(view),
  body: {
    select: ["handle", ...view.columns.map(toSelectEntry)],
    order_by: view.orderBy,
    // A view's fixed baseline filter (e.g. Notes excluding Store items), if any.
    ...(view.baseFilter ? { where_expr: view.baseFilter } : {}),
  },
  // What the FilterBar's plain-text search box sends for a typical surname
  // search -- a filter re-downloads the whole matching set, like a fresh view.
  search_where_expr: view.simpleSearch?.buildExpr("smith") ?? null,
}));
const path = new URL("./views.json", import.meta.url).pathname;
writeFileSync(path, JSON.stringify({ name_format_param: nameFormatParam(), views: out }, null, 2) + "\n");
console.log(`wrote ${out.length} views to ${path}`);
