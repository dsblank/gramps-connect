// Feeds View > Tree and the Person/Family "Tree" button. Unlike
// visualData.ts (Map/Timeline), this fetches over the network on each open
// rather than reading the local SQLite caches -- Person/Family don't cache
// parent_family_list/child_ref_list today, and adding them would force a
// one-time full recache for every user for a feature most won't open often.
// Loaded a generation at a time by handle (walkGenerations), not with
// gramps-web's IsLessThanNthGeneration*Of rules: the rule-filtered
// /api/people/ loads every person in the tree before filtering (104s on
// 100k people), while ?handles= looks up just the ones named.
import { API_BASE } from "../config";
import { fetchByHandle, parseErrorMessage } from "./api";
import { getToken } from "../auth/auth";
import { getViewStore } from "./registry";
import { mediaThumbnailUrl } from "./mediaCrop";
import type { VisualSubject } from "../hash";
import { apiFetch } from "./apiFetch";
import { formatDisplayName } from "./nameDisplay";

import { t } from "../i18n/i18n";
/** Shared shape for a family record as returned under a person's own
 * `families` (families they parent) or `parent_families` (families
 * they're a child in) extend -- same fields either way. */
interface TreeFamilyRaw {
  handle: string;
  father_handle?: string;
  mother_handle?: string;
  child_ref_list?: { ref: string; frel?: string; mrel?: string }[];
}

/** Only the fields gramps-web's charts/util.js actually reads off a
 * profile=self&extend=primary_parent_family,family_list person, plus
 * `parent_families` (this app's own addition -- see computeClusterSiblings'
 * own doc comment on why `primary_parent_family` alone isn't enough for
 * symmetric sibling discovery). birth/death dates arrive already formatted
 * text, not raw GrampsDate structs. `media_list` is a base Person field
 * (present with no extend needed) -- same shape objectDetail.ts's own
 * RawRef/RefMeta types describe, `rect` a `[left, top, right, bottom]`
 * percentage crop when the reference has one. */
export interface TreePersonRaw {
  handle: string;
  gramps_id: string;
  gender: number;
  profile?: {
    name_given?: string;
    name_surname?: string;
    birth?: { date?: string };
    death?: { date?: string };
  };
  media_list?: { ref: string; rect?: number[] }[];
  /** Tag handles and attributes, as sent with the full person record --
   * read by charts/personColors.ts's "Color by tag/attribute". */
  tag_list?: string[];
  attribute_list?: { type?: string | { string?: string }; value?: string }[];
  extended?: {
    primary_parent_family?: { father_handle?: string; mother_handle?: string };
    families?: TreeFamilyRaw[];
    /** Every family this person is a *child* in -- their own birth family
     * plus any step/foster/adopted family they were also added to (e.g. a
     * widow's remarriage), unlike `primary_parent_family` which names only
     * one of those. Asked for as `extend=parent_family_list`, but the
     * server sends it back under this name. */
    parent_families?: TreeFamilyRaw[];
  };
}

/** The nested shape d3-hierarchy wants, built from the flat TreePersonRaw[]
 * by walking handles (getTree/getDescendantTree's job below). An ancestor
 * slot for an unknown parent is `{}` -- no id/person/children at all, same
 * as gramps-web's own placeholder -- so the chart still draws the empty
 * generation shape instead of collapsing it. */
export interface TreeNode {
  id?: string;
  depth?: number;
  nameGiven?: string | null;
  nameSurname?: string | null;
  person?: TreePersonRaw | null;
  children?: TreeNode[];
  /** Set only on a childless node whose person's own already-fetched
   * `extended` data points at a parent/child handle beyond this branch's
   * current depth -- i.e. "this box is a real edge of the loaded tree, not
   * a true leaf" -- drives the auto-expand-on-reveal marker in
   * charts/treeChart.ts. Never set on a node that has `children`. */
  hasMore?: boolean;
  /** Set only on a descendant-tree child node (descendantNode/
   * buildDescendantTree) -- the handle of the specific family (marriage)
   * this child came from, and that family's *other* parent (besides the one
   * being walked), if known. Two children of the same person from two
   * different marriages always get different `familyHandle`s even though
   * neither array position nor person data alone would otherwise tell them
   * apart. FamilyGraphView's own groupChildrenByFamily (below) is the only
   * reader -- it draws one children-box per family instead of merging every
   * marriage's kids into one, and wires each box's connector lines to only
   * that family's own two parents. Undefined on every other kind of
   * TreeNode (ancestor nodes, the root itself). */
  familyHandle?: string;
  familySpouseHandle?: string;
  /** Set only on a descendant-tree child node -- this child's own ChildRef
   * relationship to its father/mother in `familyHandle` (Birth/Adopted/
   * Stepchild/Foster/Sponsored/Unknown), read straight off the family's own
   * child_ref_list. Same vocabulary ClusterSibling.frel/mrel already use for
   * the "up" (sibling) direction -- this is that same data for "down"
   * (children). */
  frel?: string;
  mrel?: string;
  /** Set only on a descendant-tree child node whose person is also listed
   * as a child in another of the same parent's families (e.g. a birth child
   * of the first marriage, listed again as a stepchild in the second) --
   * this is the second listing. The person is shown once, under the family
   * descendantNode prefers (see pickPreferredListings); this node carries
   * no children of its own and is drawn as a short "also stepchild" note,
   * not a second card. */
  listedElsewhere?: boolean;
  /** The relationship (Birth/Adopted/Stepchild/Foster/...) along the
   * connector between this node and the one before it in the tree: on a
   * descendant node, this child's own frel/mrel to the parent above it; on
   * an ancestor node, the child below's frel/mrel to this parent. The Tree
   * chart draws a non-birth link dashed. Unset means Birth. */
  linkRel?: string;
}

