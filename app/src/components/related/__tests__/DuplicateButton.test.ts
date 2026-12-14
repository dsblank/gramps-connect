import { describe, expect, it } from "vitest";
import { duplicateData } from "../DuplicateButton";

describe("duplicateData", () => {
  it("drops the record's identity but keeps its content and links", () => {
    const source = {
      _class: "Source", handle: "h1", gramps_id: "S0001", change: 1700000000,
      title: "Baptisms 1700-1750", author: "St. Mary's",
      reporef_list: [{ _class: "RepoRef", ref: "r1", call_number: "KB 12" }],
      note_list: ["n1"], tag_list: ["t1"],
    };
    const copy = duplicateData("source", source);
    expect(copy).toEqual({
      _class: "Source", title: "Baptisms 1700-1750", author: "St. Mary's",
      reporef_list: [{ _class: "RepoRef", ref: "r1", call_number: "KB 12" }],
      note_list: ["n1"], tag_list: ["t1"],
    });
    // A deep copy: editing the new record's call number can't reach back.
    (copy.reporef_list as { call_number: string }[])[0].call_number = "KB 13";
    expect(source.reporef_list[0].call_number).toBe("KB 12");
    expect(source.handle).toBe("h1");
  });

  it("starts a citation's notes and media empty but keeps the rest", () => {
    const citation = {
      _class: "Citation", handle: "h2", gramps_id: "C0001", change: 1700000000,
      source_handle: "s1", page: "p. 12", confidence: 3,
      date: { _class: "Date", dateval: [0, 0, 1720, false] },
      note_list: ["n1"], media_list: [{ _class: "MediaRef", ref: "m1" }],
      attribute_list: [{ _class: "SrcAttribute", type: "Entry", value: "41" }],
      tag_list: ["t1"],
    };
    expect(duplicateData("citation", citation)).toEqual({
      _class: "Citation", source_handle: "s1", page: "p. 12", confidence: 3,
      date: { _class: "Date", dateval: [0, 0, 1720, false] },
      note_list: [], media_list: [],
      attribute_list: [{ _class: "SrcAttribute", type: "Entry", value: "41" }],
      tag_list: ["t1"],
    });
    expect(citation.note_list).toEqual(["n1"]);
  });
});
