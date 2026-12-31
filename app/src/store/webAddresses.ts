// Web addresses written out in a text ("https://..."), found so they can be
// shown as links. Only for display: what's stored isn't changed, so a note
// imported or typed in Gramps stays exactly as it was written.
import type { PmNode } from "./styledText";

const WEB_ADDRESS_RE = /\bhttps?:\/\/[^\s<>"“”«»\uFFFC。，、；：！？（）「」『』【】]+/gi;
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

export interface WebAddress {
  start: number;
  end: number;
  href: string;
}

/** Drops what belongs to the sentence rather than the address: a final
 * period or comma, or the bracket closing one opened before it. A bracket
 * opened inside the address stays (Wikipedia's ".../Lincoln_(film)"). */
function trimEnd(address: string): string {
  let out = address;
  for (;;) {
    const last = out[out.length - 1];
    const opener = CLOSERS[last];
    const unmatched = opener !== undefined && out.split(last).length > out.split(opener).length;
    if (!unmatched && !/[.,;:!?'’*]/.test(last)) return out;
    out = out.slice(0, -1);
  }
}

/** Every web address in `text`, in order, as UTF-16 offsets. */
export function findWebAddresses(text: string): WebAddress[] {
  const found: WebAddress[] = [];
  for (const m of text.matchAll(WEB_ADDRESS_RE)) {
    const href = trimEnd(m[0]);
    if (/^https?:\/\/[^/?#]/i.test(href)) found.push({ start: m.index, end: m.index + href.length, href });
  }
  return found;
}

/** A line's nodes with a link mark on each web address written out in it.
 * An address already (partly) under a link or in code is left alone. One
 * that formatting splits into several nodes gets the whole address on each. */
export function linkWebAddresses(nodes: PmNode[]): PmNode[] {
  const textOf = (node: PmNode) => (node.type === "text" ? node.text ?? "" : "\uFFFC");
  let addresses = findWebAddresses(nodes.map(textOf).join(""));
  if (!addresses.length) return nodes;

  let pos = 0;
  const placed = nodes.map((node) => {
    const start = pos;
    pos += textOf(node).length;
    return { node, start, end: pos };
  });
  addresses = addresses.filter((a) => !placed.some(({ node, start, end }) =>
    start < a.end && end > a.start && node.marks?.some((mark) => mark.type === "link" || mark.type === "code")));

  return placed.flatMap(({ node, start, end }) => {
    const inside = node.type === "text" ? addresses.filter((a) => start < a.end && end > a.start) : [];
    if (!inside.length) return [node];
    const out: PmNode[] = [];
    const text = textOf(node);
    let at = start;
    const add = (to: number, href?: string) => {
      if (to <= at) return;
      const piece: PmNode = { ...node, text: text.slice(at - start, to - start) };
      if (href) piece.marks = [...(node.marks ?? []), { type: "link", attrs: { href } }];
      out.push(piece);
      at = to;
    };
    for (const a of inside) {
      add(Math.max(a.start, start));
      add(Math.min(a.end, end), a.href);
    }
    add(end);
    return out;
  });
}
