import { describe, expect, it } from "vitest";
import { arrangeAsTree, type ArrangeItem, type ArrangeLinks } from "../arrange";
import type { GrampsClass } from "../../../store/board/records";

const box = { w: 220, h: 200, x0: -110, y0: -12 };
const item = (handle: string, cls: GrampsClass, x = 0, y = 0): ArrangeItem => ({ handle, cls, x, y, box });
const links = (l: Partial<ArrangeLinks>): ArrangeLinks => ({ parents: [], children: [], ties: [], ...l });

function noOverlaps(items: ArrangeItem[], pos: Record<string, { x: number; y: number }>) {
  const r = items.map((i) => ({ h: i.handle, l: pos[i.handle].x + i.box.x0, t: pos[i.handle].y + i.box.y0, r: pos[i.handle].x + i.box.x0 + i.box.w, b: pos[i.handle].y + i.box.y0 + i.box.h }));
  for (const p of r) for (const q of r) {
    if (p.h >= q.h) continue;
    expect(p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b, `${p.h} and ${q.h} overlap`).toBe(false);
  }
}

// Tom & Ann's family F1, children Ruth and Joe; Ruth & Bill's family F2, child Kim.
const family = [
  item("tom", "Person", 0, 500), item("ann", "Person", 900, 0), item("f1", "Family", 300, 300),
  item("ruth", "Person", 100, 0), item("joe", "Person", 600, 600), item("bill", "Person", 50, 50),
  item("f2", "Family", 400, 100), item("kim", "Person", 0, 0),
];
const familyLinks = links({
  parents: [["f1", "tom"], ["f1", "ann"], ["f2", "ruth"], ["f2", "bill"]],
  children: [["f1", "ruth"], ["f1", "joe"], ["f2", "kim"]],
});

describe("Arrange as tree", () => {
  it("puts generations in rows, each family between parents and children", () => {
    const pos = arrangeAsTree(family, familyLinks);
    expect(pos.tom.y).toBe(pos.ann.y);
    expect(pos.f1.y).toBeGreaterThan(pos.tom.y);
    expect(pos.ruth.y).toBeGreaterThan(pos.f1.y);
    expect(pos.joe.y).toBe(pos.ruth.y);
    // Bill married into the family: on Ruth's row, not at the top.
    expect(pos.bill.y).toBe(pos.ruth.y);
    expect(pos.f2.y).toBeGreaterThan(pos.ruth.y);
    expect(pos.kim.y).toBeGreaterThan(pos.f2.y);
    noOverlaps(family, pos);
  });

  it("puts other cards beside the person they're tied to, through other cards", () => {
    const items = [...family, item("birth", "Event"), item("cite", "Citation"), item("place", "Place")];
    const pos = arrangeAsTree(items, { ...familyLinks, ties: [["kim", "birth"], ["birth", "cite"], ["birth", "place"]] });
    for (const h of ["birth", "cite", "place"]) {
      expect(pos[h].x, h).toBeGreaterThan(pos.kim.x);
      expect(pos[h].y, h).toBeGreaterThanOrEqual(pos.kim.y);
    }
    noOverlaps(items, pos);
  });

  it("puts cards tied to no one underneath", () => {
    const items = [...family, item("lonely", "Source")];
    const pos = arrangeAsTree(items, familyLinks);
    expect(pos.lonely.y).toBeGreaterThan(pos.kim.y);
    noOverlaps(items, pos);
  });

  it("keeps the board's left-to-right order where the tree allows", () => {
    const items = [item("left", "Person", -800, 0), item("right", "Person", 800, 0)];
    const pos = arrangeAsTree(items, links({}));
    expect(pos.left.x).toBeLessThan(pos.right.x);
  });

  it("starts where the arranged cards' top-left corner was", () => {
    const items = [item("a", "Person", 1000, 2000), item("b", "Person", 1500, 2300)];
    const pos = arrangeAsTree(items, links({}));
    const left = Math.min(...items.map((i) => pos[i.handle].x + i.box.x0));
    const top = Math.min(...items.map((i) => pos[i.handle].y + i.box.y0));
    expect(left).toBe(1000 + box.x0);
    expect(top).toBe(2000 + box.y0);
  });

  it("puts a sticky note in the column of the card it's about, after the cards", () => {
    const note = { handle: "sticky:s1", cls: "Sticky" as const, x: -900, y: -900, box: { w: 180, h: 120, x0: -90, y0: 0 } };
    const items = [...family, item("birth", "Event", 0, 0), note];
    const pos = arrangeAsTree(items, { ...familyLinks, ties: [["kim", "birth"]], about: [["sticky:s1", "birth"], ["sticky:s1", "tom"]] });
    // About the birth first, so beside Kim (not Tom), below the birth.
    expect(pos["sticky:s1"].x + note.box.x0).toBe(pos.birth.x + box.x0);
    expect(pos["sticky:s1"].y).toBeGreaterThan(pos.birth.y);
    noOverlaps(items, pos);
  });

  it("puts a sticky note about nothing underneath", () => {
    const note = { handle: "sticky:s2", cls: "Sticky" as const, x: 0, y: -900, box: { w: 180, h: 120, x0: -90, y0: 0 } };
    const pos = arrangeAsTree([...family, note], familyLinks);
    expect(pos["sticky:s2"].y).toBeGreaterThan(pos.kim.y);
  });

  it("does nothing with nothing", () => {
    expect(arrangeAsTree([], links({}))).toEqual({});
  });
});