/** For each child listed in more than one of the same parent's families,
 * the index (into `refs`) of the one listing the child is shown under: the
 * family where they are a birth child of both parents (a remarried
 * father's own child is still "Birth" to him in the second family, so his
 * relationship alone can't decide it), then the family matching the
 * child's own main parents, then the first listing. Every other listing of
 * that child gets `listedElsewhere`. Returns the indexes to keep. */
function pickPreferredListings(
  data: TreePersonRaw[],
  refs: { handle: string; frel?: string; mrel?: string; fatherHandle?: string; motherHandle?: string }[],
): Set<number> {
  const best = new Map<string, { idx: number; score: number }>();
  refs.forEach((ref, idx) => {
    const child = findPerson(data, ref.handle);
    const primary = child?.extended?.primary_parent_family;
    const isPrimary = !!primary
      && (primary.father_handle ?? undefined) === (ref.fatherHandle ?? undefined)
      && (primary.mother_handle ?? undefined) === (ref.motherHandle ?? undefined);
    const birthParents = (ref.fatherHandle && ref.frel === "Birth" ? 1 : 0) + (ref.motherHandle && ref.mrel === "Birth" ? 1 : 0);
    const parents = (ref.fatherHandle ? 1 : 0) + (ref.motherHandle ? 1 : 0);
    const score = (birthParents === parents ? 4 : 0) + birthParents * 2 + (isPrimary ? 1 : 0);
    const current = best.get(ref.handle);
    if (!current || score > current.score) best.set(ref.handle, { idx, score });
  });
  return new Set(Array.from(best.values(), (b) => b.idx));
}

function findPerson(data: TreePersonRaw[], handle: string | undefined): TreePersonRaw | undefined {
  if (!handle) return undefined;
  return data.find((p) => p.handle === handle);
}

function ancestorNode(
  data: TreePersonRaw[],
  handle: string | undefined,
  i: number,
  baseDepth: number,
  expanded: ReadonlySet<string>,
  collapsed: ReadonlySet<string>,
  includeEmpty: boolean,
  label: string,
): TreeNode {
  if (!handle) return {};
  const person = findPerson(data, handle);
  const node: TreeNode = {
    id: label,
    depth: i,
    nameGiven: person?.profile?.name_given ?? null,
    nameSurname: person?.profile?.name_surname ?? null,
    person: person ?? null,
  };
  const fatherHandle = person?.extended?.primary_parent_family?.father_handle;
  const motherHandle = person?.extended?.primary_parent_family?.mother_handle;
  // primary_parent_family carries no child_ref_list here; the same family
  // in parent_family_list does, and says how this person is tied to it.
  const ownRef = (person?.extended?.parent_families ?? [])
    .find((fam) => (fam.father_handle ?? undefined) === (fatherHandle ?? undefined)
      && (fam.mother_handle ?? undefined) === (motherHandle ?? undefined))
    ?.child_ref_list?.find((ref) => ref.ref === person?.handle);
  // Past the base depth, a branch only keeps recursing once its own label
  // has been explicitly expanded (treeData's per-node lazy-expand) -- until
  // then this box is a real edge of the loaded tree, not a true leaf, iff
  // the person's own already-fetched `extended` data names a parent we
  // haven't loaded/shown yet. A label in `collapsed` (the "Collapse
  // ancestors" button) forces the same boundary even *within* base depth --
  // unless `expanded` (a later click on its own "+") says otherwise, so
  // re-expanding always wins over a stale collapse.
  const isExpanded = expanded.has(label);
  if ((i >= baseDepth && !isExpanded) || (collapsed.has(label) && !isExpanded)) {
    node.hasMore = !!(fatherHandle || motherHandle);
    return node;
  }
  node.children = [];
  if (fatherHandle || includeEmpty) {
    const fatherNode = ancestorNode(data, fatherHandle, i + 1, baseDepth, expanded, collapsed, includeEmpty, `${label}f`);
    if (fatherHandle && !isBloodChildRel(ownRef?.frel)) fatherNode.linkRel = ownRef?.frel;
    node.children.push(fatherNode);
  }
  if (motherHandle || includeEmpty) {
    const motherNode = ancestorNode(data, motherHandle, i + 1, baseDepth, expanded, collapsed, includeEmpty, `${label}m`);
    if (motherHandle && !isBloodChildRel(ownRef?.mrel)) motherNode.linkRel = ownRef?.mrel;
    node.children.push(motherNode);
  }
  return node;
}

/** `baseDepth` ancestor generations beyond the root are always expanded (0 =
 * root only); any branch in `expanded` (node labels like "pf"/"pfm", see
 * ancestorNode) recurses one further generation past that, regardless of
 * depth -- the per-node lazy-expand's own state, fed back in here so a
 * click/auto-reveal on one branch doesn't affect any other. With `expanded`
 * empty this is byte-for-byte the fixed-depth recursion this function used
 * to do (the old `generations` param is `baseDepth` unchanged).
 * `includeEmpty` defaults to `false` here to match gramps-web's *actual*
 * box-tree call site (GrampsjsTreeChart.js's
 * `getTree(this.data, handle, this.nAnc, false)`), not util.js's own
 * default of `true`, which only the Fan Chart actually uses (its wedge
 * geometry needs a uniform slot per generation regardless of whether that
 * ancestor is known). `true` here means every unknown ancestor still
 * reserves a full box-height layout slot all the way to the requested
 * depth -- which is what was stretching real siblings far apart whenever
 * their own ancestor lines ran out early, the common case for real data
 * more than a couple of generations back. */
