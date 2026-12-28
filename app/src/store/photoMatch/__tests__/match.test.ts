import type { GrampsDate } from "@gramps-connect/gramps-date";
import { describe, expect, it } from "vitest";
import { aliveIn, dateSpan, genderFit, photoYears, rankPeople, weighFaces, yearSummary, type Candidate, type Span } from "../match";

const date = (year: number, more: Partial<GrampsDate> = {}): GrampsDate =>
  ({ modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, year, false], text: "", newyear: 0, ...more }) as GrampsDate;
const year = (y: number): Span => ({ min: y, max: y + 1 });
const person = (handle: string, birth: number | null, death: number | null, more: Partial<Candidate> = {}): Candidate => ({
  handle, name: handle, given: handle, gender: 2, birth: birth === null ? null : year(birth), death: death === null ? null : year(death),
  places: new Set(), kin: new Map([["anna", 1]]), ...more,
});
const order = (...args: Parameters<typeof rankPeople>) => rankPeople(...args).map((m) => m.person.handle);

describe("dateSpan", () => {
  it("covers what a date could mean", () => {
    expect(dateSpan(date(1921))).toEqual({ min: 1921, max: 1922 });
    expect(dateSpan(date(1921, { dateval: [4, 7, 1921, false] }))).toEqual({ min: 1921.5, max: 1921.5 });
    expect(dateSpan(date(1921, { modifier: 3 }))).toEqual({ min: 1916, max: 1927 });
    expect(dateSpan(date(1921, { modifier: 1 }))!.min).toBeLessThan(1900);
    expect(dateSpan(date(1921, { modifier: 2 }))!.max).toBeGreaterThan(1940);
    expect(dateSpan(date(1914, { modifier: 5, dateval: [0, 0, 1914, false, 0, 0, 1918, false] }))).toEqual({ min: 1914, max: 1919 });
  });
  it("is null for no date, and for words only", () => {
    expect(dateSpan(null)).toBeNull();
    expect(dateSpan(date(0))).toBeNull();
    expect(dateSpan(date(1921, { modifier: 6, text: "in the summer" }))).toBeNull();
  });
});

describe("family by marriage", () => {
  const karl = person("karl", 1890, 1970, { joined: new Map([["anna", year(1920)]]) });
  const tom = person("tom", 1890, 1970, { joined: new Map([["anna", null]]) });
  it("leaves out someone who hadn't married in yet", () => {
    expect(order([karl, tom], photoYears(year(1910), []))).toEqual(["tom"]);
    expect(order([karl, tom], photoYears(year(1921), []))).toEqual(["karl", "tom"]);
  });
  it("keeps them when the image is theirs too", () => {
    expect(order([{ ...karl, attached: true }], photoYears(year(1910), []))).toEqual(["karl"]);
  });
});

describe("an occasion", () => {
  const wedding = { handle: "w", type: "Marriage", date: date(1923), place: null, people: ["ida", "tom"] };
  const familyOf = (h: string) => new Set(h === "ida" ? ["max"] : []);
  const people = ["eva", "ida", "max", "tom"].map((h) => person(h, 1890, 1970));
  it("puts the couple first, then their families", () => {
    const found = rankPeople(people, photoYears(year(1923), []), { occasion: { events: [wedding], familyOf } });
    expect(found.map((m) => [m.person.handle, m.event?.handle ?? null])).toEqual([["ida", "w"], ["tom", "w"], ["max", null], ["eva", null]]);
  });
  it("says nothing about another year", () => {
    expect(order(people, photoYears(year(1940), []), { occasion: { events: [wedding], familyOf } })).toEqual(["eva", "ida", "max", "tom"]);
  });
  it("makes the years such events took place likelier", () => {
    const anna = person("anna", 1890, 1970);
    const around = [{ span: year(1923), weight: 1 }];
    expect(yearSummary(photoYears(null, [anna], new Map(), { around })).year).toBe(1923);
    // A date still counts for more.
    expect(photoYears(year(1950), [anna], new Map(), { around })).toEqual([{ year: 1950, weight: 1 }]);
  });
});

describe("gender", () => {
  const people = [person("kim", 1890, 1970), person("sam", 1890, 1970, { gender: 3 }), person("mary", 1890, 1970, { gender: 0 }), person("tom", 1890, 1970, { gender: 1 })];
  const years = photoYears(year(1921), []);
  it("rules out only the opposite, and puts sure matches first", () => {
    expect(order(people, years, { gender: "M" })).toEqual(["tom", "kim", "sam"]);
    expect(order(people, years, { gender: "F" })).toEqual(["mary", "kim", "sam"]);
    expect(genderFit(2, "M")).toBeLessThan(genderFit(1, "M"));
  });
  it("leaves everyone in when it's unknown", () => {
    expect(order(people, years, { gender: "U" })).toEqual(order(people, years));
    expect(order(people, years)).toHaveLength(4);
  });
});

