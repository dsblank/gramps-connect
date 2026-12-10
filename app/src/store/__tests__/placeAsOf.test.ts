import { describe, expect, it } from "vitest";
import { parseDate } from "@gramps-connect/gramps-date";
import { GAPS_HANDLE, datedYears, inEffect, isOrganizingDate, namesInRange, nodesAsOf, prepareAsOf, yearsSpan } from "../placeAsOf";
import { buildPlaceTree, type PlaceNode } from "../placeTree";
import type { PlaceNameJson, PlaceRecord } from "../placeDisplay";

const d = (text: string) => parseDate(text);
const year = (y: number) => yearsSpan(y, y);
const name = (value: string, date = "", lang = ""): PlaceNameJson => ({ value, lang, date: date ? d(date) : null });

describe("inEffect", () => {
  it("counts an undated name or link always, and a text-only date never", () => {
    expect(inEffect(null, year(1200), 50)).toBe(true);
    expect(inEffect(d(""), year(1200), 50)).toBe(true);
    expect(inEffect(d("the Prussian years"), year(1900), 50)).toBe(false);
  });

  it("reads a year-only date as the whole year", () => {
    expect(inEffect(d("1945"), year(1945), 50)).toBe(true);
    expect(inEffect(d("Dec 1945"), year(1945), 50)).toBe(true);
    expect(inEffect(d("1945"), year(1946), 50)).toBe(false);
  });

  it("keeps before/after/from/to open-ended, whatever the about range", () => {
    expect(inEffect(d("before 1945"), year(1700), 0)).toBe(true);
    expect(inEffect(d("before 1945"), year(1945), 0)).toBe(false);
    expect(inEffect(d("to 1945"), year(1945), 0)).toBe(true);
    expect(inEffect(d("after 1945"), year(1945), 0)).toBe(false);
    expect(inEffect(d("after 1945"), year(2026), 0)).toBe(true);
    expect(inEffect(d("from 1945"), year(1945), 0)).toBe(true);
    expect(inEffect(d("from 1945"), year(1944), 0)).toBe(false);
  });

  it("covers a span or range from its first to its last day", () => {
    expect(inEffect(d("from 1815 to 1945"), year(1815), 0)).toBe(true);
    expect(inEffect(d("from 1815 to 1945"), year(1945), 0)).toBe(true);
    expect(inEffect(d("from 1815 to 1945"), year(1946), 0)).toBe(false);
    expect(inEffect(d("between 1815 and 1945"), year(1900), 0)).toBe(true);
  });

  it("widens about and estimated dates by the about range", () => {
    expect(inEffect(d("about 1850"), year(1855), 5)).toBe(true);
    expect(inEffect(d("about 1850"), year(1856), 5)).toBe(false);
    expect(inEffect(d("about 1850"), year(1845), 5)).toBe(true);
    expect(inEffect(d("estimated 1850"), year(1854), 5)).toBe(true);
    expect(inEffect(d("about 1850"), year(1851), 0)).toBe(false);
  });

  it("matches when any part of a range of years overlaps", () => {
    expect(inEffect(d("before 1945"), yearsSpan(1940, 1950), 0)).toBe(true);
    expect(inEffect(d("from 1945"), yearsSpan(1900, 1944), 0)).toBe(false);
  });
});

describe("namesInRange", () => {
  const ohlau = [name("Ohlau", "before 1945", "de"), name("Oława", "from 1945", "pl")];

  it("picks the name at the end of the range, and lists the others", () => {
    expect(namesInRange(ohlau, year(1900), 50, "")).toEqual({ name: "Ohlau", others: [] });
    expect(namesInRange(ohlau, yearsSpan(1900, 1950), 50, "")).toEqual({ name: "Oława", others: ["Ohlau"] });
  });

  it("prefers the place format's language among names in effect then", () => {
    const names = [name("Breslau", "", "en"), name("Wrocław", "", "pl")];
    expect(namesInRange(names, year(1900), 50, "pl").name).toBe("Wrocław");
    expect(namesInRange(names, year(1900), 50, "de").name).toBe("Breslau");
  });

  it("falls back to the latest name in the range when none holds at its end", () => {
    const names = [name("Old", "from 1800 to 1850"), name("Newer", "from 1851 to 1900")];
    expect(namesInRange(names, yearsSpan(1820, 1950), 0, "")).toEqual({ name: "Newer", others: ["Old"] });
  });

  it("has no name when none is in effect", () => {
    expect(namesInRange([name("Nowa Huta", "from 1949")], year(1900), 50, "")).toEqual({ name: null, others: [] });
  });
});