export function buildAncestorTree(
  data: TreePersonRaw[],
  handle: string,
  baseDepth: number,
  expanded: ReadonlySet<string> = new Set(),
  collapsed: ReadonlySet<string> = new Set(),
  includeEmpty = false,
): TreeNode {
  return ancestorNode(data, handle, 0, baseDepth, expanded, collapsed, includeEmpty, "p");
}

function descendantNode(
  data: TreePersonRaw[],
  handle: string | undefined,
  i: number,
  baseDepth: number,
  expanded: ReadonlySet<string>,
  collapsed: ReadonlySet<string>,
  duplicates: "note" | "drop",
  label: string,
): TreeNode {
  if (!handle) return {};
  const person = findPerson(data, handle);
  const node: TreeNode = {
    id: label,
    depth: i,
    nameGiven: person?.profile?.name_given ?? null,
    nameSurname: person?.profile?.name_surname ?? null,
    person: person ?? null,
  };
  const childRefs = (person?.extended?.families ?? []).flatMap((fam) => {
    const isFather = fam.father_handle === person?.handle;
    const isMother = fam.mother_handle === person?.handle;
    if (!isFather && !isMother) return [];
    // Which relationship field names *this* parent's link to the child.
    // Every child is kept, adopted/step/foster ones too (gramps-web's own
    // tree follows only "Birth" links, which leaves an adoptive parent with
    // no children at all -- issue #179); linkRel marks the non-birth ones.
    const relationKey: "frel" | "mrel" = isFather ? "frel" : "mrel";
    const refs = fam.child_ref_list ?? [];
    // The *other* parent of this specific family -- e.g. one of the
    // person's own three wives -- so each child keeps track of which
    // marriage produced them and who its other parent was, not just their
    // own handle. See TreeNode.familyHandle's own doc comment.
    const otherParentHandle = isFather ? fam.mother_handle : fam.father_handle;
    return refs.map((ref) => ({
      handle: ref.ref, familyHandle: fam.handle, otherParentHandle, frel: ref.frel, mrel: ref.mrel,
      linkRel: isBloodChildRel(ref[relationKey]) ? undefined : ref[relationKey],
      fatherHandle: fam.father_handle, motherHandle: fam.mother_handle,
    }));
  });
  // The same child can be listed in two of this person's families (a birth
  // child of the first marriage, also a stepchild of the second; or, issue
  // #179, a mother's child listed with the birth father and again with the
  // adoptive one). Show them once; with `duplicates` "note" the other
  // listing becomes a note (TreeNode.listedElsewhere), with "drop" it's
  // left out.
  const preferred = pickPreferredListings(data, childRefs);
  // See ancestorNode's matching comment -- `collapsed` forces the same
  // boundary within base depth, unless a later re-expand of this exact
  // label overrides it.
  const isExpanded = expanded.has(label);
  if ((i >= baseDepth && !isExpanded) || (collapsed.has(label) && !isExpanded)) {
    node.hasMore = childRefs.length > 0;
    return node;
  }
  node.children = childRefs.flatMap((childRef, idx): TreeNode[] => {
    if (!preferred.has(idx)) {
      if (duplicates === "drop") return [];
      const target = findPerson(data, childRef.handle);
      return [{
        id: `${label}c${idx}`, depth: i + 1, person: target ?? null,
        nameGiven: target?.profile?.name_given ?? null, nameSurname: target?.profile?.name_surname ?? null,
        familyHandle: childRef.familyHandle, familySpouseHandle: childRef.otherParentHandle,
        frel: childRef.frel, mrel: childRef.mrel, listedElsewhere: true,
      }];
    }
    const childNode = descendantNode(data, childRef.handle, i + 1, baseDepth, expanded, collapsed, duplicates, `${label}c${idx}`);
    childNode.familyHandle = childRef.familyHandle;
    childNode.familySpouseHandle = childRef.otherParentHandle;
    childNode.frel = childRef.frel;
    childNode.mrel = childRef.mrel;
    if (childRef.linkRel) childNode.linkRel = childRef.linkRel;
    return [childNode];
  });
  return node;
}

/** `baseDepth` descendant generations beyond the root are always expanded (0
 * = root only); see buildAncestorTree's own doc comment -- same
 * base-depth-plus-per-branch-`expanded` shape, mirrored here. Ported from
 * gramps-web's getDescendantTree, but keeping adopted/step/foster children
 * (TreeNode.linkRel) as well as birth ones. `duplicates` says what becomes
 * of a child's second listing under the same parent: "note" (the Family
 * graph's "Also listed here") or "drop" (the Tree chart). */
export function buildDescendantTree(
  data: TreePersonRaw[],
  handle: string,
  baseDepth: number,
  expanded: ReadonlySet<string> = new Set(),
  collapsed: ReadonlySet<string> = new Set(),
  duplicates: "note" | "drop" = "drop",
): TreeNode {
  return descendantNode(data, handle, 0, baseDepth, expanded, collapsed, duplicates, "p");
}