describe("aliveIn", () => {
  it("knows the unborn and the dead", () => {
    const anna = person("a", 1890, 1950);
    expect(aliveIn(anna, 1880)).toBe(0);
    expect(aliveIn(anna, 1920)).toBe(1);
    expect(aliveIn(anna, 1960)).toBe(0);
  });
  it("doesn't keep someone with no death date alive for ever", () => {
    expect(aliveIn(person("a", 1850, null), 1920)).toBe(1);
    expect(aliveIn(person("a", 1850, null), 1980)).toBe(0);
  });
  it("leaves someone with no dates possible", () => {
    expect(aliveIn(person("a", null, null), 1920)).toBeGreaterThan(0);
    expect(aliveIn(person("a", null, 1900), 1920)).toBe(0);
  });
});

describe("photoYears", () => {
  it("uses the photo's date", () => {
    expect(photoYears(year(1921), [])).toEqual([{ year: 1921, weight: 1 }]);
  });
  it("without one, keeps to when everyone marked was alive", () => {
    const years = photoYears(null, [person("a", 1890, 1930), person("b", 1920, 1980)]);
    expect(years[0].year).toBe(1920);
    expect(years[years.length - 1].year).toBe(1930);
  });
  it("narrows by the ages typed for them", () => {
    const years = photoYears(null, [person("a", 1890, 1970)], new Map([["a", { min: 30, max: 30 }]]));
    expect(yearSummary(years).year).toBe(1920);
    expect(yearSummary(years).width).toBeLessThan(10);
  });
  it("gives up a date the people contradict, such as the day it was scanned", () => {
    const years = photoYears(year(2015), [person("a", 1890, 1930)]);
    expect(years[years.length - 1].year).toBeLessThanOrEqual(1930);
  });
  it("keeps to a date someone typed, whatever the people say", () => {
    expect(photoYears(year(1950), [person("a", 1890, 1930)], new Map(), { sure: true })).toEqual([{ year: 1950, weight: 1 }]);
  });
  it("allows a painting from before there were photos", () => {
    const years = photoYears(null, [person("a", 1700, 1760)]);
    expect([years[0].year, years[years.length - 1].year]).toEqual([1700, 1760]);
  });
  it("still answers when the people contradict each other", () => {
    expect(photoYears(null, [person("a", 1800, 1850), person("b", 1900, 1950)]).length).toBeGreaterThan(0);
  });
});

describe("weighFaces", () => {
  const mother = person("anna", 1890, 1970);
  const children = [person("tom", 1915, 1990), person("max", 1918, 1990)];
  const ever = photoYears(null, [mother]);
  const six = { age: { min: 6, max: 6 } };
  it("dates the photo by the faces nobody has named yet", () => {
    const one = weighFaces(children, ever, [{ age: { min: 3, max: 3 }, gender: "U" }]);
    const both = weighFaces(children, ever, [{ age: { min: 3, max: 3 }, gender: "U" }, { ...six, gender: "U" }]);
    expect(Math.abs(yearSummary(both.years).year - 1921)).toBeLessThanOrEqual(1);
    expect(yearSummary(both.years).width).toBeLessThanOrEqual(yearSummary(one.years).width);
  });
  it("tells two children apart by their ages together", () => {
    const { years, free } = weighFaces(children, ever, [{ age: { min: 3, max: 3 }, gender: "U" }]);
    const [first, second] = rankPeople(children, years, { ...six, free });
    expect(first.person.handle).toBe("tom");
    expect(first.score).toBeGreaterThan(2 * second.score);
    // On its own, six says nothing about which.
    const alone = rankPeople(children, ever, six);
    expect(Math.abs(alone[0].score - alone[1].score)).toBeLessThan(0.1 * alone[0].score);
  });
  it("makes someone who suits another face better less likely here", () => {
    const people = [person("mary", 1890, 1970, { gender: 0 }), person("kim", 1890, 1970)];
    const in1921 = photoYears(year(1921), []);
    const { years, free } = weighFaces(people, in1921, [{ age: null, gender: "F" }]);
    expect(order(people, in1921)).toEqual(["kim", "mary"]);
    expect(free(people[0], 1921)).toBeLessThan(free(people[1], 1921));
    expect(order(people, years, { free })).toEqual(["kim", "mary"]);
  });
  it("doesn't take her children for her own brothers and sisters, of whom few are known", () => {
    const uncles = [person("otto", 1893, 1960), person("paul", 1896, 1960)];
    const family = [...uncles, ...children, person("eva", 1921, 1990), person("ida", 1924, 1990)];
    const faces = [11, 8, 5, 2].map((a) => ({ age: { min: a - 1, max: a + 1 }, gender: "U" as const }));
    expect(Math.abs(yearSummary(weighFaces(family, ever, faces).years).year - 1926)).toBeLessThanOrEqual(3);
  });
  it("changes nothing for faces nothing was said about", () => {
    const { years, free } = weighFaces(children, ever, [{ age: null, gender: "U" }]);
    expect(years).toBe(ever);
    expect(free(children[0], 1921)).toBe(1);
  });
  it("still answers when nobody suits a face", () => {
    const { years } = weighFaces(children, photoYears(year(1921), []), [{ age: { min: 90, max: 95 }, gender: "U" }]);
    expect(years).toEqual([{ year: 1921, weight: 1 }]);
  });
});

