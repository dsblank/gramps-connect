import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchPage, filters } = vi.hoisted(() => ({ fetchPage: vi.fn(), filters: [] as any[] }));
vi.mock("../api", async (original) => ({ ...(await original<typeof import("../api")>()), fetchPage }));
vi.mock("../chartFilters", () => ({ loadChartFilters: async () => filters }));

import { TABLE_VIEWS, cellsForColumns, fetchArticleTable, privacyPaths, publicTable, tableColumns, tableNote } from "../articleTables";
import { TableCodeError, parseTableCode, writeTableCode } from "../tableCode";
import { customColumnConfig } from "../columnSettings";
import { toSelectEntry } from "../sql";
import { EVENT_VIEW, FAMILY_VIEW, PERSON_VIEW, type ColumnConfig } from "../views";

const column = (key: string) => tableColumns(PERSON_VIEW).find((c) => c.key === key)!;
const custom = (expr: string) => customColumnConfig({ id: "goql_x", expr });

/** Answers each privacy flag from the item's own `private` list of paths. */
function answer(items: (Record<string, unknown> & { priv?: string[] })[], total = items.length, privateTotal = 0) {
  fetchPage.mockImplementation(async (_v: unknown, _t: string, _a: unknown, _c: boolean, where: string, _o: unknown, _l: number, columns: ColumnConfig[]) => {
    if (!columns.length) {
      expect(where).toBe("(gender == 0) and private == True");
      return { page: { items: [], next_after: null }, totalCount: privateTotal };
    }
    const flags = columns.filter((c) => c.key.startsWith("priv_")).map((c) => [c.key, toSelectEntry(c).split(" as ")[0]] as const);
    return {
      page: { items: items.map(({ priv = [], ...item }) => ({ ...item, ...Object.fromEntries(flags.map(([key, path]) => [key, priv.includes(path)])) })), next_after: null },
      totalCount: total,
    };
  });
}

beforeEach(() => {
  fetchPage.mockReset();
  filters.splice(0, filters.length, { id: "own", handle: "M1", name: "Own", whereExpr: "gender == 0", error: null }, { id: "bad", name: "Bad", whereExpr: null, error: "a rule is missing" });
});

const person = (handle: string, name: string, priv?: string[]) => ({
  handle, gramps_id: handle, primary_name: { _class: "Name", first_name: name, surname_list: [] },
  birth_date: { _class: "Date", calendar: 0, modifier: 0, quality: 0, dateval: [0, 0, 1850, false], text: "", sortval: 1, newyear: 0 }, priv,
});

const table = (row: string, rows = 5, call = 'saved_filter("own"), ') => fetchArticleTable("tok", `for p in people(${call}limit=${rows}):\n    row(${row})`);

describe("fetchArticleTable", () => {
  it("shows each value as the list does, and links the record", async () => {
    answer([person("I1", "Anna")]);
    const found = await table('p.birth.date, p, column("Gramps ID")');
    expect(found.columns).toEqual(["Birth", "Name", "Gramps ID"]);
    expect(found.linked).toEqual([1]);
    expect(found.rows[0].cells.map((c) => c.text)).toEqual(["1850", expect.stringContaining("Anna"), "I1"]);
    expect(tableNote(found)).toBe("");
    expect(fetchPage.mock.calls[0][6]).toBe(5);
  });

  it("takes titles, a condition and an order from the code", async () => {
    answer([person("I1", "Anna")]);
    const found = await fetchArticleTable("tok", 'set_column_titles("Who")\nfor p in people("surname == \'X\'", order="-change"): row(p.gramps_id, p.surname)');
    expect(found.columns).toEqual(["Who", "surname"]);
    expect(found.linked).toEqual([0]);
    expect(fetchPage.mock.calls[0].slice(4, 7)).toEqual(["surname == 'X'", [{ column: "change", direction: "desc" }], 50]);
  });

  it("knows what is private, and leaves it and its count out", async () => {
    answer([person("I1", "Anna", ["birth.private"]), person("I2", "Karl", ["private"])], 10, 4);
    const found = await table("p, p.birth.date", 2);
    expect(tableNote(found)).toBe("showing the first 2 of 10");
    const open = publicTable(found);
    expect(open.rows.map((r) => r.cells.map((c) => c.text))).toEqual([[expect.stringContaining("Anna"), ""]]);
    expect(tableNote(open)).toBe("showing the first 1 of 6");
  });

  it("says what is wrong", async () => {
    await expect(table("p", 5, 'saved_filter("Gone"), ')).rejects.toThrow('no saved filter named "Gone"');
    await expect(table("p", 5, 'saved_filter("Bad"), ')).rejects.toThrow("a rule is missing");
    await expect(table('column("Nope")')).rejects.toThrow("Nope");
    await expect(table("q")).rejects.toThrow(TableCodeError);
  });

  it("writes the picked columns so that they read back as the same ones", async () => {
    answer([person("I1", "Anna")]);
    const cells = cellsForColumns(PERSON_VIEW, ["primary_name", "birth_date", "gone"]);
    expect(cells).toEqual([{ kind: "record" }, { kind: "expr", expr: "birth.date" }]);
    const found = await fetchArticleTable("tok", writeTableCode("person", "Own", cells, 3));
    expect(found.columns).toEqual(["Name", "Birth"]);
    for (const view of TABLE_VIEWS) {
      const keys = tableColumns(view).map((c) => c.key);
      expect(cellsForColumns(view, keys), view.key).toHaveLength(keys.length);
      expect(() => parseTableCode(writeTableCode(view.key, "x", cellsForColumns(view, keys), 3)), view.key).not.toThrow();
    }
  });
});

describe("privacyPaths", () => {
  it("covers each record and part on the way to the value", () => {
    expect(privacyPaths("Person", column("birth_date"))).toEqual(["birth.private"]);
    expect(privacyPaths("Person", custom("birth.place.title"))).toEqual(["birth.private", "birth.place.private"]);
    expect(privacyPaths("Person", custom("attribute_list[0].value"))).toEqual(["attribute_list[0].private"]);
    expect(privacyPaths("Person", column("gramps_id"))).toEqual([]);
    expect(privacyPaths("Person", custom("len(citations)"))).toEqual([]);
    expect(privacyPaths("Person", custom("[a.value for a in attribute_list][0]"))).toBeNull();
    const of = (view: typeof FAMILY_VIEW, key: string) => view.columns.find((c) => c.key === key)!;
    expect(privacyPaths("Family", of(FAMILY_VIEW, "father_name"))?.[0]).toBe("father.private");
    expect(privacyPaths("Event", of(EVENT_VIEW, "place_title"))).toEqual(["place.private"]);
  });
});
