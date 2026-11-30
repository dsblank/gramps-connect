import { describe, expect, it } from "vitest";
import { applyChanges, ChangeBuilder } from "../board/changes";
import { GAP_FILLS } from "../board/links";
import { blank, GENDER, isType, type GrampsRecord, type Records } from "../board/records";
import { whatsMissing } from "../board/view";

const person = (handle: string, gender: number, extra: Record<string, unknown> = {}) =>
  blank<GrampsRecord>("Person", { handle, gramps_id: handle, gender, ...extra });

function fill(records: Records, what: string, holder: string): { records: Records; made: string } {
  const b = new ChangeBuilder(records);
  const made = GAP_FILLS[what].build(b, holder);
  return { records: applyChanges(records, [b.change("x")]), made };
}

describe("filling a What's next? gap", () => {
  const start = (): Records => ({
    anna: person("anna", GENDER.FEMALE, {
      primary_name: blank("Name", { first_name: "Anna", surname_list: [blank("Surname", { surname: "Miller" })] }),
    }),
    F1: blank<GrampsRecord>("Family", { handle: "F1", gramps_id: "F1", father_handle: "john", mother_handle: null }),
    john: person("john", GENDER.MALE, { family_list: ["F1"] }),
  });

  it("adds a birth that's the person's own", () => {
    const { records, made } = fill(start(), "birth", "anna");
    expect(isType(records[made].type, "EventType", "BIRTH")).toBe(true);
    expect(records.anna.birth_ref_index).toBe(0);
    expect(whatsMissing(records.anna, records)).not.toContain("birth");
  });

  it("adds the parents' family, with the person as its child", () => {
    const { records, made } = fill(start(), "parents", "anna");
    expect(records[made]._class).toBe("Family");
    expect(records.anna.parent_family_list).toEqual([made]);
    expect(whatsMissing(records.anna, records)).not.toContain("parents");
  });

  it("adds the other partner to a one-parent family", () => {
    const { records, made } = fill(start(), "other partner", "F1");
    expect(records.F1.mother_handle).toBe(made);
    expect(records[made].family_list).toEqual(["F1"]);
    expect(whatsMissing(records.F1, records)).not.toContain("other partner");
  });

  it("adds a family's marriage", () => {
    const { records, made } = fill(start(), "marriage", "F1");
    expect(isType(records[made].type, "EventType", "MARRIAGE")).toBe(true);
    expect((records.F1.event_ref_list as { ref: string }[]).map((r) => r.ref)).toEqual([made]);
  });
});
