import { describe, expect, it } from "vitest";
import { draftHasChanges, type DraftEntry } from "../draftStack";

function draft(over: Partial<DraftEntry>): DraftEntry {
  return {
    handle: "h1", type: "citation", mode: "new", status: "ready", data: { _class: "Citation", handle: "h1" },
    active: true, extraCreate: [], extraUpdate: [], session: 0, ...over,
  } as DraftEntry;
}

describe("draftHasChanges", () => {
  it("a new record left blank has none, even with empty fields an editor added", () => {
    const d = draft({ data: { _class: "Citation", handle: "h1", page: "", attribute_list: [], date: null } });
    expect(draftHasChanges([d], "h1")).toBe(false);
  });

  it("a new record with something typed, or pasted, has changes", () => {
    expect(draftHasChanges([draft({ data: { _class: "Citation", handle: "h1", page: "12" } })], "h1")).toBe(true);
  });

  it("a blank new person, as the editor opens it, has none", () => {
    const d = draft({
      type: "person",
      data: { _class: "Person", handle: "h1", gender: 2, primary_name: { _class: "Name", first_name: "", surname_list: [{ _class: "Surname", surname: "" }] } },
    });
    expect(draftHasChanges([d], "h1")).toBe(false);
  });

  it("an edit compares with the record as loaded, whatever the key order", () => {
    const loaded = { _class: "Citation", handle: "h1", page: "12", confidence: 2 };
    const same = draft({ mode: "edit", originalData: loaded, data: { confidence: 2, page: "12", handle: "h1", _class: "Citation" } });
    expect(draftHasChanges([same], "h1")).toBe(false);
    const edited = draft({ mode: "edit", originalData: loaded, data: { ...loaded, page: "13" } });
    expect(draftHasChanges([edited], "h1")).toBe(true);
  });

  it("an edit still loading has nothing to lose", () => {
    expect(draftHasChanges([draft({ mode: "edit", status: "loading", data: {} })], "h1")).toBe(false);
  });

  it("counts changes in a draft opened from it", () => {
    const loaded = { _class: "Citation", handle: "h1", source_handle: "s1" };
    const parent = draft({ mode: "edit", originalData: loaded, data: loaded });
    const child = draft({ handle: "s1", type: "source", mode: "edit", originalData: { _class: "Source", handle: "s1", title: "A" }, data: { _class: "Source", handle: "s1", title: "B" }, openedFrom: { handle: "h1", field: "source_handle" } });
    expect(draftHasChanges([parent, child], "h1")).toBe(true);
    expect(draftHasChanges([parent, { ...child, active: false }], "h1")).toBe(false);
  });

  it("counts extra records waiting to be saved", () => {
    expect(draftHasChanges([draft({ extraCreate: [{ _class: "Repository" }] })], "h1")).toBe(true);
  });
});

describe("draftHasChanges, linked records", () => {
  it("an unchanged birth event the person editor lists to update isn't a change", () => {
    const ev = { _class: "Event", handle: "e1", type: "Birth", date: { _class: "Date", text: "1895" } };
    const unchanged = draft({ extraUpdate: [{ type: "event", handle: "e1", data: { ...ev }, originalData: ev }] });
    expect(draftHasChanges([unchanged], "h1")).toBe(false);
    const changed = draft({ extraUpdate: [{ type: "event", handle: "e1", data: { ...ev, date: { _class: "Date", text: "1896" } }, originalData: ev }] });
    expect(draftHasChanges([changed], "h1")).toBe(true);
  });
});