/** The person shape TreePersonRaw describes. `parent_family_list` rides
 * along on every fetch (not just the Family graph's), because
 * ensureClusterLoaded only (re)fetches a person whose row isn't in `data`
 * *at all*, and mergeTreeData replaces a row wholesale -- a row landing
 * without it would never get a second chance to pick it up. */
const PERSON_PARAMS = "profile=self&extend=primary_parent_family,parent_family_list,family_list";

/** Handles per GET: about 2.5KB of URL, well under servers' request-line
 * limits. */
const HANDLES_PER_REQUEST = 100;

/** GET /api/people/?handles=... -- each person looked up directly, no
 * filtering pass over the whole tree. A handle that's gone (deleted since)
 * is just left out, as the endpoint does. */
export async function fetchPeopleByHandles(token: string, handles: string[]): Promise<TreePersonRaw[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < handles.length; i += HANDLES_PER_REQUEST) chunks.push(handles.slice(i, i + HANDLES_PER_REQUEST));
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      const url = `${API_BASE}/api/people/?handles=${chunk.map(encodeURIComponent).join(",")}&${PERSON_PARAMS}`;
      const res = await apiFetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(await parseErrorMessage(res));
      const body = await res.json();
      if (Array.isArray(body)) return body as TreePersonRaw[];
      throw new Error(body?.error?.message ?? t("Failed to load tree data"));
    }),
  );
  return pages.flat();
}

/** GET /api/people/?gramps_id=... -- a direct lookup too. Null when there's
 * no such person (any more). */
async function fetchPersonByGrampsId(token: string, grampsId: string): Promise<TreePersonRaw | null> {
  const url = `${API_BASE}/api/people/?gramps_id=${encodeURIComponent(grampsId)}&${PERSON_PARAMS}`;
  const res = await apiFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const body = await res.json();
  return Array.isArray(body) ? ((body[0] as TreePersonRaw | undefined) ?? null) : null;
}

/** IsLessThanNthGenerationAncestorOf's step: the parents in the person's
 * first parent family (`primary_parent_family`). */
function parentsOf(person: TreePersonRaw): string[] {
  const fam = person.extended?.primary_parent_family;
  return [fam?.father_handle, fam?.mother_handle].filter((h): h is string => !!h);
}

/** IsLessThanNthGenerationDescendantOf's step: every child of every family
 * the person parents, whatever the child's relationship. */
function childrenOf(person: TreePersonRaw): string[] {
  return (person.extended?.families ?? []).flatMap((fam) => (fam.child_ref_list ?? []).map((ref) => ref.ref));
}

/** Walks `generations` steps out from `start` along `step`, fetching each
 * new generation in one request (per HANDLES_PER_REQUEST) into `loaded`,
 * which every walk of one load shares so nobody is fetched twice. Like the
 * Gramps rules, a person reached twice (pedigree collapse) is walked once. */
async function walkGenerations(
  token: string,
  start: TreePersonRaw[],
  generations: number,
  step: (person: TreePersonRaw) => string[],
  loaded: Map<string, TreePersonRaw>,
): Promise<void> {
  const seen = new Set(start.map((p) => p.handle));
  let frontier = start;
  for (let gen = 0; gen < generations && frontier.length > 0; gen++) {
    const next = [...new Set(frontier.flatMap(step))].filter((h) => !seen.has(h));
    next.forEach((h) => seen.add(h));
    const missing = next.filter((h) => !loaded.has(h));
    if (missing.length > 0) {
      for (const person of await fetchPeopleByHandles(token, missing)) loaded.set(person.handle, person);
    }
    frontier = next.map((h) => loaded.get(h)).filter((p): p is TreePersonRaw => !!p);
  }
}

/** `start` plus `nAnc` generations of ancestors and `nDesc` of
 * descendants, each direction walked at the same time. */
async function loadAround(token: string, start: TreePersonRaw[], nAnc: number, nDesc: number): Promise<TreePersonRaw[]> {
  const loaded = new Map(start.map((p) => [p.handle, p]));
  await Promise.all([
    walkGenerations(token, start, nAnc, parentsOf, loaded),
    walkGenerations(token, start, nDesc, childrenOf, loaded),
  ]);
  return Array.from(loaded.values());
}

/** The person with `grampsId`, `nAnc` ancestor generations and `nDesc + 1`
 * descendant generations -- what gramps-web's tree charts load with
 * IsLessThanNthGenerationAncestorOf(id, nAnc + 1) or
 * IsLessThanNthGenerationDescendantOf(id, nDesc + 1). The two rules count
 * N differently (ancestor N=1 is the person alone, descendant N=1 is their
 * children), so descendants go one generation past what's drawn; kept, as
 * the charts were built on it. Empty when there's no such person. */
export async function fetchTreeData(token: string, grampsId: string, nAnc: number, nDesc: number): Promise<TreePersonRaw[]> {
  const root = await fetchPersonByGrampsId(token, grampsId);
  if (!root) return [];
  return loadAround(token, [root], nAnc, nDesc + 1);
}

export interface ClusterSibling {
  person: TreePersonRaw;
  /** Relative to the cluster's own anchor, and always a *blood* tie where
   * claimed: "full" shares both parents by birth, "half-father"/
   * "half-mother" shares only that one by birth, and "step" shares neither
   * by birth even though one of this person's own parents matches one of
   * the anchor's (e.g. the anchor's father's third wife's own children --
   * their tie to the anchor is only ever through that marriage, never
   * blood). Someone with neither parent known in common never appears here
   * at all -- see computeClusterSiblings. */
  relation: "full" | "half-father" | "half-mother" | "step";
  frel?: string;
  mrel?: string;
  isAnchor: boolean;
}

