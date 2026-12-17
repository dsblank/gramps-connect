import { describe, expect, it } from "vitest";
import { buildSimpleSearchExpr, grampsTypeSearch, matchesWholeWords, prefixSearchExpr } from "../simpleSearch";

describe("buildSimpleSearchExpr", () => {
  it("returns null for empty or 1-character input", () => {
    const build = buildSimpleSearchExpr(["gramps_id", "title"]);
    expect(build("")).toBeNull();
    expect(build(" a ")).toBeNull();
  });

  it("ORs a like() clause per field", () => {
    const build = buildSimpleSearchExpr(["gramps_id", "title"]);
    expect(build("Chicago")).toBe("like(gramps_id, '%Chicago%') or like(title, '%Chicago%')");
  });

  it("supports a relationship-hop field path", () => {
    const build = buildSimpleSearchExpr(["father.surname"]);
    expect(build("Smith")).toBe("like(father.surname, '%Smith%')");
  });

  it("escapes quotes, so O'Brien is still found, and drops backslashes", () => {
    const build = buildSimpleSearchExpr(["name"]);
    expect(build("O'Brien\\")).toBe("like(name, '%O\\'Brien%')");
    expect(build('say "hi"')).toBe("like(name, '%say \\\"hi\\\"%')");
  });

  // F8 (discussion #4) made this prefix-only for an index-backed scan;
  // reverted (gramps-web-api session 2026-08-31) once benchmarking against
  // the 100k-row bench fixtures showed prefix vs. infix cost was within
  // noise on every field these builders actually target -- see
  // simpleSearch.ts's own doc comment for the numbers. A contains-match
  // finding a field's *middle*, not just its start, was the whole point of
  // reverting, so this now asserts the opposite of the old rule.
  it("is a contains-match, not prefix-only", () => {
    const build = buildSimpleSearchExpr(["title"]);
    expect(build("hicag")).toBe("like(title, '%hicag%')");
  });
});

describe("prefixSearchExpr", () => {
  it("rewrites a term holding an escaped quote", () => {
    expect(prefixSearchExpr("like(surname, '%O\\'Neil%')")).toBe("like(surname, 'O\\'Neil%')");
  });

  it("rewrites every contains-match to a prefix match", () => {
    const full = buildSimpleSearchExpr(["gramps_id", "title", "name.value"])("USA");
    expect(prefixSearchExpr(full)).toBe(
      "like(gramps_id, 'USA%') or like(title, 'USA%') or like(name.value, 'USA%')"
    );
  });

  it("keeps any other clauses a picker wraps around the search", () => {
    expect(prefixSearchExpr("(like(desc, '%map%')) and mime == 'image/png'")).toBe(
      "(like(desc, 'map%')) and mime == 'image/png'"
    );
  });

  it("is null when there's nothing to rewrite", () => {
    expect(prefixSearchExpr(null)).toBeNull();
    expect(prefixSearchExpr("mime == 'image/png'")).toBeNull();
    expect(prefixSearchExpr("like(title, 'USA%')")).toBeNull();
  });
});

describe("matchesWholeWords", () => {
  it("matches whole words in order, in any case", () => {
    expect(matchesWholeWords("Census", "census")).toBe(true);
    expect(matchesWholeWords("Marriage Banns", "marriage")).toBe(true);
    expect(matchesWholeWords("Marriage Banns", "Marriage  banns")).toBe(true);
    expect(matchesWholeWords("Military Service", "service")).toBe(true);
  });

  it("doesn't match part of a word, words out of order, or nothing", () => {
    expect(matchesWholeWords("Married", "mar")).toBe(false);
    expect(matchesWholeWords("Stillbirth", "birth")).toBe(false);
    expect(matchesWholeWords("Marriage Banns", "banns marriage")).toBe(false);
    expect(matchesWholeWords("Census", "  ")).toBe(false);
  });
});

describe("grampsTypeSearch", () => {
  const names = { Unknown: -1, Custom: 0, Marriage: 1, "Marriage Banns": 5, Census: 21, Birth: 12 };
  const search = grampsTypeSearch("type", names, (name) => (name === "Census" ? "Volkszählung" : name));

  it("names the standard types the text names in whole words, by their English name", () => {
    expect(search("marriage")).toEqual(["type in ['Marriage', 'Marriage Banns']", "like(type.string, 'marriage')"]);
    expect(search("Volkszählung")[0]).toBe("type in ['Census']");
  });

  it("only looks for a custom type when no standard one matches part of a word", () => {
    expect(search("mar")).toEqual(["like(type.string, 'mar')"]);
    expect(search("custom")).toEqual(["like(type.string, 'custom')"]);
  });

  it("ORs in with a list's own fields, escaping quotes", () => {
    const build = buildSimpleSearchExpr(["description"], search);
    expect(build("census")).toBe("like(description, '%census%') or type in ['Census'] or like(type.string, 'census')");
    expect(build("o'neil")).toBe("like(description, '%o\\'neil%') or like(type.string, 'o\\'neil')");
  });

  it("leaves the type clauses alone when a picker turns contains into starts-with", () => {
    const expr = buildSimpleSearchExpr(["description"], search)("census");
    expect(prefixSearchExpr(expr)).toBe("like(description, 'census%') or type in ['Census'] or like(type.string, 'census')");
  });
});

describe("mediaTypeSearch", () => {
  it("finds each Type the Media list shows by the test that gives it", async () => {
    const { mediaTypeSearch } = await import("../views");
    expect(mediaTypeSearch("image")).toEqual([
      "(len([t for t in tags if t.name in ['Gramplet', 'Custom Rule', 'Saved Filter', 'List Column']]) == 0 and like(mime, 'image/%'))",
    ]);
    expect(mediaTypeSearch("gramplet")).toEqual(["(len([t for t in tags if t.name == 'Gramplet']) > 0)"]);
    expect(mediaTypeSearch("map")).toHaveLength(2); // Map overlay, Map file
    expect(mediaTypeSearch("ima")).toEqual([]);
  });
});
