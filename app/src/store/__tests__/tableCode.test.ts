import { describe, expect, it } from "vitest";
import { TABLE_EXAMPLE, TableCodeError, parseTableCode, writeTableCode } from "../tableCode";

describe("parseTableCode", () => {
  it("reads what the Insert menu writes, whatever the filter is called", () => {
    for (const name of ["Born in Dornbach", 'The "old" ones: a, b) # 1', "It's \\ here"]) {
      const cells = [{ kind: "record" as const }, { kind: "expr" as const, expr: "birth.date" }, { kind: "column" as const, name: "Grand, children" }];
      expect(parseTableCode(writeTableCode("person", name, cells, 10))).toEqual({ view: "person", filter: name, order: [], rows: 10, titles: null, cells });
    }
    expect(parseTableCode(TABLE_EXAMPLE).view).toBe("person");
  });

  it("reads hand-written code: titles, a condition, order, comments, several lines", () => {
    expect(parseTableCode(`
# Everyone called Smith
set_column_titles('Who', "Born: when")
for p in people(
    where="surname == 'Smith'",   # GOQL
    order=["surname", "-birth.date.sortval"], limit=None,
):
    row(p, len(p.families), [a.value for a in p.attribute_list if a.type == 'p.x'][0],
        p.birth.place.title)
`)).toEqual({
      view: "person", where: "surname == 'Smith'", rows: 500, titles: ["Who", "Born: when"],
      order: [{ column: "surname", direction: "asc" }, { column: "birth.date.sortval", direction: "desc" }],
      cells: [
        { kind: "record" }, { kind: "expr", expr: "len(families)" },
        { kind: "expr", expr: "[a.value for a in attribute_list if a.type == 'p.x'][0]" }, { kind: "expr", expr: "birth.place.title" },
      ],
    });
    expect(parseTableCode("for f in families(): row(f)")).toMatchObject({ view: "family", rows: 50, cells: [{ kind: "record" }] });
    expect(parseTableCode('for e in events("type == \'Birth\'", limit=9999): row(e.date)')).toMatchObject({ where: "type == 'Birth'", rows: 500 });
  });

  it("refuses anything else, saying where", () => {
    const bad: [string, string][] = [
      ["", ""],
      ["import os", "import os"],
      ["for p in persons(): row(p)", "persons"],
      ["for p in people(): print(p)", "print(p)"],
      ["for p in people():\n  row(p)\n  row(p)", "row(p)"],
      ["for p in people(depth=3): row(p)", "depth=3"],
      ["for p in people(limit=x): row(p)", "limit=x"],
      ["for p in people(surname == 'x'): row(p)", "surname == 'x'"],
      ["for p in people(): row(q.name)", "q.name"],
      ["for p in people(): row(str(p))", "str(p)"],
      ["for p in people(): row()", "row()"],
    ];
    for (const [code, where] of bad) {
      expect(() => parseTableCode(code), code).toThrow(TableCodeError);
      expect(() => parseTableCode(code), code).toThrow(where);
    }
  });
});