/** Whether a child_ref's own frel/mrel marks a *blood* tie to that specific
 * parent -- Gramps' ChildRefType default is "Birth" (often left unset by
 * the API rather than spelled out), every other value (Stepchild, Adopted,
 * Foster, Sponsored, Unknown, ...) means this parent isn't a biological one
 * for this specific child, even within a family where the *other* parent
 * -- or other children -- are. */
function isBloodChildRel(rel: string | undefined): boolean {
  return !rel || rel === "Birth";
}

export interface FamilyClusterNode {
  id: string;
  siblings: ClusterSibling[];
  /** Keyed by parentPairKey -- i.e. per full-sibling group (see
   * groupSiblingsByParents, FamilyGraphView.tsx), not per whole cluster.
   * Two different groups (e.g. the anchor's own full-sibling group and a
   * half-sibling branch) can have entirely different parents, so each
   * group's own expansion needs its own entry to draw a connector to the
   * right boxes -- a flat cluster-wide list can't tell those apart. Each
   * entry has 0-2 clusters (father's, mother's, or both, whichever are
   * known) for that specific group. Absent (not just empty) for a group
   * that hasn't been expanded "up" yet. */
  parentClustersByGroup: Record<string, FamilyClusterNode[]>;
}

/** Every parent `person` is a child *of*, across every one of their own
 * `parent_families` entries -- not just `primary_parent_family`'s one
 * pair. A person who's a birth child in one family and a step/adopted child
 * in another (e.g. a widow's remarriage) has more than two of these; using
 * only `primary_parent_family` here is exactly what made sibling discovery
 * direction-dependent before this function existed -- centering on a
 * birth-family child found the step-family (it's one of the *father's* own
 * `families`, discovered by walking outward from him), but centering on a
 * step-family child never did, because that child's own *primary* family is
 * their birth family, not the step one, so the step-parent was never even
 * looked up. */
function personParentHandles(person: TreePersonRaw): string[] {
  const handles = new Set<string>();
  for (const fam of person.extended?.parent_families ?? []) {
    if (fam.father_handle) handles.add(fam.father_handle);
    if (fam.mother_handle) handles.add(fam.mother_handle);
  }
  return Array.from(handles);
}

/** Rank used to keep the *strongest* relation found for a given sibling
 * candidate, when the same person is reachable via more than one shared
 * family (e.g. found once via their own true birth family as "full", and
 * again via a step-family both anchor and candidate happen to also share --
 * the first discovery order must never decide which sticks). */
const RELATION_RANK: Record<ClusterSibling["relation"], number> = {
  step: 0,
  "half-father": 1,
  "half-mother": 1,
  full: 2,
};

/** Every child of any of `person`'s own parents (personParentHandles,
 * above), across *every* marriage each of those parents is part of -- not
 * just `person`'s own parent family/families -- so half/step-siblings from
 * a parent's other relationship are included regardless of which of
 * `person`'s own (possibly several) parent families is their "primary" one.
 * Unlike descendantNode's own walk, every frel/mrel is kept (no Birth-only
 * filter): step/adopted siblings are exactly what the Family graph exists
 * to surface.
 *
 * A shared parent alone doesn't make two people "half" siblings -- both
 * `person` and the candidate need a *blood* tie to that same parent, each
 * checked independently (a step-parent's own birth children are still only
 * "step" to `person`, never "half", even though the step-parent is
 * genuinely a blood parent of *them*). `person`'s own blood ties are read
 * once, up front, from their own child_ref entry in each of their parent
 * families.
 *
 * Requires every handle personParentHandles(person) names to already be in
 * `data` with its own `extended.families` populated, and each resulting
 * sibling's own row to already be in `data` too -- see
 * missingParentHandles/missingSiblingHandles and ensureClusterLoaded below,
 * which guarantee this before calling here. */
