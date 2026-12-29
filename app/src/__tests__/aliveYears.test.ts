// @vitest-environment jsdom
// "Show who was alive" (issue #146): who counts as alive in some years, and
// the fading drawn over a chart.
import { describe, expect, it } from "vitest";
import { dateToSdn, Calendar } from "@gramps-connect/gramps-date";
import { aliveDuring, aliveLegend, applyAliveLooks, lifeBounds, lifeYears, yearsLived, type AliveLook } from "../charts/aliveYears";
import { renderFanChart } from "../charts/fanChart";
import { renderTreeChart } from "../charts/treeChart";
import type { TreeNode, TreePersonRaw } from "../store/treeData";

const day = (year: number, month = 1, d = 1) => dateToSdn(Calendar.GREGORIAN, year, month, d);
const TODAY = day(2026, 12, 28);

type Estimates = Partial<Record<"birth_est_min" | "birth_est_max" | "death_est_min" | "death_est_max", number>>;
function who(birth?: string, death?: string, estimates: Estimates = {}, extra: object = {}): TreePersonRaw {
  return {
    handle: "h", gramps_id: "I1", gender: 0,
    profile: { ...(birth && { birth: { date: birth } }), ...(death && { death: { date: death } }) },
    attribute_list: Object.entries(estimates).map(([type, year]) => ({ type, value: String(day(year)) })),
    ...extra,
  } as TreePersonRaw;
}
const look = (person: TreePersonRaw, from: number, to = from) => aliveDuring(lifeBounds(person, 110, TODAY), from, to);

describe("aliveDuring", () => {
  it("counts anyone who lived during any part of the years", () => {
    expect(look(who("1820", "1862"), 1861, 1865)).toBe("alive");
    expect(look(who("1864", "1930"), 1861, 1865)).toBe("alive");
    expect(look(who("1862", "1863"), 1861, 1865)).toBe("alive");
    expect(look(who("1800", "1900"), 1861, 1865)).toBe("alive");
  });
  it("leaves out those who died before or were born after", () => {
    expect(look(who("1790", "1860"), 1861, 1865)).toBe("not");
    expect(look(who("1866", "1930"), 1861, 1865)).toBe("not");
  });
  it("isn't sure when a date could fall either side", () => {
    expect(look(who("about 1862", "1930"), 1860)).toBe("maybe");
    expect(look(who("1800", "after 1850"), 1870)).toBe("maybe");
    expect(look(who("1800", "after 1850"), 1840)).toBe("alive");
  });
  it("goes by the estimates where nothing is recorded", () => {
    const person = who(undefined, undefined, { birth_est_min: 1800, birth_est_max: 1820, death_est_min: 1850, death_est_max: 1910 });
    expect(look(person, 1790)).toBe("not");
    expect(look(person, 1810)).toBe("maybe");
    expect(look(person, 1840)).toBe("alive");
    expect(look(person, 1880)).toBe("maybe");
    expect(look(person, 1911)).toBe("not");
  });
  it("needs less certainty from a wider range", () => {
    const person = who(undefined, undefined, { birth_est_min: 1800, birth_est_max: 1820, death_est_min: 1850, death_est_max: 1910 });
    expect(look(person, 1810)).toBe("maybe");
    expect(look(person, 1810, 1830)).toBe("alive");
  });
  it("puts a recorded date before an estimate", () => {
    expect(look(who("1830", "1840", { death_est_min: 1880, death_est_max: 1890 }), 1885)).toBe("not");
  });
  it("without estimates, gives nobody longer than the oldest age", () => {
    expect(look(who("1800"), 1800)).toBe("alive");
    expect(look(who("1800"), 1850)).toBe("maybe");
    expect(look(who("1800"), 1912)).toBe("not");
    expect(look(who(undefined, "1900"), 1780)).toBe("not");
    expect(look(who(undefined, "1900"), 1850)).toBe("maybe");
  });
  it("takes someone young enough with no death recorded as living", () => {
    expect(look(who("1980"), 2020)).toBe("alive");
    // A death with no date: known dead, but not when.
    expect(look(who("1980", undefined, {}, { death_ref_index: 1 }), 2020)).toBe("maybe");
  });
  it("can't say anything about someone with no dates at all", () => {
    expect(look(who(), 1850)).toBe("maybe");
  });
});

describe("the slider's years", () => {
  it("start with the years the first person lived", () => {
    expect(yearsLived(lifeBounds(who("1840", "1910"), 110, TODAY), 2026)).toEqual([1840, 1910]);
    expect(yearsLived(lifeBounds(who("1980"), 110, TODAY), 2026)).toEqual([1980, 2026]);
    expect(yearsLived(lifeBounds(who(), 110, TODAY), 2026)).toBeNull();
  });
  it("mark known births and deaths only", () => {
    const lives = [who("1840", "1910"), who("about 1850", "12 Mar 1900"), who("1840")].map((p) => lifeBounds(p, 110, TODAY));
    expect(lifeYears(lives)).toEqual([1840, 1900, 1910]);
  });
});

describe("fading", () => {
  const person = (handle: string) => ({ ...who("1850", "1900"), handle });
  const tree: TreeNode = { id: "p", person: person("root"), children: [{ id: "pf", person: person("dad") }, { id: "pm", person: person("mum") }] };
  const looks = new Map<string, AliveLook>([["root", "alive"], ["dad", "maybe"], ["mum", "not"]]);
  const size = { bboxWidth: 800, bboxHeight: 600 };
  const charts: [string, () => SVGSVGElement][] = [
    ["fan", () => renderFanChart(tree, { ...size, direction: "ancestors", sizeByLifespan: false, colorScheme: "gen" } as Parameters<typeof renderFanChart>[1])],
    ["tree", () => renderTreeChart(tree, null, { ...size, dark: false, token: null } as Parameters<typeof renderTreeChart>[2])],
  ];
  for (const [name, render] of charts) {
    it(`fades people in the ${name} chart, and clears again`, () => {
      const svg = render();
      const strength = (handle: string) => {
        const veil = svg.querySelector(`[data-alive-veil="${handle}"]`)!;
        return veil.getAttribute("display") === "none" ? 0 : Number(veil.getAttribute("opacity"));
      };
      expect(strength("mum")).toBe(0);
      applyAliveLooks(svg, looks);
      expect(strength("root")).toBe(0);
      expect(strength("dad")).toBeGreaterThan(0);
      expect(strength("mum")).toBeGreaterThan(strength("dad"));
      applyAliveLooks(svg, null);
      expect(strength("mum")).toBe(0);
    });
  }
  it("counts each look, leaving out ones nobody has", () => {
    expect(aliveLegend(looks, "1861–1865").map((e) => [e.label, e.count])).toEqual([
      ["Alive in 1861–1865", 1], ["Possibly alive", 1], ["Not alive then", 1],
    ]);
    expect(aliveLegend(new Map([["root", "alive"]]), "1861")).toHaveLength(1);
  });
});
