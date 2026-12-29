// @vitest-environment jsdom
// The descendants fan (issue #92): who gets how much of the circle, repeated
// people, and where "Show lifespan" puts people with and without dates.
import { describe, expect, it } from "vitest";
import { minLabelSpan, renderFanChart, type Wedge } from "../charts/fanChart";
import { countDescendants, foldRepeatedPeople, layoutDescendants, lifeSpans, shareWidth, yearScaleFor } from "../charts/fanDescendants";
import type { TreeNode, TreePersonRaw } from "../store/treeData";

const NOW = 2026;
const TAU = 2 * Math.PI;

function who(handle: string, dates = "", children?: TreeNode[]): TreeNode {
  const [birth, death] = dates.split("-");
  return {
    person: {
      handle, gramps_id: handle, gender: 0,
      profile: { name_given: handle, name_surname: "Test", ...(birth && { birth: { date: birth } }), ...(death && { death: { date: death } }) },
    } as TreePersonRaw,
    ...(children && { children }),
  };
}
const width = (w: Wedge) => w.a1 - w.a0;
const of = (wedges: Wedge[], handle: string) => wedges.find((w) => w.node?.person?.handle === handle)!;

function withLives(root: TreeNode) {
  const spans = lifeSpans(root, 110, NOW)!;
  const scale = yearScaleFor(spans, root, 640);
  return { spans, scale, wedges: layoutDescendants(root, { spans, scale, minThickness: 20 }) };
}

describe("shareWidth", () => {
  it("follows the weights when everyone has room", () => {
    expect(shareWidth(12, [1, 2, 3], 1)).toEqual([2, 4, 6]);
  });
  it("keeps the smallest at the least width and uses up the whole width", () => {
    const widths = shareWidth(10, [1, 1, 98], 1);
    expect(widths.slice(0, 2)).toEqual([1, 1]);
    expect(widths[2]).toBeCloseTo(8, 9);
  });
  it("shares equally when there isn't room for the least width", () => {
    shareWidth(3, [1, 1, 10], 2).forEach((w) => expect(w).toBeCloseTo(1, 9));
  });
});

describe("layoutDescendants", () => {
  const big = who("big", "", Array.from({ length: 30 }, (_, i) => who(`g${i}`)));
  const root = who("root", "", [who("none"), big, who("one", "", [who("only")])]);
  const wedges = layoutDescendants(root, null);

  it("fills the circle, with children exactly filling their parent", () => {
    for (const parent of wedges) {
      const kids = (parent.node!.children ?? []).map((c) => wedges.find((w) => w.node === c)!);
      if (!kids.length) continue;
      expect(kids[0].a0).toBeCloseTo(parent.drawA0, 9);
      expect(kids[kids.length - 1].a1).toBeCloseTo(parent.drawA1, 9);
      kids.slice(1).forEach((k, i) => expect(k.a0).toBeCloseTo(kids[i].a1, 9));
    }
    expect(width(of(wedges, "root"))).toBeCloseTo(TAU, 9);
  });

  it("leaves a childless child room for a name", () => {
    expect(width(of(wedges, "none"))).toBeGreaterThanOrEqual(minLabelSpan(1) - 1e-9);
    expect(width(of(wedges, "big"))).toBeGreaterThan(width(of(wedges, "none")) * 5);
  });
});

describe("foldRepeatedPeople", () => {
  it("shows someone's descendants once, nearest the center, and counts them once", () => {
    const child = () => who("shared", "", [who("kid")]);
    const root = foldRepeatedPeople(who("root", "", [who("a", "", [who("b", "", [child()])]), child()]));
    expect(root.children![1].children).toHaveLength(1);
    const repeat = root.children![0].children![0].children![0];
    expect(repeat.listedElsewhere).toBe(true);
    expect(repeat.children).toBeUndefined();
    expect(countDescendants(root)).toBe(4);
  });
});

describe("lifeSpans", () => {
  it("runs the living to today, but not someone born too long ago", () => {
    const root = who("root", "1900-1980", [who("alive", "1950"), who("old", "1910")]);
    const spans = lifeSpans(root, 110, NOW)!;
    expect(spans.get(root)).toEqual({ start: 1900, end: 1980, undated: false });
    expect(spans.get(root.children![0])).toEqual({ start: 1950, end: NOW, undated: false });
    expect(spans.get(root.children![1])).toMatchObject({ start: 1910, undated: true });
  });

  it("doesn't take someone with an undated death to be living", () => {
    const child = who("child", "1950");
    Object.assign(child.person!, { death_ref_index: 1 });
    expect(lifeSpans(who("root", "1900-1980", [child]), 110, NOW)!.get(child)!.undated).toBe(true);
  });

  it("puts someone with no dates between their parent and their child", () => {
    const middle = who("middle", "", [who("child", "1900-1970")]);
    const span = lifeSpans(who("root", "1840-1900", [middle]), 110, NOW)!.get(middle)!;
    expect(span.undated).toBe(true);
    expect(span.start).toBeGreaterThanOrEqual(1840);
    expect(span.start).toBeLessThan(1900);
  });

  it("is null when nobody has a date", () => {
    expect(lifeSpans(who("root", "", [who("a")]), 110, NOW)).toBeNull();
  });
});

