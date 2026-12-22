import { describe, expect, it } from "vitest";
import { emptyCaseFile, type CaseCard, type CaseFile } from "../board/caseFile";
import { blank, grampsType, type GrampsClass, type GrampsRecord, type Records } from "../board/records";
import { caseWriteUp, writeUpCitations, writeUpHtml, writeUpText, WRITE_UP_NOTE_TYPE } from "../board/writeUp";

const rec = (cls: GrampsClass, handle: string, fields: Record<string, unknown> = {}) =>
  blank(cls, { handle, gramps_id: handle, ...fields }) as unknown as GrampsRecord;
const date = (y: number, m = 0, d = 0) => ({ ...blank("Date"), dateval: [d, m, y, false], sortval: y * 400 + m * 31 + d });
const card = (handle: string, cls: GrampsClass): CaseCard => ({ handle, class: cls, gramps_id: handle, label: "", seenChange: 0, x: 0, y: 0, size: "compact" });
const name = (first: string, surname: string) => ({ ...blank("Name"), first_name: first, surname_list: [{ ...blank("Surname"), surname, primary: true }] });

function board(): { file: CaseFile; records: Records } {
  const records: Records = {
    ruth: rec("Person", "ruth", {
      primary_name: name("Ruth", "Carter"),
      event_ref_list: [{ ...blank("EventRef"), ref: "birth", role: grampsType("EventRoleType", "PRIMARY") }, { ...blank("EventRef"), ref: "census", role: grampsType("EventRoleType", "PRIMARY") }],
      birth_ref_index: 0,
    }),
    birth: rec("Event", "birth", { type: grampsType("EventType", "BIRTH"), date: date(1850, 3, 3), place: "town", citation_list: ["c1", "c2"] }),
    census: rec("Event", "census", { type: grampsType("EventType", "CENSUS"), date: date(1860), citation_list: ["c1"] }),
    town: rec("Place", "town", { name: { ...blank("PlaceName"), value: "Springfield" } }),
    c1: rec("Citation", "c1", { page: "p. 14" }),
    c2: rec("Citation", "c2", { page: "folio 3" }),
  };
  const file: CaseFile = {
    ...emptyCaseFile("Ruth's parents", "me"),
    question: "Who were Ruth Carter's parents?",
    status: "closed",
    conclusion: "Tom and Ann.\n\nThe census names them.",
    cards: [card("census", "Event"), card("ruth", "Person"), card("c1", "Citation")],
    stickies: [{ id: "s1", text: "Check the\nparish book", x: 0, y: 0, about: ["ruth"] }, { id: "s2", text: "  ", x: 0, y: 0 }],
  };
  return { file, records };
}

const lines = (h: string) => [[{ text: `Cited ${h}` }]];

