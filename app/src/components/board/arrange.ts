// "Arrange as tree" on the Evidence Board: lays the cards out as a family
// tree. People go in rows by generation, each family on a row of its own
// between the parents and their children, and the other cards (events,
// places, evidence, photos, notes) in a column beside the person or family
// they're tied to. Cards tied to no one go in rows underneath. A sticky note
// goes in the column of the card it's about (the first, if several), after
// that column's cards; one about nothing goes underneath too.
//
// Within a row, cards keep their left-to-right order on the board as far as
// the tree allows, then move to sit near the cards they're tied to above
// and below (the usual barycentre ordering of a layered layout). The
// arrangement starts where the arranged cards' top-left corner was, so
// arranging part of the board leaves it about where it was.
import type { GrampsClass } from "../../store/board/records";
import type { CardBox } from "./skin";

export interface ArrangeItem {
  /** A record handle, or a sticky note's key. */
  handle: string;
  /** "Sticky" for a sticky note. */
  cls: GrampsClass | "Sticky";
  /** The pin's position. */
  x: number;
  y: number;
  /** The card's outline, relative to its pin. */
  box: CardBox;
}

export interface ArrangeLinks {
  /** A family and one of its parents ([family, person]). */
  parents: [string, string][];
  /** A family and one of its children ([family, person]). */
  children: [string, string][];
  /** Any other tie between two cards (the board's yarn). */
  ties: [string, string][];
  /** A sticky note and the card it's about ([note, card]). */
  about?: [string, string][];
}

const H_GAP = 40;
const V_GAP = 60;
/** Between a card and the cards beside it in its column. */
const SIDE_GAP = 18;
/** Room above a card for its pin. */
const PIN_ROOM = 10;

const isTreeCard = (cls: ArrangeItem["cls"]) => cls === "Person" || cls === "Family";

