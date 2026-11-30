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
