import { describe, expect, it } from "vitest";
import { parseDate } from "@gramps-connect/gramps-date";
import { prepareAsOf, yearsSpan } from "../placeAsOf";
import { CARD_W, MAX_INSIDE, chartIndex, changeYears, layoutChart, routeEdges, wrapText, type ChartState } from "../placeChart";
import type { PlaceNode } from "../placeTree";
import type { PlaceNameJson, PlaceRecord } from "../placeDisplay";

const d = (text: string) => parseDate(text);
const name = (value: string, date = ""): PlaceNameJson => ({ value, lang: "", date: date ? d(date) : null });

let next = 0;
function tree(spec: Record<string, { names: PlaceNameJson[]; in?: [string, string?][]; coords?: [number, number] }>) {
  const nodes: PlaceNode[] = [];
  const records = new Map<string, PlaceRecord>();
  for (const [handle, s] of Object.entries(spec)) {
    nodes.push({
      index: next++,
      handle,
      label: s.names[0]?.value ?? handle,
      type: null,
      coords: s.coords ?? null,
      parents: (s.in ?? []).map(([ref, date]) => ({ ref, ...(date ? { date: d(date) } : {}) })),
    });
    records.set(handle, { name: s.names[0] ?? null, altNames: s.names.slice(1), type: -1, parents: [] });
  }
  return chartIndex(prepareAsOf(nodes, records, 50));
}

const OHLAU = tree({
  prussia: { names: [name("Prussia")] },
  poland: { names: [name("Poland")] },
  kreis: { names: [name("Kreis Ohlau")], in: [["prussia"]] },
  powiat: { names: [name("Powiat oławski")], in: [["poland"]] },
  ohlau: { names: [name("Ohlau", "before 1945"), name("Oława", "from 1945")], in: [["kreis", "before 1945"], ["powiat", "from 1945"]] },
  church: { names: [name("St Blasius")], in: [["ohlau"]] },
  castle: { names: [name("Castle")], in: [["ohlau"]] },
});

const state = (over: Partial<ChartState> = {}): ChartState => ({
  root: "ohlau",
  window: null,
  lang: "",
  hideUp: new Set(),
  showUp: new Set(),
  showDown: new Set(["ohlau"]),
  insideLimit: new Map(),
  compact: false,
  ...over,
});
const keys = (l: ReturnType<typeof layoutChart>) => l.cards.map((c) => c.key).sort();
const card = (l: ReturnType<typeof layoutChart>, k: string) => l.byKey.get(k)!;

