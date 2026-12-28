// The descendants fan's layout (issue #92): who gets which part of the
// circle, and, with "Show lifespan", which years they reach across.
// fanChart.ts draws the wedges this returns the same way as the ancestors
// fan's own.
import { DEFAULT_LIVING } from "../store/lifeEstimate/limits";
import { lifeEventYear } from "../store/lifeEventDates";
import type { TreeNode, TreePersonRaw } from "../store/treeData";
import { edgeInset, minLabelSpan, RING, type Wedge } from "./fanChart";

/** Someone descended from the root along two lines (cousins who married)
 * keeps their descendants only where they come up first, nearest the
 * center; every other place is marked `listedElsewhere` and ends there. */
export function foldRepeatedPeople(root: TreeNode): TreeNode {
  const top = { ...root };
  const seen = new Set<string>();
  const queue = [top];
  for (let node = queue.shift(); node; node = queue.shift()) {
    const handle = node.person?.handle;
    if (handle && seen.has(handle)) {
      node.listedElsewhere = true;
      node.hasMore = false;
      delete node.children;
      continue;
    }
    if (handle) seen.add(handle);
    if (node.children) {
      node.children = node.children.map((child) => ({ ...child }));
      queue.push(...node.children);
    }
  }
  return top;
}

/** How many different people descend from the root, as far as `root` goes. */
export function countDescendants(root: TreeNode): number {
  const seen = new Set<string>();
  const walk = (node: TreeNode) => {
    if (node.person) seen.add(node.person.handle);
    node.children?.forEach(walk);
  };
  walk(root);
  return Math.max(0, seen.size - 1);
}

/** How many outermost wedges a branch ends in. */
function leafCount(node: TreeNode): number {
  if (!node.children?.length) return 1;
  return node.children.reduce((sum, child) => sum + leafCount(child), 0);
}

/** Divides `width` by `weights`, giving nobody less than `least` as long
 * as there's room for that (else everyone gets the same). */
export function shareWidth(width: number, weights: number[], least: number): number[] {
  const floor = Math.min(least, width / weights.length);
  const atFloor = new Set<number>();
  for (;;) {
    const rest = width - atFloor.size * floor;
    const total = weights.reduce((sum, w, i) => (atFloor.has(i) ? sum : sum + w), 0);
    const short = weights.findIndex((w, i) => !atFloor.has(i) && (rest * w) / total < floor - 1e-12);
    if (short < 0) return weights.map((w, i) => (atFloor.has(i) ? floor : (rest * w) / total));
    atFloor.add(short);
  }
}

/** The years a wedge reaches across. */
export interface LifeSpan {
  start: number;
  end: number;
  /** One end or both aren't known, so the wedge says nothing about them
   * and is drawn hatched. */
  undated: boolean;
}

/** Stand-ins where nothing is recorded: from a parent's birth to a child's,
 * and how long a hatched wedge is. */
const GENERATION_YEARS = 30;
const UNKNOWN_YEARS = 30;

export function yearOf(person: TreePersonRaw | null | undefined, which: "birth" | "death"): number | null {
  const year = lifeEventYear(person, which);
  return year ? Number(year) : null;
}

/** When someone lived, in either fan; null without a birth year. Someone
 * with no death recorded is living, and reaches today, unless born more
 * than `maxAge` years ago (Preferences > Living People). */
export function personSpan(person: TreePersonRaw | null | undefined, maxAge: number, now: number): LifeSpan | null {
  const birth = yearOf(person, "birth");
  if (birth === null) return null;
  const death = yearOf(person, "death");
  if (death !== null && death >= birth) return { start: birth, end: death, undated: false };
  const recordedDeath = death !== null || ((person as { death_ref_index?: number } | null)?.death_ref_index ?? -1) >= 0;
  if (!recordedDeath && now - birth <= maxAge) return { start: birth, end: now, undated: false };
  return { start: birth, end: Math.min(birth + UNKNOWN_YEARS, now), undated: true };
}

/** When each person in the tree lived, with a rough place for those without
 * a birth year. Null when nobody has one. */
