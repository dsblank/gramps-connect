// The "Places in time" chart (PlacesInTimeView.tsx): what it shows and
// where, worked out in code so nothing is measured from the page and the
// drawing never drifts under zoom. Pure, so it can be tested.
//
// The chart starts from one place (the root) and shows the places it was
// inside above it and the places inside it below, as cards in rows joined
// by lines labeled with each link's dates. Which names and links count
// comes from placeAsOf.ts, so a card says what the Places hierarchy's Years
// control says for the same years. With no years chosen ("any date") every
// link is shown, each with its dates.
//
// Rows are by distance from the root, not by place type (hierarchies skip
// levels): a place above sits higher than every card it's shown above, a
// place below lower than every card it's shown below, so a line may skip
// rows. A place reached two ways is drawn once with two lines. Within a row,
// cards sit near the cards they're joined to (the barycentre ordering of a
// layered layout), the root in the middle of its row.
import { Modifier, getStartDate, getStopDate, type GrampsDate } from "@gramps-connect/gramps-date";
import { isEmptyDate } from "./placeDisplay";
import { ANY_TIME, isOrganizingDate, placeAsOf, type DaySpan, type PreparedPlace, type PreparedPlaces } from "./placeAsOf";

/** Places inside one place shown at first, before a "more" card. Without a
 * cap, opening a country would add thousands of cards. */
export const MAX_INSIDE = 24;

export interface ChartIndex {
  byHandle: Map<string, PreparedPlace>;
  /** Each place's places directly inside it, once per link. */
  inside: Map<string, { child: string; span: DaySpan | null }[]>;
}

/** Built once per change to the places (prepareAsOf's output). */
export function chartIndex(prepared: PreparedPlaces): ChartIndex {
  const byHandle = new Map<string, PreparedPlace>();
  const inside = new Map<string, { child: string; span: DaySpan | null }[]>();
  for (const item of prepared.items) byHandle.set(item.node.handle, item);
  for (const item of prepared.items) {
    for (const l of item.links) {
      if (!l.enclosing) continue;
      const list = inside.get(l.link.ref);
      const entry = { child: item.node.handle, span: l.span };
      if (list) list.push(entry);
      else inside.set(l.link.ref, [entry]);
    }
  }
  return { byHandle, inside };
}

export interface ChartState {
  root: string;
  /** The years shown, or null for any date. */
  window: DaySpan | null;
  /** The place format's language: which name a card shows first. */
  lang: string;
  /** Places at or above the root whose enclosing places are hidden (they're
   * shown by default). */
  hideUp: ReadonlySet<string>;
  /** Places below the root whose enclosing places are shown (they're hidden
   * by default). */
  showUp: ReadonlySet<string>;
  /** Places whose places inside are shown. */
  showDown: ReadonlySet<string>;
  /** How many places inside a place to show, when not MAX_INSIDE. */
  insideLimit: ReadonlyMap<string, number>;
  /** One-line cards, for zoomed out. */
  compact: boolean;
}

export type CardKind = "root" | "up" | "down" | "more";
/** A card's top or bottom marker: "+" shows more, "−" hides. */
export type Marker = "+" | "−" | null;

export interface ChartCard {
  /** The place's handle, or "more:" + the place it belongs under. */
  key: string;
  kind: CardKind;
  /** The place (for a "more" card, the place it's under). */
  handle: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its name in the years shown (a "more" card: how many more). */
  name: string;
  /** Its name wrapped onto the card. */
  lines: string[];
  /** Its other names in the years shown. */
  others: string[];
  type: number | null;
  coords: [number, number] | null;
  /** No name in effect then: shown with its stored name, marked. */
  noName: boolean;
  up: Marker;
  down: Marker;
}

export interface ChartEdge {
  key: string;
  /** Card keys: the place inside, and the place it's inside. */
  child: string;
  parent: string;
  /** The dates of the links between them (none when undated). */
  dates: GrampsDate[];
  /** The line to a "more" card. */
  more: boolean;
  /** For a card in a block: the shared line it hangs from (x of the line
   * down the block's middle, y where it starts, y of the card's row's line). */
  bus?: { trunkX: number; top: number; y: number };
}

