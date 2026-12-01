// "Arrange in circles" on the Evidence Board: the card with the most ties
// in the middle, the cards tied to it in a ring around it, the cards tied
// to those in the next ring out, and so on. Every kind of tie counts the
// same: yarn, a family's parents and children, and a sticky note's pencil
// lines to the cards it's about.
//
// Within a ring, each card sits as close as it can to the angle of the
// cards it's tied to in the ring inside it, so a person's events gather on
// the person's side of the circle. The first ring keeps the cards' places
// around the middle card as they were on the board.
//
// Groups of cards not tied to each other get circles of their own, side by
// side, biggest first; cards tied to nothing go in rows underneath. Like
// Arrange as tree, the arrangement starts where the cards' top-left corner
// was.
import { startWhereTheyWere, type ArrangeItem, type ArrangeLinks } from "./arrange";

/** Between cards on a ring, and between rings. */
const GAP = 30;
/** Between circles, and between rows of untied cards. */
const SPACE = 80;
/** How wide a row of circles and untied cards may get before wrapping. */
const ROW_LIMIT = 2400;

type Point = { x: number; y: number };

/** The size a card needs at any angle: its diagonal, so turning around the
 * circle never makes neighbours overlap. */
const reach = (i: ArrangeItem) => Math.hypot(i.box.w, i.box.h);

const circularMean = (angles: number[]) => Math.atan2(angles.reduce((s, a) => s + Math.sin(a), 0), angles.reduce((s, a) => s + Math.cos(a), 0));

/** One group's circle: card centres around (0, 0), and its radius. */
function circle(members: string[], byHandle: Map<string, ArrangeItem>, near: Map<string, Set<string>>): { centres: Record<string, Point>; radius: number } {
  // The middle: the most ties, then the card nearest the group's middle on the board.
  const mid = {
    x: members.reduce((s, h) => s + byHandle.get(h)!.x, 0) / members.length,
    y: members.reduce((s, h) => s + byHandle.get(h)!.y, 0) / members.length,
  };
  const dist = (h: string) => Math.hypot(byHandle.get(h)!.x - mid.x, byHandle.get(h)!.y - mid.y);
  const centre = [...members].sort((a, b) => near.get(b)!.size - near.get(a)!.size || dist(a) - dist(b) || (a < b ? -1 : 1))[0];

  // Rings by how many ties away from the middle.
  const ringOf = new Map([[centre, 0]]);
  const rings: string[][] = [[centre]];
  for (let r = 0; r < rings.length; r++) {
    const next: string[] = [];
    for (const h of rings[r]) {
      for (const to of [...near.get(h)!].sort()) {
        if (ringOf.has(to)) continue;
        ringOf.set(to, r + 1);
        next.push(to);
      }
    }
    if (next.length) rings.push(next);
  }

  const angle = new Map<string, number>();
  const centres: Record<string, Point> = { [centre]: { x: 0, y: 0 } };
  const middle = byHandle.get(centre)!;
  let radius = 0;
  let inner = reach(middle) / 2;
  for (let r = 1; r < rings.length; r++) {
    const ring = rings[r];
    const items = ring.map((h) => byHandle.get(h)!);
    const widest = Math.max(...items.map(reach));
    // Far enough out to clear the ring inside, and round enough to fit them all.
    const around = items.reduce((s, i) => s + reach(i) + GAP, 0);
    radius = Math.max(inner + widest / 2 + GAP, around / (2 * Math.PI));
    // Where each card would like to be: towards the cards it's tied to
    // inside; on the first ring, where it was around the middle card.
    const wish = new Map(ring.map((h) => {
      const inside = [...near.get(h)!].filter((n) => ringOf.get(n) === r - 1 && angle.has(n)).map((n) => angle.get(n)!);
      const i = byHandle.get(h)!;
      return [h, inside.length ? circularMean(inside) : Math.atan2(i.y - middle.y, i.x - middle.x)] as const;
    }));
    const order = [...ring].sort((a, b) => wish.get(a)! - wish.get(b)! || (a < b ? -1 : 1));
    // Each card gets a share of the circle for its size, in that order...
    const total = order.reduce((s, h) => s + reach(byHandle.get(h)!) + GAP, 0);
    const step = (2 * Math.PI) / Math.max(total, 2 * Math.PI * radius);
    let at = 0;
    const placed = new Map<string, number>();
    for (const h of order) {
      const share = (reach(byHandle.get(h)!) + GAP) * step;
      placed.set(h, at + share / 2);
      at += share;
    }
    // ...and the whole ring turns to best match where they'd like to be.
    const turn = ring.length === 1 ? wish.get(ring[0])! - placed.get(ring[0])! : circularMean(order.map((h) => wish.get(h)! - placed.get(h)!));
    for (const h of order) {
      const a = placed.get(h)! + turn;
      angle.set(h, a);
      centres[h] = { x: radius * Math.cos(a), y: radius * Math.sin(a) };
    }
    inner = radius + widest / 2;
  }
  return { centres, radius: rings.length > 1 ? inner : reach(middle) / 2 };
}

/** New pin positions for every item. */
export function arrangeInCircles(items: ArrangeItem[], links: ArrangeLinks): Record<string, Point> {
  if (!items.length) return {};
  const byHandle = new Map(items.map((i) => [i.handle, i]));
  const near = new Map(items.map((i) => [i.handle, new Set<string>()]));
  for (const [a, b] of [...links.parents, ...links.children, ...links.ties, ...(links.about ?? [])]) {
    if (a === b || !near.has(a) || !near.has(b)) continue;
    near.get(a)!.add(b);
    near.get(b)!.add(a);
  }

  // Groups tied together, in the board's order (top-left first).
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const start of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (seen.has(start.handle)) continue;
    const members = [start.handle];
    seen.add(start.handle);
    for (let i = 0; i < members.length; i++) {
      for (const to of near.get(members[i])!) {
        if (!seen.has(to)) {
          seen.add(to);
          members.push(to);
        }
      }
    }
    groups.push(members);
  }

  const out: Record<string, Point> = {};
  /** Puts a card's centre at `c`. */
  const put = (h: string, c: Point) => {
    const b = byHandle.get(h)!.box;
    out[h] = { x: c.x - b.x0 - b.w / 2, y: c.y - b.y0 - b.h / 2 };
  };

  // Circles side by side, biggest first, wrapping into rows.
  const circles = groups
    .filter((g) => g.length > 1)
    .map((g) => circle(g, byHandle, near))
    .sort((a, b) => b.radius - a.radius);
  let left = 0;
  let top = 0;
  let rowHeight = 0;
  for (const c of circles) {
    const size = 2 * c.radius;
    if (left > 0 && left + size > ROW_LIMIT) {
      top += rowHeight + SPACE;
      left = 0;
      rowHeight = 0;
    }
    for (const [h, p] of Object.entries(c.centres)) put(h, { x: left + c.radius + p.x, y: top + c.radius + p.y });
    left += size + SPACE;
    rowHeight = Math.max(rowHeight, size);
  }
  if (circles.length) top += rowHeight + SPACE;

  // Cards tied to nothing: rows underneath.
  left = 0;
  rowHeight = 0;
  for (const g of groups.filter((g) => g.length === 1)) {
    const b = byHandle.get(g[0])!.box;
    if (left > 0 && left + b.w > ROW_LIMIT) {
      top += rowHeight + SPACE;
      left = 0;
      rowHeight = 0;
    }
    put(g[0], { x: left + b.w / 2, y: top + b.h / 2 });
    left += b.w + GAP;
    rowHeight = Math.max(rowHeight, b.h);
  }

  return startWhereTheyWere(items, out);
}