export function computeClusterSiblings(data: TreePersonRaw[], person: TreePersonRaw): ClusterSibling[] {
  const parentHandles = new Set(personParentHandles(person));
  const bloodParentHandles = new Set<string>();
  for (const fam of person.extended?.parent_families ?? []) {
    const ownRef = fam.child_ref_list?.find((ref) => ref.ref === person.handle);
    if (!ownRef) continue;
    if (fam.father_handle && isBloodChildRel(ownRef.frel)) bloodParentHandles.add(fam.father_handle);
    if (fam.mother_handle && isBloodChildRel(ownRef.mrel)) bloodParentHandles.add(fam.mother_handle);
  }
  const parents = Array.from(parentHandles).map((h) => findPerson(data, h)).filter((p): p is TreePersonRaw => !!p);
  const families = parents.flatMap((p) => p.extended?.families ?? []);
  const seenFamilyHandles = new Set<string>();
  const byHandle = new Map<string, ClusterSibling>();
  for (const fam of families) {
    if (seenFamilyHandles.has(fam.handle)) continue;
    seenFamilyHandles.add(fam.handle);
    // Whether this family's own father/mother slot is filled by one of the
    // anchor's own parents at all -- a family neither parent is in has
    // nothing relevant in it. Deliberately *not* an aggregate "isFull" for
    // the whole family: a blended family's own child_ref_list can mix
    // frel/mrel values per child (the father's own kids as Birth alongside
    // his wife's kids from a prior marriage as Step to him), so which
    // parent this specific child is a *blood* tie to has to be decided
    // per-child, below, not once for the family as a whole.
    const matchesFather = !!fam.father_handle && parentHandles.has(fam.father_handle);
    const matchesMother = !!fam.mother_handle && parentHandles.has(fam.mother_handle);
    if (!matchesFather && !matchesMother) continue;
    for (const ref of fam.child_ref_list ?? []) {
      const siblingPerson = findPerson(data, ref.ref);
      if (!siblingPerson) continue; // not fetched yet -- missingSiblingHandles catches this
      const isAnchor = ref.ref === person.handle;
      // Both sides of the tie have to be blood for it to count as a shared
      // blood parent -- `person`'s own tie to that parent (bloodParentHandles,
      // computed once above) *and* this specific candidate's tie to them in
      // *this* family (ref.frel/ref.mrel).
      const fatherSideFull = matchesFather && bloodParentHandles.has(fam.father_handle!) && isBloodChildRel(ref.frel);
      const motherSideFull = matchesMother && bloodParentHandles.has(fam.mother_handle!) && isBloodChildRel(ref.mrel);
      const relation: ClusterSibling["relation"] = isAnchor
        ? "full"
        : fatherSideFull && motherSideFull
          ? "full"
          : fatherSideFull
            ? "half-father"
            : motherSideFull
              ? "half-mother"
              : "step";
      const existing = byHandle.get(ref.ref);
      if (existing && RELATION_RANK[relation] <= RELATION_RANK[existing.relation]) continue;
      byHandle.set(ref.ref, { person: siblingPerson, relation, frel: ref.frel, mrel: ref.mrel, isAnchor });
    }
  }
  // `person` always belongs to their own cluster, even with no parents
  // recorded at all (no families to walk above).
  if (!byHandle.has(person.handle)) {
    byHandle.set(person.handle, { person, relation: "full", isAnchor: true });
  }
  return Array.from(byHandle.values());
}

/** `person`'s own parent handles (personParentHandles, above) not yet
 * present in `data` -- the first fetch ensureClusterLoaded needs before
 * computeClusterSiblings can see any of those parents' `extended.families`. */
export function missingParentHandles(data: TreePersonRaw[], person: TreePersonRaw): string[] {
  return personParentHandles(person).filter((h) => !findPerson(data, h));
}

/** Once `person`'s parents are loaded, every sibling handle
 * computeClusterSiblings would want to include but whose own row isn't in
 * `data` yet. */
export function missingSiblingHandles(data: TreePersonRaw[], person: TreePersonRaw): string[] {
  const parentHandles = new Set(personParentHandles(person));
  const parents = Array.from(parentHandles).map((h) => findPerson(data, h)).filter((p): p is TreePersonRaw => !!p);
  const families = parents.flatMap((p) => p.extended?.families ?? []);
  const seenFamilyHandles = new Set<string>();
  const seenRefs = new Set<string>();
  const missing: string[] = [];
  for (const fam of families) {
    if (seenFamilyHandles.has(fam.handle)) continue;
    seenFamilyHandles.add(fam.handle);
    const isRelevant = (!!fam.father_handle && parentHandles.has(fam.father_handle)) || (!!fam.mother_handle && parentHandles.has(fam.mother_handle));
    if (!isRelevant) continue;
    for (const ref of fam.child_ref_list ?? []) {
      if (seenRefs.has(ref.ref)) continue;
      seenRefs.add(ref.ref);
      if (!findPerson(data, ref.ref)) missing.push(ref.ref);
    }
  }
  return missing;
}

/** `${fatherHandle}:${motherHandle}` (each `"-"` if unknown) -- two
 * siblings with the identical pair will always expand "up" into the exact
 * same further-ancestor branch, so this is the natural key for *grouping*
 * a cluster's siblings for display (all full siblings of each other,
 * whether or not they're full siblings of the cluster's own anchor) and for
 * de-duplicating the "expand parents" action across them: clicking it for
 * any one member should mark the whole pair-group expanded, not just that
 * one person. Exported so FamilyGraphView's own grouping uses the exact
 * same key format as familyClusterNode's own recursion check below. */
export function parentPairKey(person: TreePersonRaw): string {
  const fatherHandle = person.extended?.primary_parent_family?.father_handle ?? "-";
  const motherHandle = person.extended?.primary_parent_family?.mother_handle ?? "-";
  return `${fatherHandle}:${motherHandle}`;
}

/** Every spouse `person` has across all their own families -- the *other*
 * parent in each family `person` is themselves a parent of, deduped. Zero,
 * one, or several (remarriage). Used by the Family graph's own "Expand
 * spouses" (FamilyGraphView.tsx/TreeView.tsx) to show them alongside
 * `person`'s own card, wherever it appears. */
export function computeSpouseHandles(person: TreePersonRaw): string[] {
  const handles = new Set<string>();
  for (const fam of person.extended?.families ?? []) {
    if (fam.father_handle === person.handle && fam.mother_handle) handles.add(fam.mother_handle);
    else if (fam.mother_handle === person.handle && fam.father_handle) handles.add(fam.father_handle);
  }
  return Array.from(handles);
}

export interface SiblingGroup {
  key: string;
  siblings: ClusterSibling[];
}

/** Groups a cluster's siblings by their own shared parent pair
 * (parentPairKey) -- i.e. full siblings of *each other*, whether or not
 * they're full siblings of the cluster's own anchor -- in first-appearance
 * order. The single source of truth for this grouping: familyClusterNode
 * (below) uses it to decide what "expand parents" recurses into per group,
 * and FamilyGraphView.tsx's own rendering uses the exact same grouping to
 * draw one bordered box + one "+" + one connector per group, so the two
 * never disagree about where a group boundary falls. */