export interface ChartLayout {
  cards: ChartCard[];
  byKey: Map<string, ChartCard>;
  edges: ChartEdge[];
}

// Card sizes, in chart units (pixels at zoom 1).
export const CARD_W = 184;
const H_GAP = 26;
const V_GAP = 96;
const V_GAP_COMPACT = 70;
const COMPACT_H = 36;
export const PICTURE_H = 64;
const PAD = 6;
const LINE_H = 16;
const CHIP_ROW = 26;
/** Places inside one place, joined to nothing else, from which they're
 * wrapped onto rows. */
const PACK_MIN = 8;
/** Room between a block's rows, for its lines and their dates. */
const BLOCK_GAP = 48;
/** How far above a card in a block its row's line runs. */
const BUS_DROP = 24;
/** Characters on a line of a card's name (its font is ~7px a character). */
const NAME_CHARS = 24;

/** Words onto at most `lines` lines of `max` characters, the last one cut
 * with "…" if it doesn't fit. */
export function wrapText(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur + " " + word).length > max) {
      out.push(cur);
      cur = word;
    } else cur = cur ? cur + " " + word : word;
  }
  out.push(cur);
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = out[lines - 1].slice(0, max - 1) + "…";
  }
  return out.map((l) => (l.length > max ? l.slice(0, max - 1) + "…" : l));
}

/** A full card's height for its content. */
function cardHeight(lines: number, others: boolean, picture: boolean): number {
  return PAD + (picture ? PICTURE_H + 8 : 4) + lines * LINE_H + (others ? LINE_H : 0) + CHIP_ROW + PAD;
}

