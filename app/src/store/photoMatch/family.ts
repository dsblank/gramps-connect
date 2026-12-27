// Who joined whose family by marriage, and when: a sister's husband can't be
// expected in a picture from years before they met. Works on the families
// load.ts reads anyway.
//
// The idea comes from Shoebox (https://github.com/Enthropic-Data-LLC/shoebox,
// Enthropic Data LLC). The code, formulas and numbers here are our own.
//
// Pure module (no network, no DOM).
import type { Span } from "./match";

export interface FamilyLink {
  father: string | null;
  mother: string | null;
  children: string[];
  /** When the couple got together, as far as anything says. */
  since: Span | null;
}

/** Someone's partner may be around for this long before the wedding. */
const COURTING_YEARS = 2;
/** With no wedding or child to go by: the younger partner was at least this
 * old, and it had likely happened this much later. */
const YOUNGEST_PARTNER = 16;
const PARTNER_YEARS = 24;

/** When a couple got together: their wedding, or their first child if that
 * came sooner or it's all there is, or else when both were old enough. */
export function coupleSince(wedding: Span | null, children: (Span | null)[], births: (Span | null)[]): Span | null {
  const first = children.filter((c): c is Span => !!c).sort((a, b) => a.min - b.min)[0] ?? null;
  if (wedding) return first && first.max < wedding.min ? first : wedding;
  if (first) return { min: first.min - 5, max: first.max };
  const known = births.filter((b): b is Span => !!b);
  if (!known.length) return null;
  const grown = Math.max(...known.map((b) => b.min)) + YOUNGEST_PARTNER;
  return { min: grown, max: grown + PARTNER_YEARS };
}

/** How likely a couple were already together in `year`, 0 to 1. */
export function togetherIn(since: Span | null | undefined, year: number): number {
  if (!since) return 1;
  const by = year + 1 + COURTING_YEARS;
  if (by >= since.max) return 1;
  return by <= since.min ? 0 : (by - since.min) / (since.max - since.min);
}

const middle = (s: Span) => (s.min + s.max) / 2;
const later = (a: Span | null, b: Span | null) => (!a ? b : !b ? a : middle(a) >= middle(b) ? a : b);
const earlier = (a: Span | null, b: Span | null) => !b ? false : !a ? true : middle(a) < middle(b);

/** For everyone who can be reached from `from`: when the marriage that made
 * them family took place (the last, with several in between; the earliest
 * way, with several ways), or null for blood relatives and unknown dates.
 *
 * Up to parents and then down again stays within the blood family. Down to
 * a child and up to its other parent doesn't, which is why a step down
 * can't be followed by one up. */
export function joinedFamily(families: readonly FamilyLink[], from: string): Map<string, Span | null> {
  const asChild = new Map<string, FamilyLink[]>();
  const asParent = new Map<string, FamilyLink[]>();
  const add = (map: Map<string, FamilyLink[]>, who: string | null, f: FamilyLink) => who && map.set(who, [...(map.get(who) ?? []), f]);
  for (const f of families) {
    f.children.forEach((c) => add(asChild, c, f));
    add(asParent, f.father, f);
    add(asParent, f.mother, f);
  }
  type Step = { who: string; down: boolean; since: Span | null };
  const best = new Map<string, Span | null>();
  const key = (s: Step) => `${s.down ? "d" : "u"}${s.who}`;
  const queue: Step[] = [{ who: from, down: false, since: null }];
  best.set(key(queue[0]), null);
  while (queue.length) {
    const at = queue.shift()!;
    const go = (next: Step) => {
      const known = best.get(key(next));
      if (best.has(key(next)) && !earlier(next.since, known!)) return;
      best.set(key(next), next.since);
      queue.push(next);
    };
    for (const f of asChild.get(at.who) ?? []) {
      if (at.down) break;
      for (const p of [f.father, f.mother]) if (p) go({ who: p, down: false, since: at.since });
      for (const c of f.children) if (c !== at.who) go({ who: c, down: true, since: at.since });
    }
    for (const f of asParent.get(at.who) ?? []) {
      for (const c of f.children) go({ who: c, down: true, since: at.since });
      const partner = f.father === at.who ? f.mother : f.father;
      if (partner) go({ who: partner, down: false, since: later(at.since, f.since) });
    }
  }
  const out = new Map<string, Span | null>();
  best.forEach((since, k) => {
    const who = k.slice(1);
    if (!out.has(who) || earlier(since, out.get(who)!)) out.set(who, since);
  });
  return out;
}

/** Someone's parents, children, partners, brothers and sisters. */
export function closestFamily(families: readonly FamilyLink[], who: string): Set<string> {
  const out = new Set<string>();
  for (const f of families) {
    const members = [f.father, f.mother, ...f.children].filter((h): h is string => !!h);
    if (members.includes(who)) members.forEach((h) => h !== who && out.add(h));
  }
  return out;
}