describe("layoutChart", () => {
  it("shows every enclosing place above, at any date, and the places inside below", () => {
    const l = layoutChart(OHLAU, state());
    expect(keys(l)).toEqual(["castle", "church", "kreis", "ohlau", "poland", "powiat", "prussia"]);
    expect(card(l, "kreis").y).toBeLessThan(card(l, "ohlau").y);
    expect(card(l, "prussia").y).toBeLessThan(card(l, "kreis").y);
    expect(card(l, "church").y).toBeGreaterThan(card(l, "ohlau").y);
    expect(card(l, "ohlau").y).toBe(0);
  });

  it("names each card as of the years, and keeps only links in effect then", () => {
    const l = layoutChart(OHLAU, state({ window: yearsSpan(1900, 1900) }));
    expect(keys(l)).toEqual(["castle", "church", "kreis", "ohlau", "prussia"]);
    expect(card(l, "ohlau").name).toBe("Ohlau");
    const any = layoutChart(OHLAU, state());
    expect([card(any, "ohlau").name, card(any, "ohlau").others]).toEqual(["Oława", ["Ohlau"]]);
  });

  it("puts the root in the middle of its row and sides apart without overlap", () => {
    const l = layoutChart(OHLAU, state());
    expect(card(l, "ohlau").x + CARD_W / 2).toBe(0);
    for (const row of [["kreis", "powiat"], ["prussia", "poland"], ["castle", "church"]]) {
      const [a, b] = row.map((k) => card(l, k));
      expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(CARD_W);
    }
  });

  it("labels the lines with each link's dates", () => {
    const l = layoutChart(OHLAU, state());
    const e = l.edges.find((x) => x.child === "ohlau" && x.parent === "kreis")!;
    expect(e.dates).toHaveLength(1);
    expect(l.edges.find((x) => x.child === "kreis")!.dates).toEqual([]);
    const routed = routeEdges(l, (dates) => `${dates.length} date`);
    const r = routed.find((x) => x.key === e.key)!;
    expect(r.label?.text).toBe("1 date");
    expect(routed.find((x) => x.child === "kreis")!.label).toBeNull();
  });

  it("hides and shows with the markers", () => {
    let l = layoutChart(OHLAU, state({ hideUp: new Set(["ohlau"]), showDown: new Set() }));
    expect(keys(l)).toEqual(["ohlau"]);
    expect([card(l, "ohlau").up, card(l, "ohlau").down]).toEqual(["+", "+"]);
    l = layoutChart(OHLAU, state({ hideUp: new Set(["kreis"]) }));
    expect(keys(l)).not.toContain("prussia");
    expect(card(l, "kreis").up).toBe("+");
    expect(card(l, "ohlau").up).toBe("−");
    expect(card(l, "church").down).toBeNull(); // nothing inside it
  });

  it("draws a place reached two ways once, with both lines", () => {
    const t = tree({
      top: { names: [name("Top")] },
      a: { names: [name("A")], in: [["top"]] },
      b: { names: [name("B")], in: [["top"]] },
      root: { names: [name("Root")], in: [["a"], ["b"]] },
    });
    const l = layoutChart(t, state({ root: "root", showDown: new Set() }));
    expect(l.cards.filter((c) => c.key === "top")).toHaveLength(1);
    expect(l.edges.filter((e) => e.parent === "top")).toHaveLength(2);
  });

  it("puts a place above everything it's shown above, even skipping a level", () => {
    const t = tree({
      country: { names: [name("Country")] },
      county: { names: [name("County")], in: [["country"]] },
      town: { names: [name("Town")], in: [["county"], ["country"]] },
    });
    const l = layoutChart(t, state({ root: "town", showDown: new Set() }));
    expect(card(l, "country").y).toBeLessThan(card(l, "county").y);
  });

  it("shows at most MAX_INSIDE places inside, then a more card", () => {
    const spec: Parameters<typeof tree>[0] = { big: { names: [name("Big")] } };
    for (let i = 0; i < MAX_INSIDE + 5; i++) spec[`t${i}`] = { names: [name(`Town ${i}`)], in: [["big"]] };
    const t = tree(spec);
    let l = layoutChart(t, state({ root: "big", showDown: new Set(["big"]) }));
    expect(l.cards.filter((c) => c.kind === "down")).toHaveLength(MAX_INSIDE);
    expect(card(l, "more:big").name).toBe("5");
    l = layoutChart(t, state({ root: "big", showDown: new Set(["big"]), insideLimit: new Map([["big", 100]]) }));
    expect(l.byKey.has("more:big")).toBe(false);
  });

  it("wraps many places inside onto rows under their place, hung from one line", () => {
    const spec: Parameters<typeof tree>[0] = { big: { names: [name("Big")] } };
    for (let i = 0; i < MAX_INSIDE + 5; i++) spec[`t${i}`] = { names: [name(`Town ${i}`)], in: [["big"]] };
    const t = tree(spec);
    const l = layoutChart(t, state({ root: "big", showDown: new Set(["big"]) }));
    const below = l.cards.filter((c) => c.kind !== "root");
    const rowsY = new Set(below.map((c) => c.y));
    expect(rowsY.size).toBeGreaterThan(2);
    // Roughly as wide as it is spread, centred under the place, no overlaps.
    const xs = below.map((c) => c.x);
    const root = card(l, "big");
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(10 * CARD_W);
    expect(Math.abs((Math.min(...xs) + Math.max(...xs) + CARD_W) / 2 - (root.x + CARD_W / 2))).toBeLessThan(1);
    for (const a of below)
      for (const b of below)
        if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    // The "more" card comes last, and every line shares the middle line.
    expect(card(l, "more:big").y).toBe(Math.max(...rowsY));
    const trunks = new Set(l.edges.map((e) => e.bus?.trunkX));
    expect(trunks.size).toBe(1);
    expect([...trunks][0]).toBeCloseTo(root.x + CARD_W / 2);
    // The middle line runs between cards, not through them.
    const trunk = [...trunks][0]!;
    for (const c of below.filter((c) => c.y < Math.max(...rowsY))) expect(trunk <= c.x || c.x + c.w <= trunk).toBe(true);
    const routed = routeEdges(l, null);
    expect(routed.every((e) => e.d.includes(`H${trunk}`))).toBe(true);
  });

  it("keeps a few places inside in one row", () => {
    const l = layoutChart(OHLAU, state());
    expect(l.edges.some((e) => e.bus)).toBe(false);
  });

  it("survives a loop", () => {
    const t = tree({ a: { names: [name("A")], in: [["b"]] }, b: { names: [name("B")], in: [["a"]] } });
    const l = layoutChart(t, state({ root: "a", showDown: new Set(["a"]) }));
    expect(keys(l)).toEqual(["a", "b"]);
  });

  it("sizes full cards by row, taller with a map picture, and compact ones small", () => {
    const t = tree({ top: { names: [name("Top")], coords: [1, 2] }, root: { names: [name("Root")], in: [["top"]] } });
    const l = layoutChart(t, state({ root: "root", showDown: new Set() }));
    expect(card(l, "top").h).toBeGreaterThan(card(l, "root").h);
    const c = layoutChart(t, state({ root: "root", showDown: new Set(), compact: true }));
    expect(card(c, "top").h).toBe(card(c, "root").h);
  });
});

describe("changeYears", () => {
  it("lists the years names and links of the shown places change", () => {
    const l = layoutChart(OHLAU, state());
    expect(changeYears(OHLAU, l)).toEqual([1945]);
  });
});

describe("wrapText", () => {
  it("wraps words and cuts the last line", () => {
    expect(wrapText("Pfarrkirche St. Blasius und Sebastian", 24, 2)).toEqual(["Pfarrkirche St. Blasius", "und Sebastian"]);
    expect(wrapText("one two three four five six seven", 9, 2)).toEqual(["one two", "three…"]);
  });
});