describe("caseWriteUp", () => {
  it("writes the case, its facts in date order, and endnotes for pinned citations", () => {
    const { file, records } = board();
    const text = writeUpText(caseWriteUp({ file, records, citationLines: lines, allCitations: false }));
    expect(text).toBe(
      [
        "Ruth's parents",
        "",
        "Who were Ruth Carter's parents?",
        "",
        "Status: Closed",
        "",
        "Conclusion",
        "",
        "Tom and Ann.",
        "",
        "The census names them.",
        "",
        "Who's involved",
        "",
        "- Ruth Carter (b. 1850)",
        "",
        "What happened",
        "",
        "- Birth of Ruth, 1850-03-03, Springfield.[1]",
        "- Census of Ruth, 1860.[1]",
        "",
        "Evidence",
        "",
        "- p. 14[1]",
        "",
        "Research notes",
        "",
        "- Check the parish book (about Ruth Carter)",
        "",
        "Notes",
        "",
        "1. Cited c1",
        "",
      ].join("\n"),
    );
  });

  it("adds endnotes for citations not pinned when asked", () => {
    const { file, records } = board();
    const blocks = caseWriteUp({ file, records, citationLines: lines, allCitations: true });
    const text = writeUpText(blocks);
    expect(text).toContain("- Birth of Ruth, 1850-03-03, Springfield.[1][2]");
    expect(text).toContain("2. Cited c2");
  });

  it("leaves out a citation whose text isn't at hand", () => {
    const { file, records } = board();
    const text = writeUpText(caseWriteUp({ file, records, citationLines: (h) => (h === "c1" ? null : lines(h)), allCitations: true }));
    expect(text).toContain("- Birth of Ruth, 1850-03-03, Springfield.[1]");
    expect(text).toContain("1. Cited c2");
    expect(text).not.toContain("Cited c1");
  });

  it("doesn't list an earlier write-up as evidence", () => {
    const { file, records } = board();
    records.w = rec("Note", "w", { type: grampsType("NoteType", "CUSTOM", WRITE_UP_NOTE_TYPE), text: { ...blank("StyledText"), string: "Old write-up" } });
    records.n = rec("Note", "n", { text: { ...blank("StyledText"), string: "A transcription" } });
    const text = writeUpText(caseWriteUp({ file: { ...file, cards: [...file.cards, card("w", "Note"), card("n", "Note")] }, records, citationLines: lines, allCitations: false }));
    expect(text).toContain("- A transcription");
    expect(text).not.toContain("Old write-up");
  });

  it("lists the citations on the facts, for loading", () => {
    const { file, records } = board();
    expect(writeUpCitations(file, records).sort()).toEqual(["c1", "c2"]);
  });

  it("writes HTML with headings, lists and raised endnote numbers", () => {
    const { file, records } = board();
    const html = writeUpHtml(caseWriteUp({ file, records, citationLines: lines, allCitations: false }));
    expect(html).toContain("<h1>Ruth&#39;s parents</h1>".replace("&#39;", "'"));
    expect(html).toContain("<li>Census of Ruth, 1860.<sup>1</sup></li>");
    expect(html).toContain('<ol>\n<li value="1">Cited c1</li>\n</ol>');
    expect(html).toContain("<p><i>Who were Ruth Carter&#39;s parents?</i></p>".replace("&#39;", "'"));
  });

  it("sets two raised endnote numbers apart", () => {
    const { file, records } = board();
    expect(writeUpHtml(caseWriteUp({ file, records, citationLines: lines, allCitations: true }))).toContain("Springfield.<sup>1</sup><sup>,2</sup>");
  });

  describe("with what the citations say", () => {
    const attr = (type: string, value: string) => ({ ...blank("SrcAttribute"), type: { _class: "SrcAttributeType", value: 0, string: type }, value });
    function told() {
      const { file, records } = board();
      records.s1 = rec("Source", "s1", { title: "Death certificate", attribute_list: [attr("Source type", "Original")] });
      records.c1 = rec("Citation", "c1", { page: "p. 14", source_handle: "s1", attribute_list: [attr("Fact", "Death date; Primary; Direct"), attr("Fact", "Birth date (ruth1); Secondary; Direct; Low")] });
      records.c2 = rec("Citation", "c2", { page: "folio 3", attribute_list: [attr("Fact", "Birth date (ruth1)")] });
      records.ruth.gramps_id = "ruth1";
      records.n = rec("Note", "n", { text: { ...blank("StyledText"), string: "A transcription" } });
      return { records, file: { ...file, cards: [...file.cards, card("c2", "Citation"), card("n", "Note")] } };
    }
    const write = () => caseWriteUp({ ...told(), citationLines: lines, allCitations: false });

    it("groups the evidence by source type and lists each record's facts", () => {
      expect(writeUpText(write())).toContain(
        [
          "Evidence",
          "",
          "Original",
          "",
          "- Death certificate, p. 14[1]",
          "  - Death date: primary information, direct evidence",
          "  - Birth date (Ruth Carter): secondary information, direct evidence, low confidence",
          "",
          "Not specified",
          "",
          "- folio 3[2]",
          "  - Birth date (Ruth Carter)",
          "",
          "Photos, documents and notes",
          "",
          "- A transcription",
        ].join("\n"),
      );
    });

    it("puts everything behind one fact together, as a list in plain text", () => {
      expect(writeUpText(write())).toContain(
        [
          "Facts and their evidence",
          "",
          "Birth date (Ruth Carter)",
          "- Death certificate, p. 14[1]: original source, secondary information, direct evidence, low confidence",
          "- folio 3[2]",
          "",
          "Death date",
          "- Death certificate, p. 14[1]: original source, primary information, direct evidence",
        ].join("\n"),
      );
    });

    it("is a table in a rich copy, without columns nothing fills", () => {
      expect(writeUpHtml(write())).toContain("<tr><td>Death date</td><td>Death certificate, p. 14<sup>1</sup></td><td>Original</td><td>Primary</td><td>Direct</td><td></td></tr>");
      const { file, records } = told();
      records.c1.attribute_list = [attr("Fact", "Age; Primary")];
      records.s1.attribute_list = [];
      const table = caseWriteUp({ file, records, citationLines: lines, allCitations: false }).find((b) => b.kind === "table");
      expect(table).toMatchObject({ head: ["Fact", "Source", "Information"] });
    });

    it("says it in the endnotes too", () => {
      expect(writeUpText(write())).toContain(
        "1. Cited c1\n   Original source. Death date: primary information, direct evidence. Birth date (Ruth Carter): secondary information, direct evidence, low confidence.",
      );
    });
  });
});