describe("layoutDescendants with lifespans", () => {
  const root = who("root", "1800-1870", [who("first", "1825-1890", [who("grand", "1850-1920")]), who("last", "1840-1841")]);
  const { wedges, scale } = withLives(root);

  it("places births and deaths on one scale, from the root's birth to the last death", () => {
    const r = (year: number) => (year - 1800) * scale.pxPerYear;
    expect(scale.pxPerYear).toBeCloseTo(640 / 120, 9);
    expect(of(wedges, "root").innerR).toBe(0);
    expect(of(wedges, "first").innerR).toBeCloseTo(r(1825), 9);
    expect(of(wedges, "first").outerR).toBeCloseTo(r(1890), 9);
    expect(of(wedges, "grand").outerR).toBeCloseTo(640, 9);
  });

  it("keeps a short life thick enough to click", () => {
    const w = of(wedges, "last");
    expect(w.outerR - w.innerR).toBeCloseTo(20, 9);
  });

  it("leaves both edges of a parent showing, and its name clear of the children", () => {
    const [first, grand] = [of(wedges, "first"), of(wedges, "grand")];
    expect(grand.drawA0).toBeGreaterThan(first.drawA0);
    expect(grand.drawA1).toBeLessThan(first.drawA1);
    expect(first.labelOuterR).toBeCloseTo(grand.innerR, 9);
  });

  it("stays inside the rim for a birth this year", () => {
    const { wedges: ws } = withLives(who("root", "1960", [who("baby", String(NOW))]));
    expect(of(ws, "baby").outerR).toBeCloseTo(640, 9);
  });
});

describe("renderFanChart, descendants", () => {
  const options = {
    bboxWidth: 800, bboxHeight: 600, direction: "descendants" as const, colorScheme: "gen" as const,
  };
  const fills = (svg: SVGSVGElement) => [...svg.querySelectorAll("g.wedge > path:not([data-alive-veil])")].map((p) => p.getAttribute("fill"));

  it("hatches only people without the dates to place them", () => {
    const root = who("root", "1900-1980", [who("alive", "1990"), who("undated")]);
    expect(fills(renderFanChart(root, { ...options, sizeByLifespan: true })).map((f) => f === "url(#fan-hatch)")).toEqual([false, false, true]);
    expect(fills(renderFanChart(root, { ...options, sizeByLifespan: false }))).not.toContain("url(#fan-hatch)");
  });

  it("keeps an only child's name on the upper half of a full ring", () => {
    const svg = renderFanChart(who("root", "", [who("only")]), { ...options, sizeByLifespan: false });
    const arc = svg.querySelector("path.fan-arc")!;
    expect(Number(arc.getAttribute("data-a1")) - Number(arc.getAttribute("data-a0"))).toBeCloseTo(Math.PI, 9);
  });

  it.each(["ancestors", "descendants"] as const)("brings whoever is pointed at to the top, and back again (%s)", (direction) => {
    const root = direction === "ancestors"
      ? who("root", "1930-2000", [who("child", "1900-1980"), {}])
      : who("root", "1900-1980", [who("child", "1930-2000")]);
    const svg = renderFanChart(root, { ...options, direction, sizeByLifespan: true });
    const wedges = () => [...svg.querySelectorAll("g.wedge")];
    const before = wedges();
    before[0].dispatchEvent(new MouseEvent("mouseenter"));
    expect(wedges()[before.length - 1]).toBe(before[0]);
    before[0].dispatchEvent(new MouseEvent("mouseleave"));
    expect(wedges()).toEqual(before);
  });

  it("draws just the root when there are no children", () => {
    expect(renderFanChart(who("root", "1900-1980"), { ...options, sizeByLifespan: true }).querySelectorAll("g.wedge")).toHaveLength(1);
  });
});

describe("Show lifespan, ancestors", () => {
  const options = { bboxWidth: 800, bboxHeight: 600, colorScheme: "gen" as const, sizeByLifespan: true };
  const data = (svg: SVGSVGElement) => [...svg.querySelectorAll("g.wedge")].map((g) => (g as unknown as { __data__: Wedge }).__data__);

  it("runs a living person to today, in the center, unhatched", () => {
    const born = String(new Date().getFullYear() - 40);
    const svg = renderFanChart(who("root", born, [who("father", "1900-1980"), {}]), options);
    expect(data(svg)[0]).toMatchObject({ innerR: 0, undated: false });
    expect(svg.querySelector("g.wedge > path:not([data-alive-veil])")!.getAttribute("fill")).not.toBe("url(#fan-hatch)");
  });

  it("leaves the middle, with the name, to a root whose parents are living too", () => {
    const year = new Date().getFullYear();
    const tree = who("root", String(year - 30), [who("father", String(year - 60)), who("mother", String(year - 58))]);
    const svg = renderFanChart(tree, options);
    const [root, father, mother] = data(svg);
    expect(root.innerR).toBe(0);
    expect(father.innerR).toBeGreaterThan(0);
    expect(root.labelOuterR).toBe(Math.min(father.innerR, mother.innerR));
    expect(svg.querySelector('.fan-label[data-mode="root"]')!.textContent).toContain("root");
  });

  it("keeps a name clear of the parents' wedges", () => {
    const [root, father] = data(renderFanChart(who("root", "1930-2000", [who("father", "1900-1980"), {}]), options));
    expect(father.innerR).toBeLessThan(root.outerR);
    expect(root.labelOuterR).toBeLessThanOrEqual(father.innerR);
  });

  it("marks round years, none of them over the root's name", () => {
    const svg = renderFanChart(who("root", "1930-2000", [who("father", "1900-1980"), {}]), options);
    const years = [...svg.querySelectorAll(".tick text")].map((el) => Number(el.textContent));
    expect(years.length).toBeGreaterThan(0);
    years.forEach((y) => expect(y % 10).toBe(0));
  });
});