export function layoutChart(index: ChartIndex, state: ChartState): ChartLayout {
  const window = state.window ?? ANY_TIME;
  const { byHandle } = index;
  if (!byHandle.has(state.root)) return { cards: [], byKey: new Map(), edges: [] };

  // A place as of the years shown, worked out once per layout.
  const asOf = new Map<string, ReturnType<typeof placeAsOf>>();
  const info = (h: string) => {
    let v = asOf.get(h);
    if (!v) {
      v = placeAsOf(byHandle.get(h)!, window, state.lang);
      asOf.set(h, v);
    }
    return v;
  };
  const nameOf = (h: string) => info(h).name ?? byHandle.get(h)!.node.label;
  /** Enclosing places in effect (in the tree, not itself), once each. */
  const parentsOf = (h: string) => {
    const seen = new Set<string>();
    for (const p of info(h).parents) if (p.ref !== h && byHandle.has(p.ref)) seen.add(p.ref);
    return [...seen];
  };
  /** Places inside in effect, once each, by name. */
  const childrenOf = (h: string) => {
    const seen = new Set<string>();
    for (const c of index.inside.get(h) ?? []) {
      if (c.child === h || !byHandle.has(c.child)) continue;
      if (state.window ? c.span && c.span[0] <= window[1] && window[0] <= c.span[1] : true) seen.add(c.child);
    }
    return [...seen].sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: "base" }));
  };

  // ---- which places are shown
  const kind = new Map<string, CardKind>([[state.root, "root"]]);
  const upOpen = (h: string) => (kind.get(h) === "down" ? state.showUp.has(h) : !state.hideUp.has(h));
  const downOpen = (h: string) => state.showDown.has(h);
  const more = new Map<string, number>(); // place -> places inside not shown
  const queue = [state.root];
  while (queue.length) {
    const h = queue.shift()!;
    if (upOpen(h)) {
      for (const p of parentsOf(h)) {
        if (!kind.has(p)) {
          kind.set(p, "up");
          queue.push(p);
        }
      }
    }
    if (downOpen(h)) {
      const kids = childrenOf(h);
      const limit = state.insideLimit.get(h) ?? MAX_INSIDE;
      for (const c of kids.slice(0, limit)) {
        if (!kind.has(c)) {
          kind.set(c, "down");
          queue.push(c);
        }
      }
      if (kids.length > limit) more.set(h, kids.length - limit);
    }
  }

  // ---- lines between shown places, each pair once with all its dates
  const edgeMap = new Map<string, ChartEdge>();
  for (const h of kind.keys()) {
    for (const p of info(h).parents) {
      if (p.ref === h || !kind.has(p.ref)) continue;
      const key = `${h}>${p.ref}`;
      let e = edgeMap.get(key);
      if (!e) {
        e = { key, child: h, parent: p.ref, dates: [], more: false };
        edgeMap.set(key, e);
      }
      // An organizing link's "1 Jan 1" says nothing about when (see placeAsOf.ts).
      if (!isEmptyDate(p.date) && !isOrganizingDate(p.date)) e.dates.push(p.date!);
    }
  }
  const edges = [...edgeMap.values()];

  // ---- rows: a place above higher than everything it's above, one below
  // lower than everything it's below (longest path; capped for loops)
  const level = new Map<string, number>([[state.root, 0]]);
  for (let pass = 0; pass < 60; pass++) {
    let changed = false;
    for (const e of edges) {
      if (kind.get(e.parent) === "up" && level.has(e.child)) {
        const v = level.get(e.child)! - 1;
        if (!level.has(e.parent) || v < level.get(e.parent)!) {
          level.set(e.parent, v);
          changed = true;
        }
      }
      if (kind.get(e.child) === "down" && level.has(e.parent)) {
        const v = level.get(e.parent)! + 1;
        if (!level.has(e.child) || v > level.get(e.child)!) {
          level.set(e.child, v);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // ---- cards
  const cards: ChartCard[] = [];
  for (const [h, k] of kind) {
    const item = byHandle.get(h)!;
    const v = info(h);
    const name = nameOf(h);
    const parents = parentsOf(h);
    const kids = childrenOf(h);
    const up: Marker = parents.length === 0 ? null : upOpen(h) ? "−" : parents.some((p) => !kind.has(p)) ? "+" : null;
    const down: Marker = kids.length === 0 ? null : downOpen(h) ? "−" : kids.some((c) => !kind.has(c)) ? "+" : null;
    cards.push({
      key: h,
      kind: k,
      handle: h,
      x: 0,
      y: 0,
      w: CARD_W,
      h: 0,
      name,
      lines: state.compact ? wrapText(name, NAME_CHARS, 1) : wrapText(name, NAME_CHARS, 2),
      others: v.others,
      type: item.node.type,
      coords: item.node.coords,
      noName: v.noName,
      up,
      down,
    });
    level.set(h, level.get(h) ?? 0);
  }
  for (const [h, count] of more) {
    const key = `more:${h}`;
    cards.push({
      key, kind: "more", handle: h, x: 0, y: 0, w: CARD_W, h: 0, name: String(count), lines: [], others: [],
      type: null, coords: null, noName: false, up: null, down: null,
    });
    level.set(key, level.get(h)! + 1);
    edges.push({ key: `${key}>${h}`, child: key, parent: h, dates: [], more: true });
  }
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const neighbours = new Map<string, string[]>();
  for (const e of edges) {
    (neighbours.get(e.child) ?? neighbours.set(e.child, []).get(e.child)!).push(e.parent);
    (neighbours.get(e.parent) ?? neighbours.set(e.parent, []).get(e.parent)!).push(e.child);
  }

  // ---- blocks: many places inside one place, joined to nothing else, are
  // wrapped onto several rows under it instead of one very wide row
  const blockOf = new Map<string, Block>(); // member card key -> its block
  const blocks: Block[] = [];
  for (const h of kind.keys()) {
    if (!downOpen(h)) continue;
    const members = cards.filter(
      (c) =>
        (c.kind === "down" || (c.kind === "more" && c.handle === h)) &&
        level.get(c.key) === level.get(h)! + 1 &&
        (neighbours.get(c.key) ?? []).length === 1 &&
        neighbours.get(c.key)![0] === h,
    );
    if (members.length < PACK_MIN) continue;
    // An even number of columns, so the shared line runs down the middle gap.
    const cols = Math.max(4, 2 * Math.round(Math.sqrt(members.length * 1.5) / 2));
    const block: Block = { key: `block:${h}`, parent: h, members, cols, rows: Math.ceil(members.length / cols), x: 0, y: 0, w: 0, h: 0 };
    block.w = Math.min(cols, members.length) * (CARD_W + H_GAP) - H_GAP;
    blocks.push(block);
    for (const c of members) blockOf.set(c.key, block);
  }

  // A row's items: cards, and blocks in place of their members.
  type Item = { key: string; w: number; name: string; block: Block | null };
  const rows = new Map<number, ChartCard[]>();
  for (const c of cards) {
    const l = level.get(c.key)!;
    const row = rows.get(l);
    if (row) row.push(c);
    else rows.set(l, [c]);
  }
  const levels = [...rows.keys()].sort((a, b) => a - b);
  const itemsOf = (l: number): Item[] => {
    const out: Item[] = [];
    const seen = new Set<Block>();
    for (const c of rows.get(l) ?? []) {
      const b = blockOf.get(c.key);
      if (!b) out.push({ key: c.key, w: CARD_W, name: c.name, block: null });
      else if (!seen.has(b)) {
        seen.add(b);
        out.push({ key: b.key, w: b.w, name: c.name, block: b });
      }
    }
    return out;
  };

  // Heights: full cards in a row all as tall as its tallest; a row with a
  // block is as tall as the block.
  let y = 0;
  const rowY = new Map<number, number>();
  for (const l of levels) {
    const row = rows.get(l)!;
    const own = (c: ChartCard) =>
      state.compact || c.kind === "more" ? COMPACT_H : cardHeight(c.lines.length, c.others.length > 0, !!c.coords);
    const tallest = (cs: ChartCard[]) => Math.max(COMPACT_H, ...cs.filter((c) => c.kind !== "more").map(own));
    // Cards in the row itself, and each row of a block, as tall as its tallest.
    const h = tallest(row.filter((c) => !blockOf.has(c.key)));
    for (const c of row) if (!blockOf.has(c.key)) c.h = c.kind === "more" ? COMPACT_H : h;
    let rowH = row.some((c) => !blockOf.has(c.key)) ? h : 0;
    for (const b of blocks) {
      if (level.get(b.members[0].key) !== l) continue;
      b.y = y;
      let by = y;
      for (let r = 0; r < b.rows; r++) {
        const sub = b.members.slice(r * b.cols, (r + 1) * b.cols);
        const sh = tallest(sub);
        for (const c of sub) {
          c.y = by;
          c.h = c.kind === "more" ? COMPACT_H : sh;
        }
        by += sh + BLOCK_GAP;
      }
      b.h = by - BLOCK_GAP - y;
      rowH = Math.max(rowH, b.h);
    }
    rowY.set(l, y);
    for (const c of row) if (!blockOf.has(c.key)) c.y = y;
    y += rowH + (state.compact ? V_GAP_COMPACT : V_GAP);
  }
  // Put the root's row at y = 0.
  const y0 = rowY.get(0) ?? 0;
  for (const c of cards) c.y -= y0;
  for (const b of blocks) b.y -= y0;

  // ---- order within rows: the root's row by name with the root in the
  // middle, then outward from it, each item near the cards it's joined to
  const x = new Map<string, number>(); // item and card middles
  const lineUp = (items: Item[], want: (it: Item) => number) => {
    const xs: number[] = [];
    items.forEach((it, j) =>
      xs.push(j ? Math.max(want(it), xs[j - 1] + (items[j - 1].w + it.w) / 2 + H_GAP) : want(it)),
    );
    const shift = items.reduce((s, it, j) => s + want(it) - xs[j], 0) / items.length;
    items.forEach((it, j) => x.set(it.key, xs[j] + shift));
  };
  const row0 = itemsOf(0).filter((it) => it.key !== state.root).sort((a, b) => a.name.localeCompare(b.name));
  row0.splice(Math.floor(row0.length / 2), 0, { key: state.root, w: CARD_W, name: "", block: null });
  {
    const xs: number[] = [];
    row0.forEach((it, j) => xs.push(j ? xs[j - 1] + (row0[j - 1].w + it.w) / 2 + H_GAP : 0));
    const at = xs[row0.findIndex((it) => it.key === state.root)];
    row0.forEach((it, j) => x.set(it.key, xs[j] - at));
  }
  const place = (l: number) => {
    const items = itemsOf(l);
    if (!items.length) return;
    const want = new Map<string, number>();
    for (const it of items) {
      const near = it.block ? [it.block.parent] : (neighbours.get(it.key) ?? []);
      const xs = near.map((n) => x.get(n)).filter((v): v is number => v !== undefined);
      want.set(it.key, xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    }
    items.sort((a, b) => want.get(a.key)! - want.get(b.key)! || a.name.localeCompare(b.name));
    lineUp(items, (it) => want.get(it.key)!);
  };
  for (let l = -1; l >= levels[0]; l--) place(l);
  for (let l = 1; l <= levels[levels.length - 1]; l++) place(l);
  for (const c of cards) if (!blockOf.has(c.key)) c.x = x.get(c.key)! - CARD_W / 2;
  // A block's members in reading order, its last row centred.
  for (const b of blocks) {
    b.x = x.get(b.key)! - b.w / 2;
    const step = CARD_W + H_GAP;
    b.members.forEach((c, i) => {
      const r = Math.floor(i / b.cols);
      const inRow = r === b.rows - 1 ? b.members.length - r * b.cols : b.cols;
      c.x = b.x + (b.w - (inRow * step - H_GAP)) / 2 + (i % b.cols) * step;
    });
  }
  for (const e of edges) {
    const b = blockOf.get(e.child);
    if (b) e.bus = { trunkX: b.x + b.w / 2, top: b.y - BUS_DROP, y: byKey.get(e.child)!.y - BUS_DROP };
  }

  return { cards, byKey, edges };
}

/** Places inside one place that are wrapped onto rows (see layoutChart). */
interface Block {
  key: string;
  parent: string;
  members: ChartCard[];
  cols: number;
  rows: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoutedEdge extends ChartEdge {
  /** Child's top middle (spread when several leave one card) to the
   * parent's bottom middle (spread likewise). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  d: string;
  /** Where its dates go, or null with none (or labels off). */
  label: { text: string; x: number; y: number; w: number; h: number } | null;
}

const LABEL_H = 18;
/** A label's width for its text (12px text, ~6.3px a character). */
const labelWidth = (text: string) => text.length * 6.3 + 12;

/** Paths for the lines, and a spot for each line's dates along it that
 * covers no card and no other label, where there is one. */
export function routeEdges(layout: ChartLayout, labelText: ((dates: GrampsDate[]) => string) | null): RoutedEdge[] {
  const { byKey } = layout;
  const outs = new Map<string, ChartEdge[]>();
  const ins = new Map<string, ChartEdge[]>();
  // A block's lines leave its place from one point, as the first of them.
  const busFirst = new Map<string, ChartEdge>();
  for (const e of layout.edges) {
    (outs.get(e.child) ?? outs.set(e.child, []).get(e.child)!).push(e);
    if (e.bus) {
      if (busFirst.has(e.parent)) continue;
      busFirst.set(e.parent, e);
    }
    (ins.get(e.parent) ?? ins.set(e.parent, []).get(e.parent)!).push(e);
  }
  const midX = (k: string) => byKey.get(k)!.x + byKey.get(k)!.w / 2;
  const inX = (e: ChartEdge) => (e.bus ? e.bus.trunkX : midX(e.child));
  for (const list of outs.values()) list.sort((a, b) => midX(a.parent) - midX(b.parent));
  for (const list of ins.values()) list.sort((a, b) => inX(a) - inX(b));
  const spread = (list: ChartEdge[], e: ChartEdge, k: string) => {
    const c = byKey.get(k)!;
    const n = list.length;
    return c.x + c.w / 2 + (list.indexOf(e) - (n - 1) / 2) * Math.min(30, c.w / (n + 1));
  };
  const taken = layout.cards.map((c) => ({ x: c.x - 14, y: c.y - 14, w: c.w + 28, h: c.h + 28 }));
  const hit = (r: { x: number; y: number; w: number; h: number }) =>
    taken.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  return layout.edges.map((e) => {
    const c = byKey.get(e.child)!;
    const p = byKey.get(e.parent)!;
    const x1 = spread(outs.get(e.child)!, e, e.child);
    const y1 = c.y;
    const x2 = spread(ins.get(e.parent)!, e.bus ? busFirst.get(e.parent)! : e, e.parent);
    const y2 = p.y + p.h;
    const my = (y1 + y2) / 2;
    let d = `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
    let label: RoutedEdge["label"] = null;
    const text = labelText && e.dates.length ? labelText(e.dates) : "";
    if (e.bus) {
      // Up from the card to its row's line, along it to the middle, up the
      // middle to the top of the block, then a curve to the place.
      const { trunkX, top, y } = e.bus;
      const m = (top + y2) / 2;
      d = `M${x1} ${y1} V${y} H${trunkX} V${top} C${trunkX} ${m} ${x2} ${m} ${x2} ${y2}`;
      if (text) {
        // On the card's own short line, just above it.
        const w = Math.min(labelWidth(text), c.w);
        const r = { x: x1 - w / 2, y: y1 - LABEL_H - 3, w, h: LABEL_H };
        taken.push(r);
        label = { text, ...r };
      }
    } else if (text) {
      const w = labelWidth(text);
      const at = (t: number) => {
        const u = 1 - t;
        return [u * u * u * x1 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x2, u * u * u * y1 + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * y2];
      };
      let best: { x: number; y: number; w: number; h: number } | null = null;
      for (const t of [0.5, 0.35, 0.65, 0.22, 0.78, 0.42, 0.58]) {
        const [px, py] = at(t);
        const r = { x: px - w / 2, y: py - LABEL_H / 2, w, h: LABEL_H };
        if (!hit(r)) {
          best = r;
          break;
        }
      }
      if (!best) {
        const [px, py] = at(0.5);
        best = { x: px - w / 2, y: py - LABEL_H / 2, w, h: LABEL_H };
      }
      taken.push(best);
      label = { text, ...best };
    }
    return { ...e, x1, y1, x2, y2, d, label };
  });
}

/** The years at which a name or link of the shown places begins or ends:
 * the slider's tick marks and where ◀ ▶ jump to. */
export function changeYears(index: ChartIndex, layout: ChartLayout): number[] {
  const years = new Set<number>();
  const see = (date: GrampsDate | null | undefined) => {
    if (isEmptyDate(date) || date!.modifier === Modifier.TEXTONLY) return;
    for (const part of [getStartDate(date!), getStopDate(date!)]) if (part[2]) years.add(part[2]);
  };
  for (const c of layout.cards) {
    if (c.kind === "more") continue;
    const item = index.byHandle.get(c.handle)!;
    for (const n of item.names ?? []) see(n.date);
    for (const l of item.links) if (!isOrganizingDate(l.link.date)) see(l.link.date);
    for (const kid of index.inside.get(c.handle) ?? []) {
      const child = index.byHandle.get(kid.child);
      for (const l of child?.links ?? []) if (l.link.ref === c.handle && !isOrganizingDate(l.link.date)) see(l.link.date);
    }
  }
  return [...years].sort((a, b) => a - b);
}