describe("nodesAsOf", () => {
  let next = 0;
  const node = (handle: string, parents: { ref: string; date?: string }[] = []): PlaceNode => ({
    index: next++,
    handle,
    label: handle,
    type: null,
    coords: null,
    parents: parents.map((p) => ({ ref: p.ref, ...(p.date ? { date: d(p.date) } : {}) })),
  });
  const record = (names: PlaceNameJson[]): PlaceRecord => ({ name: names[0] ?? null, altNames: names.slice(1), type: -1, parents: [] });

  const nodes = [
    node("prussia"),
    node("poland"),
    node("ohlau", [{ ref: "prussia", date: "before 1945" }, { ref: "poland", date: "from 1945" }]),
    node("nowa", [{ ref: "poland" }]),
    node("krakow", [{ ref: "poland", date: "from 1950" }]),
    // An organizing link: dated 1 Jan 1 to keep it out of titles.
    node("harvard", [{ ref: "poland", date: "1 Jan 1" }]),
  ];
  const records = new Map<string, PlaceRecord>([
    ["prussia", record([name("Prussia")])],
    ["poland", record([name("Poland")])],
    ["ohlau", record([name("Ohlau", "before 1945"), name("Oława", "from 1945")])],
    ["nowa", record([name("Nowa Huta", "from 1949")])],
    ["krakow", record([name("Kraków")])],
    ["harvard", record([name("Harvard")])],
  ]);

  it("keeps only links in effect, and names each place as it was", () => {
    const { nodes: out } = nodesAsOf(prepareAsOf(nodes, records, 50), year(1900), "", "Gaps");
    const tree = buildPlaceTree(out, true);
    expect(tree.children.get("prussia")).toEqual(["ohlau"]);
    expect(tree.byHandle.get("ohlau")!.label).toBe("Ohlau");
  });

  it("shows a place under both enclosing places across a range, with both names", () => {
    const { nodes: out } = nodesAsOf(prepareAsOf(nodes, records, 50), yearsSpan(1900, 1950), "", "Gaps");
    const tree = buildPlaceTree(out, true);
    expect(tree.children.get("prussia")).toEqual(["ohlau"]);
    expect(tree.children.get("poland")).toContain("ohlau");
    const ohlau = out.find((n) => n.handle === "ohlau")!;
    expect([ohlau.label, ohlau.others]).toEqual(["Oława", ["Ohlau"]]);
  });

  it("gathers places with no name or no enclosing place then into the gaps folder", () => {
    const { nodes: out, gaps } = nodesAsOf(prepareAsOf(nodes, records, 50), year(1900), "", "Gaps");
    expect(gaps.get("nowa")).toEqual({ noName: true, noEnclosing: false });
    expect(gaps.get("krakow")).toEqual({ noName: false, noEnclosing: true });
    expect(gaps.has("prussia")).toBe(false); // not inside anything, ever
    const tree = buildPlaceTree(out, true);
    expect(tree.top).toContain(GAPS_HANDLE);
    expect(tree.children.get(GAPS_HANDLE)).toEqual(["krakow", "nowa"]);
    expect(tree.children.get("poland")).toContain("nowa"); // still in its place, too
    expect(tree.top).not.toContain("krakow");
  });

  it("keeps a place under an organizing link (dated year 1) at any date", () => {
    for (const window of [year(1900), yearsSpan(1900, 1950), year(2020)]) {
      const { nodes: out, gaps } = nodesAsOf(prepareAsOf(nodes, records, 50), window, "", "Gaps");
      expect(gaps.has("harvard")).toBe(false);
      expect(buildPlaceTree(out, true).children.get("poland")).toContain("harvard");
    }
  });

  it("adds no gaps folder when there are none", () => {
    const { nodes: out } = nodesAsOf(prepareAsOf(nodes.slice(0, 3), records, 50), year(1900), "", "Gaps");
    expect(out.some((n) => n.handle === GAPS_HANDLE)).toBe(false);
  });
});

describe("datedYears", () => {
  it("spans the years any name or link mentions", () => {
    const records: PlaceRecord[] = [
      { name: name("A", "before 1945"), altNames: [name("B", "from 1815 to 1820")], type: -1, parents: [] },
      { name: name("C"), altNames: [], type: -1, parents: [{ ref: "x", date: d("about 1742") }] },
    ];
    expect(datedYears(records)).toEqual([1742, 1945]);
    expect(datedYears([{ name: name("D"), altNames: [], type: -1, parents: [] }])).toBeNull();
  });

  it("leaves out organizing links' year-1 dates", () => {
    const records: PlaceRecord[] = [
      { name: name("Harvard"), altNames: [], type: -1, parents: [{ ref: "cambridge", date: d("1 Jan 1") }] },
      { name: name("A", "from 1815"), altNames: [], type: -1, parents: [] },
    ];
    expect(datedYears(records)).toEqual([1815, 1815]);
    expect(isOrganizingDate(d("1 Jan 1"))).toBe(true);
    expect(isOrganizingDate(d("1"))).toBe(true);
    expect(isOrganizingDate(d("before 1"))).toBe(true);
    expect(isOrganizingDate(d("2"))).toBe(false);
    expect(isOrganizingDate(d("from 1"))).toBe(false); // holds from then on
    expect(isOrganizingDate(null)).toBe(false);
  });
});