describe("rankPeople", () => {
  const in1921 = photoYears(year(1921), []);
  it("leaves out the unborn and the dead", () => {
    expect(order([person("dead", 1850, 1910), person("sister", 1895, 1960), person("unborn", 1930, null)], in1921)).toEqual(["sister"]);
  });
  it("puts nearer relatives first, and relatives of two marked people before those of one", () => {
    const cousin = person("cousin", 1895, null, { kin: new Map([["anna", 0.15]]) });
    const both = person("both", 1895, null, { kin: new Map([["anna", 1], ["karl", 1]]) });
    expect(order([cousin, person("sister", 1895, null), both], in1921)).toEqual(["both", "sister", "cousin"]);
  });
  it("goes by a typed age", () => {
    const people = [person("mother", 1865, 1940), person("child", 1915, null)];
    expect(order(people, in1921, { age: { min: 2, max: 12 } })).toEqual(["child"]);
    expect(order(people, in1921, { age: { min: 50, max: 59 } })).toEqual(["mother"]);
  });
  it("keeps someone with no birth date, after those whose dates fit", () => {
    expect(order([person("undated", null, null), person("sister", 1895, null)], in1921)).toEqual(["sister", "undated"]);
  });
  it("starts with whoever has the photo", () => {
    expect(order([person("sister", 1895, null), person("owner", 1890, null, { attached: true, kin: new Map() })], in1921)[0]).toBe("owner");
  });
  it("favors people from the photo's place, and says which", () => {
    const [first] = rankPeople([person("a", 1895, null), person("b", 1895, null, { places: new Set(["ohio"]) })], in1921, { places: ["ohio"] });
    expect([first.person.handle, first.place]).toEqual(["b", "ohio"]);
  });
});

describe("estimated dates", () => {
  const guess = (min: number, max: number): Span => ({ min, max, estimated: true });
  const about = (handle: string, birth: Span | null, death: Span | null = null) => ({ ...person(handle, null, null), birth, death });
  const in1921 = photoYears(year(1921), []);
  it("put a recorded date first, then an estimate that fits, then one that doesn't", () => {
    const people = [about("later", guess(1930, 1960)), about("likely", guess(1880, 1910)), person("sister", 1895, null)];
    expect(order(people, in1921)).toEqual(["sister", "likely", "later"]);
  });
  it("don't crowd out a baby born about the year of the photo", () => {
    const years = photoYears({ min: 1912, max: 1923 }, []);
    const siblings = ["a", "b", "c"].map((h) => about(h, guess(1868, 1910)));
    expect(order([...siblings, person("mildred", 1917, null)], years)[0]).toBe("mildred");
  });
  it("tell people without a birth date apart by a typed age", () => {
    const people = [about("aunt", guess(1850, 1880)), about("niece", guess(1905, 1920))];
    expect(order(people, in1921, { age: { min: 5, max: 10 } })[0]).toBe("niece");
    expect(order(people, in1921, { age: { min: 50, max: 60 } })[0]).toBe("aunt");
  });
  it("aren't marked down twice for births after the photo", () => {
    // If they're in it at all, they were under 8.
    const in1950 = photoYears(year(1950), []);
    expect(order([about("daughter", guess(1943, 1996))], in1950, { age: { min: 0, max: 8 } })).toEqual(["daughter"]);
  });
  it("of a death say nothing between their ends", () => {
    const anna = { birth: year(1850), death: guess(1875, 1960) };
    expect(aliveIn(anna, 1917)).toBe(aliveIn({ ...anna, death: null }, 1917));
    // Known to be alive at 85.
    expect(aliveIn({ ...anna, death: guess(1935, 1960) }, 1934)).toBe(1);
    expect(aliveIn({ birth: guess(1840, 1870), death: guess(1875, 1890) }, 1900)).toBeLessThan(0.1);
  });
  it("never overrule a recorded death", () => {
    expect(aliveIn({ birth: guess(1840, 1870), death: year(1900) }, 1921)).toBe(0);
  });
});
