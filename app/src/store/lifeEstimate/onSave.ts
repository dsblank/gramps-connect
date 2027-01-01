// After a save that could move someone's estimated dates, works them out
// again and stores what changed as one follow-up change. Only in a tree
// where Tools > Estimate Birth and Death Dates has been run, and only for
// someone who may change it. Saves by other routes (an import, a merge,
// desktop Gramps) are picked up by the next one of these, or the tool.
//
// The whole tree is worked out each time, from the few facts it needs:
// read once, kept, and brought up to date with what's been saved since.
// Working out only the people nearby gave different answers where records
// contradict each other, and could mean reading thousands of relatives.
import { getToken, getTreeId } from "../../auth/auth";
import { API_BASE } from "../../config";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { apiFetch } from "../apiFetch";
import { fetchLivingSettings } from "../displaySettings";
import { saysIfLiving } from "./alive";
import type { TransactionItem } from "../transactionsApi";
import { UPDATE_ESTIMATES_MESSAGE } from "./messages";
import { BATCH, loadFacts, planEstimates, refreshFacts, storeEstimates, TooManyPeopleError, type TreeFacts } from "./tree";

/** Long enough to gather one editor's several saves. */
const WAIT_MS = 1500;
/** In a larger tree, reading it all and working it out takes too long to do
 * behind someone's back: the tool is run again instead. */
export const MAX_PEOPLE_ON_SAVE = 20_000;

const FIELDS: Record<string, string[]> = {
  Person: ["gramps_id", "private", "birth_ref_index", "death_ref_index", "event_ref_list", "family_list", "parent_family_list"],
  Family: ["private", "father_handle", "mother_handle", "child_ref_list", "event_ref_list"],
  Event: ["private", "type", "date"],
  Citation: ["private", "date", "attribute_list"],
};

/** Whether a change touched anything estimates are worked out from. */
export function matters(item: TransactionItem): boolean {
  const fields = FIELDS[item._class];
  if (!fields) return false;
  if (item._class === "Citation" && !saysIfLiving(item.old) && !saysIfLiving(item.new)) return false;
  if (item.type !== "update" || !item.old || !item.new) return true;
  const [a, b] = [item.old, item.new] as Record<string, unknown>[];
  return fields.some((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
}

/** Trees where there's nothing to keep up to date: no estimates, or too
 * many people. */
const left = new Set<string | null>();
let kept: { tree: string | null; facts: TreeFacts } | null = null;

/** The tool has just stored estimates, or taken them all away. */
export function estimatesStored(facts: TreeFacts): void {
  const tree = getTreeId();
  if (facts.people.size > MAX_PEOPLE_ON_SAVE) return;
  left.delete(tree);
  kept = { tree, facts };
}

async function inUse(): Promise<boolean> {
  const res = await apiFetch(`${API_BASE}/api/people/query/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ select: ["handle"], where_expr: "any(a.type == 'birth_est_max' for a in attribute_list)", limit: 1 }),
  });
  if (!res.ok) return false;
  const used = ((await res.json()) as { items: unknown[] }).items.length > 0;
  if (!used) left.add(getTreeId());
  return used;
}

let waiting: TransactionItem[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> = Promise.resolve();

export function updateAfterSave(items: TransactionItem[]): void {
  const tree = getTreeId();
  if (left.has(tree) || !items.some(matters) || !canChangeData()) return;
  waiting.push(...items.filter(matters));
  clearTimeout(timer);
  timer = setTimeout(() => {
    const batch = waiting;
    waiting = [];
    running = running.then(() => updateNow(batch, tree)).catch((err) => {
      // The save itself went through; the tool can catch up.
      kept = null;
      if (err instanceof TooManyPeopleError) left.add(tree);
      else console.warn("[estimates] not updated after a save", err);
    });
  }, WAIT_MS);
}

async function updateNow(items: TransactionItem[], tree: string | null): Promise<void> {
  if (getTreeId() !== tree || !(await inUse())) return;
  if (kept?.tree === tree) await refreshFacts(kept.facts, items.filter((i) => i.type === "delete").map((i) => i.handle));
  else kept = { tree, facts: await loadFacts({ maxPeople: MAX_PEOPLE_ON_SAVE }) };
  const { changes } = planEstimates(kept.facts, await fetchLivingSettings());
  // That many come from something bigger than this save (an import, or new
  // ages in Preferences).
  if (!changes.size || changes.size > BATCH || getTreeId() !== tree) return;
  await storeEstimates(changes, UPDATE_ESTIMATES_MESSAGE);
}
