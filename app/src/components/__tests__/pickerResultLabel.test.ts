import { describe, expect, it } from "vitest";
import { pickerResultLabel } from "../RefPickerField";

describe("pickerResultLabel for places", () => {
  it("uses the stored title when there is one", () => {
    expect(pickerResultLabel("place", { handle: "h", gramps_id: "P1", title: "Lindsay, Ontario", name_value: "Lindsay" })).toBe("[P1] Lindsay, Ontario");
  });

  it("falls back to the place's own name when the title is empty", () => {
    expect(pickerResultLabel("place", { handle: "h", gramps_id: "P17", title: "", name_value: "Lindsay" })).toBe("[P17] Lindsay");
    expect(pickerResultLabel("place", { handle: "h", gramps_id: "P17", title: "", name: { value: "Lindsay" } })).toBe("[P17] Lindsay");
    expect(pickerResultLabel("place", { handle: "h", gramps_id: "P17", title: "", name: '{"value": "Lindsay"}' })).toBe("[P17] Lindsay");
  });
});

describe("pickerResultLabel for people", () => {
  const birth = { dateval: [0, 0, 1820, false], modifier: 0, quality: 0 };
  const death = { dateval: [0, 0, 1870, false], modifier: 0, quality: 0 };
  const name = { first_name: "Peter", surname_list: [{ surname: "Brady", primary: true }] };

  it("adds birth and death years when the row has them", () => {
    expect(pickerResultLabel("person", { handle: "h", gramps_id: "I1", primary_name: name, birth_date: birth, death_date: death })).toContain("Peter (1820 – 1870)");
    expect(pickerResultLabel("person", { handle: "h", gramps_id: "I1", primary_name: name, birth_date: null, death_date: death })).toContain("(? – 1870)");
  });

  it("leaves them out when there are none", () => {
    expect(pickerResultLabel("person", { handle: "h", gramps_id: "I1", primary_name: name })).not.toContain("(");
  });
});
