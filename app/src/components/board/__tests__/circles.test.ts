import { describe, expect, it } from "vitest";
import { arrangeInCircles } from "../circles";
import type { ArrangeItem, ArrangeLinks } from "../arrange";
import type { GrampsClass } from "../../../store/board/records";

const box = { w: 220, h: 200, x0: -110, y0: -12 };
const item = (handle: string, cls: GrampsClass | "Sticky" = "Event", x = 0, y = 0): ArrangeItem => ({ handle, cls, x, y, box });
const links = (l: Partial<ArrangeLinks>): ArrangeLinks => ({ parents: [], children: [], ties: [], ...l });
const centre = (pos: Record<string, { x: number; y: number }>, h: string) => ({ x: pos[h].x + box.x0 + box.w / 2, y: pos[h].y + box.y0 + box.h / 2 });
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

function noOverlaps(items: ArrangeItem[], pos: Record<string, { x: number; y: number }>) {
  const r = items.map((i) => ({ h: i.handle, l: pos[i.handle].x + i.box.x0, t: pos[i.handle].y + i.box.y0, r: pos[i.handle].x + i.box.x0 + i.box.w, b: pos[i.handle].y + i.box.y0 + i.box.h }));
  for (const p of r) for (const q of r) {
    if (p.h >= q.h) continue;
    expect(p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b, `${p.h} and ${q.h} overlap`).toBe(false);
  }
}

// Ruth is tied to the most: her birth, death, census and marriage family.
// The birth has a citation; the census a note about it.
const items = [
  item("ruth", "Person", 500, 500), item("birth"), item("death", "Event", 900, 900), item("census", "Event", 100, 100),
  item("fam", "Family", 300, 0), item("tom", "Person"), item("cite", "Citation"), item("sticky:n", "Sticky"),
];
const ties = links({
  parents: [["fam", "ruth"], ["fam", "tom"]],
  ties: [["ruth", "birth"], ["ruth", "death"], ["ruth", "census"], ["birth", "cite"]],
  about: [["sticky:n", "census"]],
});

describe("Arrange in circles", () => {
  it("puts the most-tied card in the middle and the rest in rings by ties away", () => {
    const pos = arrangeInCircles(items, ties);
    const mid = centre(pos, "ruth");
    const first = ["birth", "death", "census", "fam"].map((h) => dist(centre(pos, h), mid));
    const second = ["tom", "cite", "sticky:n"].map((h) => dist(centre(pos, h), mid));
    for (const d of first) expect(d).toBeCloseTo(first[0], 6);
    expect(Math.min(...second)).toBeGreaterThan(Math.max(...first));
    noOverlaps(items, pos);
  });

  it("puts a card next to the one it's tied to on the ring inside", () => {
    const pos = arrangeInCircles(items, ties);
    const mid = centre(pos, "ruth");
    const angle = (h: string) => Math.atan2(centre(pos, h).y - mid.y, centre(pos, h).x - mid.x);
    const gap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    expect(gap(angle("cite"), angle("birth"))).toBeLessThan(gap(angle("cite"), angle("death")));
    expect(gap(angle("sticky:n"), angle("census"))).toBeLessThan(gap(angle("sticky:n"), angle("birth")));
  });

  it("gives separate groups their own circles, and puts untied cards underneath", () => {
    const more = [...items, item("a", "Person"), item("b", "Event"), item("lonely", "Source")];
    const pos = arrangeInCircles(more, { ...ties, ties: [...ties.ties, ["a", "b"]] });
    const bottom = Math.max(...more.filter((i) => i.handle !== "lonely").map((i) => pos[i.handle].y + box.y0 + box.h));
    expect(pos.lonely.y + box.y0).toBeGreaterThan(bottom);
    noOverlaps(more, pos);
  });

  it("keeps big rings from overlapping", () => {
    const hub = [item("hub", "Person"), ...Array.from({ length: 30 }, (_, i) => item(`e${i}`))];
    const pos = arrangeInCircles(hub, links({ ties: hub.slice(1).map((i) => ["hub", i.handle] as [string, string]) }));
    noOverlaps(hub, pos);
  });

  it("starts where the cards' top-left corner was, and does nothing with nothing", () => {
    const two = [item("a", "Person", 1000, 2000), item("b", "Event", 1500, 2300)];
    const pos = arrangeInCircles(two, links({ ties: [["a", "b"]] }));
    expect(Math.min(...two.map((i) => pos[i.handle].x + box.x0))).toBeCloseTo(1000 + box.x0, 6);
    expect(Math.min(...two.map((i) => pos[i.handle].y + box.y0))).toBeCloseTo(2000 + box.y0, 6);
    expect(arrangeInCircles([], links({}))).toEqual({});
  });
});