export function lifeSpans(root: TreeNode, maxAge: number, now: number): Map<TreeNode, LifeSpan> | null {
  const spans = new Map<TreeNode, LifeSpan>();
  /** The latest `node` can have been born, going by the first dated
   * descendant on each line below. */
  const bornBy = (node: TreeNode): number =>
    Math.min(Infinity, ...(node.children ?? []).map((child) => (yearOf(child.person, "birth") ?? bornBy(child)) - GENERATION_YEARS));

  const visit = (node: TreeNode, parentStart: number | null) => {
    let span = personSpan(node.person, maxAge, now);
    if (!span) {
      const death = yearOf(node.person, "death");
      let start = Math.min(bornBy(node), death ?? Infinity, parentStart === null ? Infinity : parentStart + GENERATION_YEARS);
      if (parentStart !== null) start = Math.max(start, parentStart);
      span = { start, end: death !== null && death > start ? death : start + UNKNOWN_YEARS, undated: true };
    }
    const { start } = span;
    spans.set(node, { ...span, start: Math.min(span.start, now), end: Math.min(span.end, now) });
    // An undated root above nobody dated: nothing to go by at all.
    node.children?.forEach((child) => visit(child, Number.isFinite(start) ? start : null));
  };
  visit(root, null);
  return Number.isFinite(bornBy(root)) || yearOf(root.person, "birth") !== null ? spans : null;
}

/** Where a year falls: the root's birth in the center, the last year
 * anyone reaches at the rim. */
export interface YearScale {
  first: number;
  last: number;
  pxPerYear: number;
}

export function yearScaleFor(spans: Map<TreeNode, LifeSpan>, root: TreeNode, maxRadius: number): YearScale {
  const first = spans.get(root)!.start;
  const last = Math.max(first + 1, ...[...spans.values()].map((s) => s.end));
  return { first, last, pxPerYear: maxRadius / (last - first) };
}

/** Lays out the whole fan. Each child's share of its parent's span follows
 * leafCount, so branches that end in the same ring get the same width, but
 * nobody is squeezed below the width of a line of text while there's room.
 *
 * With `life`, wedges reach from birth to death, so a parent's overlaps
 * its children's. They're drawn over it in order of generation, inset a
 * little from its two edges so its whole length still shows; `labelOuterR`
 * is where the first child covers the parent, for its name to stay clear of. */
export function layoutDescendants(
  root: TreeNode,
  life: { spans: Map<TreeNode, LifeSpan>; scale: YearScale; minThickness: number } | null,
): Wedge[] {
  const out: Wedge[] = [];
  const maxRadius = life ? (life.scale.last - life.scale.first) * life.scale.pxPerYear : 0;
  const radii = (node: TreeNode, ringInnerR: number) => {
    if (!life) return { innerR: ringInnerR, outerR: ringInnerR + RING, undated: false };
    const span = life.spans.get(node)!;
    const at = (year: number) => Math.max(0, year - life.scale.first) * life.scale.pxPerYear;
    const innerR = Math.min(at(span.start), Math.max(0, maxRadius - life.minThickness));
    return { innerR, outerR: Math.max(at(span.end), innerR + life.minThickness), undated: span.undated };
  };
  const place = (node: TreeNode, depth: number, a0: number, a1: number, drawA0: number, drawA1: number, ringInnerR: number) => {
    const wedge: Wedge = { node, depth, a0, a1, drawA0, drawA1, ...radii(node, ringInnerR) };
    out.push(wedge);
    const kids = node.children;
    if (!kids?.length) return;
    const widths = shareWidth(drawA1 - drawA0, kids.map(leafCount), minLabelSpan(depth + 1));
    let start = drawA0;
    kids.forEach((child, i) => {
      const end = i === kids.length - 1 ? drawA1 : start + widths[i];
      const edges = Number(i === 0) + Number(i === kids.length - 1);
      const inset = life && edges > 0 ? edgeInset(widths[i]) / edges : 0;
      place(child, depth + 1, start, end, i === 0 ? start + inset : start, i === kids.length - 1 ? end - inset : end, wedge.outerR);
      start = end;
    });
    if (life) {
      const firstChild = Math.min(...kids.map((child) => radii(child, 0).innerR));
      wedge.labelOuterR = Math.max(wedge.innerR, Math.min(wedge.outerR, firstChild));
    }
  };
  place(root, 0, -Math.PI, Math.PI, -Math.PI, Math.PI, 0);
  return out;
}

export const DEFAULT_MAX_AGE = DEFAULT_LIVING.maxAge;