/** New pin positions for every item. */
export function arrangeAsTree(items: ArrangeItem[], links: ArrangeLinks): Record<string, { x: number; y: number }> {
  if (!items.length) return {};
  const byHandle = new Map(items.map((i) => [i.handle, i]));
  const tree = items.filter((i) => isTreeCard(i.cls));
  const has = (h: string) => byHandle.has(h);

  // --- generations: person -> family (+1) -> child (+1) ------------------------
  // Each step is an edge with an offset; a breadth-first walk gives every
  // connected card its row, the first one reached winning when the tree
  // disagrees with itself (someone who married a cousin's child).
  const steps = new Map<string, { to: string; d: number }[]>();
  const step = (a: string, b: string, d: number) => {
    if (!has(a) || !has(b)) return;
    (steps.get(a) ?? steps.set(a, []).get(a)!).push({ to: b, d });
    (steps.get(b) ?? steps.set(b, []).get(b)!).push({ to: a, d: -d });
  };
  for (const [family, person] of links.parents) step(person, family, 1);
  for (const [family, child] of links.children) step(family, child, 1);

  const layer = new Map<string, number>();
  const components: string[][] = [];
  // Top-left first, so a component's own order follows the board.
  const ordered = [...tree].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const start of ordered) {
    if (layer.has(start.handle)) continue;
    const members = [start.handle];
    layer.set(start.handle, 0);
    for (let i = 0; i < members.length; i++) {
      const h = members[i];
      for (const { to, d } of steps.get(h) ?? []) {
        if (layer.has(to) || !isTreeCard(byHandle.get(to)!.cls)) continue;
        layer.set(to, layer.get(h)! + d);
        members.push(to);
      }
    }
    const min = Math.min(...members.map((h) => layer.get(h)!));
    for (const h of members) layer.set(h, layer.get(h)! - min);
    components.push(members);
  }

  // --- the other cards: beside the person or family they're tied to -----------
  const ties = new Map<string, string[]>();
  const tie = (a: string, b: string) => {
    if (!has(a) || !has(b) || a === b) return;
    (ties.get(a) ?? ties.set(a, []).get(a)!).push(b);
    (ties.get(b) ?? ties.set(b, []).get(b)!).push(a);
  };
  for (const [a, b] of links.ties) tie(a, b);
  // Only the first card a note is about, so a note never joins two
  // people's columns together.
  const firstAbout = new Map<string, string>();
  for (const [note, card] of links.about ?? []) if (!firstAbout.has(note) && has(card)) firstAbout.set(note, card);
  for (const [note, card] of firstAbout) tie(note, card);
  const besideOf = new Map<string, string[]>();
  const loose: ArrangeItem[] = [];
  // Sticky notes last, so they come after the cards in a column.
  const others = items
    .filter((i) => !isTreeCard(i.cls))
    .sort((a, b) => Number(a.cls === "Sticky") - Number(b.cls === "Sticky") || a.y - b.y || a.x - b.x);
  for (const item of others) {
    // The nearest person or family through other non-tree cards (a citation
    // on an event of someone's: beside that someone).
    const seen = new Set([item.handle]);
    let frontier = [item.handle];
    let anchor: string | null = null;
    while (frontier.length && !anchor) {
      const next: string[] = [];
      for (const h of frontier) {
        for (const to of ties.get(h) ?? []) {
          if (seen.has(to)) continue;
          seen.add(to);
          if (isTreeCard(byHandle.get(to)!.cls)) {
            anchor ??= to;
          } else next.push(to);
        }
      }
      frontier = next;
    }
    if (anchor) (besideOf.get(anchor) ?? besideOf.set(anchor, []).get(anchor)!).push(item.handle);
    else loose.push(item);
  }

  // A tree card and its column beside it, as one block.
  const block = (h: string) => {
    const main = byHandle.get(h)!.box;
    const side = (besideOf.get(h) ?? []).map((s) => byHandle.get(s)!.box);
    const sideW = side.length ? Math.max(...side.map((b) => b.w)) + SIDE_GAP : 0;
    const sideH = side.reduce((sum, b) => sum + b.h + PIN_ROOM, 0) + Math.max(0, side.length - 1) * SIDE_GAP;
    return { w: main.w + sideW, h: Math.max(main.h + PIN_ROOM, sideH) };
  };

  // --- rows, side by side for separate families ----------------------------
  const rows: string[][] = [];
  for (const members of components) {
    const depth = Math.max(...members.map((h) => layer.get(h)!)) + 1;
    const own: string[][] = Array.from({ length: depth }, () => []);
    for (const h of members) own[layer.get(h)!].push(h);
    // Start from the board's left-to-right order, then two sweeps.
    for (const row of own) row.sort((a, b) => byHandle.get(a)!.x - byHandle.get(b)!.x);
    const neighbours = (h: string, d: number) => (steps.get(h) ?? []).filter((s) => s.d === d && layer.has(s.to)).map((s) => s.to);
    const sweep = (from: number, to: number, d: number) => {
      for (let r = from; r !== to; r += Math.sign(to - from)) {
        const prev = own[r - Math.sign(to - from)];
        const index = new Map(prev.map((h, i) => [h, i]));
        const centre = new Map(own[r].map((h, i) => {
          const near = neighbours(h, d).filter((n) => index.has(n)).map((n) => index.get(n)!);
          return [h, near.length ? near.reduce((a, b) => a + b, 0) / near.length : i * (prev.length / Math.max(1, own[r].length))] as const;
        }));
        own[r].sort((a, b) => centre.get(a)! - centre.get(b)!);
      }
    };
    sweep(1, depth, -1); // each row after the ones above it
    sweep(depth - 2, -1, 1); // then each row after the ones below it
    own.forEach((row, r) => (rows[r] ??= []).push(...row));
  }

  // --- place them -------------------------------------------------------------
  const out: Record<string, { x: number; y: number }> = {};
  const place = (h: string, left: number, top: number) => {
    const b = byHandle.get(h)!.box;
    out[h] = { x: left - b.x0, y: top + PIN_ROOM - b.y0 };
  };
  const widths = rows.map((row) => row.reduce((sum, h) => sum + block(h).w, 0) + Math.max(0, row.length - 1) * H_GAP);
  const widest = Math.max(0, ...widths);
  let top = 0;
  rows.forEach((row, r) => {
    let left = (widest - widths[r]) / 2;
    let height = 0;
    for (const h of row) {
      const size = block(h);
      place(h, left, top);
      // Its column, beside it.
      let sideTop = top;
      const sideLeft = left + byHandle.get(h)!.box.w + SIDE_GAP;
      for (const s of besideOf.get(h) ?? []) {
        place(s, sideLeft, sideTop);
        sideTop += byHandle.get(s)!.box.h + PIN_ROOM + SIDE_GAP;
      }
      left += size.w + H_GAP;
      height = Math.max(height, size.h);
    }
    top += height + V_GAP;
  });

  // Cards tied to no one: rows underneath, no wider than the tree.
  const limit = Math.max(widest, 1000);
  let left = 0;
  let height = 0;
  for (const item of loose) {
    const b = item.box;
    if (left > 0 && left + b.w > limit) {
      top += height + V_GAP;
      left = 0;
      height = 0;
    }
    place(item.handle, left, top);
    left += b.w + H_GAP;
    height = Math.max(height, b.h + PIN_ROOM);
  }

  return startWhereTheyWere(items, out);
}

/** `out` moved so the arranged items' top-left corner is where it was
 * before, so arranging part of the board leaves it about where it was. */
export function startWhereTheyWere(items: ArrangeItem[], out: Record<string, { x: number; y: number }>): Record<string, { x: number; y: number }> {
  const corner = (pos: (i: ArrangeItem) => { x: number; y: number }) => ({
    x: Math.min(...items.map((i) => pos(i).x + i.box.x0)),
    y: Math.min(...items.map((i) => pos(i).y + i.box.y0)),
  });
  const was = corner((i) => ({ x: i.x, y: i.y }));
  const now = corner((i) => out[i.handle]);
  for (const h of Object.keys(out)) out[h] = { x: out[h].x + was.x - now.x, y: out[h].y + was.y - now.y };
  return out;
}