export function groupSiblingsByParents(siblings: ClusterSibling[]): SiblingGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, ClusterSibling[]>();
  for (const sib of siblings) {
    const key = parentPairKey(sib.person);
    let group = byKey.get(key);
    if (!group) {
      group = [];
      byKey.set(key, group);
      order.push(key);
    }
    group.push(sib);
  }
  return order.map((key) => ({ key, siblings: byKey.get(key)! }));
}

export interface ChildFamilyGroup {
  key: string;
  /** The family's other parent (besides whichever person these are
   * `children` of), if known -- FamilyGraphView.tsx's own connector wiring
   * uses this to draw a box's incoming lines from only that specific
   * family's two parents, not indiscriminately from every expanded spouse. */
  otherParentHandle?: string;
  children: TreeNode[];
}

/** Descendant-side mirror of groupSiblingsByParents: groups a person's
 * `children` (descendantNode's already-flattened array, across every
 * marriage) back apart by `familyHandle`, in first-appearance order -- one
 * group per marriage, so three wives' worth of children never collapse into
 * a single visual box. A child with no `familyHandle` (shouldn't happen for
 * a real descendant-tree node, but keeps this total) gets its own singleton
 * group by index rather than silently merging with an unrelated family. */
export function groupChildrenByFamily(children: TreeNode[]): ChildFamilyGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, ChildFamilyGroup>();
  children.forEach((child, idx) => {
    const key = child.familyHandle ?? `?${idx}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, otherParentHandle: child.familySpouseHandle, children: [] };
      byKey.set(key, group);
      order.push(key);
    }
    group.children.push(child);
  });
  return order.map((key) => byKey.get(key)!);
}

/** GET /api/people/<handle>?profile=self&extend=primary_parent_family,
 * parent_family_list,family_list -- same query shape/TreePersonRaw as
 * fetchTreeData, for one person (the pattern objectDetail.ts's
 * fetchObjectExtended already uses elsewhere). Bare object, no envelope --
 * same as objectDetail.ts's own by-handle GET. */
export async function fetchPersonByHandle(token: string, handle: string): Promise<TreePersonRaw> {
  const url = `${API_BASE}/api/people/${encodeURIComponent(handle)}?${PERSON_PARAMS}`;
  const res = await apiFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()) as TreePersonRaw;
}

/** Ensures `data` has everything computeClusterSiblings(data, anchor) needs
 * to return `anchor`'s complete sibling list: `anchor`'s own row, `anchor`'s
 * parents' rows, and every one of `anchor`'s siblings' own rows. Three
 * sequential fetch-and-merge rounds (each depends on the previous already
 * being merged in) rather than one -- the person's row is needed to read
 * their parent handles, and the parents' rows are needed to read the
 * families whose child_ref_lists name the siblings. */
export async function ensureClusterLoaded(
  token: string,
  data: TreePersonRaw[],
  anchorHandle: string,
): Promise<TreePersonRaw[]> {
  let result = data;
  let anchor = findPerson(result, anchorHandle);
  if (!anchor) {
    anchor = await fetchPersonByHandle(token, anchorHandle);
    result = mergeTreeData(result, [anchor]);
  }
  const parentHandles = missingParentHandles(result, anchor);
  if (parentHandles.length > 0) {
    const rows = await Promise.all(parentHandles.map((h) => fetchPersonByHandle(token, h)));
    result = mergeTreeData(result, rows);
  }
  const siblingHandles = missingSiblingHandles(result, anchor);
  if (siblingHandles.length > 0) {
    const rows = await Promise.all(siblingHandles.map((h) => fetchPersonByHandle(token, h)));
    result = mergeTreeData(result, rows);
  }
  return result;
}

function familyClusterNode(
  data: TreePersonRaw[],
  anchor: TreePersonRaw,
  expandedUp: ReadonlySet<string>,
  label: string,
): FamilyClusterNode {
  const siblings = computeClusterSiblings(data, anchor);
  const parentClustersByGroup: Record<string, FamilyClusterNode[]> = {};
  for (const group of groupSiblingsByParents(siblings)) {
    if (!expandedUp.has(`${label}:${group.key}`)) continue;
    // Every member shares this exact parent pair by construction (that's
    // the grouping key), so reading it off the first member applies to the
    // whole group -- no per-sibling dedup needed the way a flat per-person
    // loop would have.
    const representative = group.siblings[0].person;
    const fatherHandle = representative.extended?.primary_parent_family?.father_handle;
    const motherHandle = representative.extended?.primary_parent_family?.mother_handle;
    const clusters: FamilyClusterNode[] = [];
    for (const parentHandle of [fatherHandle, motherHandle]) {
      if (!parentHandle) continue;
      const parentPerson = findPerson(data, parentHandle);
      if (!parentPerson) continue; // ensureClusterLoaded didn't run yet for this parent -- skip until it has
      clusters.push(familyClusterNode(data, parentPerson, expandedUp, `${label}:${parentHandle}`));
    }
    if (clusters.length > 0) parentClustersByGroup[group.key] = clusters;
  }
  return { id: label, siblings, parentClustersByGroup };
}

/** The Family graph's own root: `rootHandle`'s cluster (their own siblings),
 * plus one further cluster per sibling whose key (`${label}:${handle}`,
 * `label` starting as `rootLabel`, `"fc"` by default) is in `expandedUp` --
 * the up-direction counterpart to buildAncestorTree/buildDescendantTree's
 * own expanded-label-set recursion. `rootLabel` lets a caller building more
 * than one independent cluster in the same graph (e.g. TreeView.tsx's own
 * "Show spouses" -- a spouse gets their own cluster, not the main one)
 * give each its own namespaced label prefix, so their expand states and
 * per-node ids never collide. */
export function buildFamilyClusterTree(
  data: TreePersonRaw[],
  rootHandle: string,
  expandedUp: ReadonlySet<string>,
  rootLabel = "fc",
): FamilyClusterNode | null {
  const root = findPerson(data, rootHandle);
  if (!root) return null;
  return familyClusterNode(data, root, expandedUp, rootLabel);
}

/** One person's immediate next generation in one direction -- the per-node
 * lazy-expand fetch, walking out from `person`'s own already-loaded row.
 * The new people arrive carrying their own `extended`, so the newly-drawn
 * boundary is itself immediately correct about whether it needs its own
 * hasMore marker -- no second round-trip. */
export async function fetchPersonExpansion(
  token: string,
  person: TreePersonRaw,
  direction: "ancestor" | "descendant",
): Promise<TreePersonRaw[]> {
  return direction === "ancestor" ? loadAround(token, [person], 1, 0) : loadAround(token, [person], 0, 1);
}

/** The fan chart's "Increase depth": every boundary wedge's parents (or
 * children) at
 * once, in one request (per HANDLES_PER_REQUEST) rather than one
 * fetchPersonExpansion per wedge -- dozens of tiny GETs, mostly serialized
 * behind the browser's per-origin connection cap. */
export async function fetchBatchExpansion(
  token: string,
  people: TreePersonRaw[],
  direction: "ancestor" | "descendant",
): Promise<TreePersonRaw[]> {
  if (people.length === 0) return [];
  return direction === "ancestor" ? loadAround(token, people, 1, 0) : loadAround(token, people, 0, 1);
}

/** Merges a newly-fetched batch into the flat person list TreeView holds, by
 * handle -- the same person can legitimately arrive via two branches (e.g. a
 * cousin marriage), so this keeps `data` deduplicated rather than growing an
 * array with repeats each expand. */
export function mergeTreeData(base: TreePersonRaw[], incoming: TreePersonRaw[]): TreePersonRaw[] {
  const byHandle = new Map(base.map((p) => [p.handle, p]));
  for (const p of incoming) byHandle.set(p.handle, p);
  return Array.from(byHandle.values());
}

/** A person's box thumbnail: their `media_list`'s first entry, cropped to
 * its rect (gramps-web-api's percentage-based
 * `/cropped/<x1>/<y1>/<x2>/<y2>/thumbnail/<size>` route, integers 0-100 --
 * same convention gramps-web's own charts/util.js `getImageUrl`/
 * `normalizeRect` use) when the reference has one, else the plain
 * `/thumbnail/<size>` route. Null when the person has no media at all. */
export function personThumbnailUrl(token: string, person: TreePersonRaw, size: number): string | null {
  const ref = person.media_list?.[0];
  if (!ref?.ref) return null;
  return mediaThumbnailUrl(ref.ref, size, token, { rect: ref.rect, square: true });
}

export interface TreeRoot {
  handle: string;
  grampsId: string;
  label: string;
}

/** One record's columns, in the cache's stored form: from the view's
 * cache (the whole tree's copy, whatever its list is filtered to), else
 * from the server -- a cache still filling in may not have it yet. Null
 * only when the record doesn't exist. */
async function readOrFetchRow(viewKey: string, handle: string, columnKeys: string[]): Promise<unknown[] | null> {
  const store = getViewStore(viewKey);
  await store.ensureLoaded();
  const row = store.readRowByHandle(handle, columnKeys, { unfiltered: true });
  if (row) return row;
  const item = await fetchByHandle(store.view, await getToken(), handle);
  if (!item) return null;
  return columnKeys.map((key) => {
    const column = store.view.columns.find((c) => c.key === key);
    return column?.toSql ? column.toSql(item[key], item) : item[key] ?? null;
  });
}

async function personRoot(handle: string): Promise<TreeRoot | null> {
  const row = await readOrFetchRow("person", handle, ["gramps_id", "primary_name"]);
  if (!row) return null;
  const [grampsId, name] = row as [string | null, string | null];
  if (!grampsId) return null;
  return { handle, grampsId, label: formatDisplayName(name) || "(unnamed person)" };
}

/** The tree's root person for a routed VisualSubject: the person themselves,
 * or -- for a family -- the father (else the mother). Reads the same
 * low-level pieces store/visualScope.ts's resolveFamily/resolvePerson do
 * (readRowByHandle, via readOrFetchRow), not
 * useVisualScope itself -- that hook resolves event/place handles for
 * Map/Timeline, the wrong shape for a root person. Null when the subject
 * can't be resolved: a stale/still-syncing handle, or a family with
 * neither parent set. */
export async function resolveTreeRoot(subject: VisualSubject | null): Promise<TreeRoot | null> {
  if (!subject) return null;
  if (subject.type === "person") return personRoot(subject.handle);
  if (subject.type === "family") {
    const row = await readOrFetchRow("family", subject.handle, ["father_handle", "mother_handle"]);
    if (!row) return null;
    const [fatherHandle, motherHandle] = row as [string | null, string | null];
    const rootHandle = fatherHandle || motherHandle;
    if (!rootHandle) return null;
    return personRoot(rootHandle);
  }
  return null;
}
