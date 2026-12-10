import { describe, expect, it } from "vitest";
import { jsonWithRecordLinks, recordLinkedJson, type StyledText } from "../styledText";
import { storyNoteText } from "../storyApi";
import { emptyCaseFile, newCaseFileNote, readCaseFileNote, writeCaseFileNote, type CaseFile } from "../board/caseFile";

/** What Gramps' merge does to a note: rewrites the link, not the text. */
function merged(text: StyledText, from: string, to: string): StyledText {
  return {
    ...text,
    tags: text.tags!.map((t) => ({ ...t, value: String(t.value).replace(`/handle/${from}`, `/handle/${to}`) })),
  };
}

describe("JSON notes linked to the records they name", () => {
  it("links each record once, over its handle, counting code points as Gramps does", () => {
    const json = JSON.stringify({ title: "Grandma 👵", points: [{ mediaRef: "M1" }, { mediaRef: "M1", eventRef: "E22" }] });
    const text = jsonWithRecordLinks(json, [
      { objectClass: "Media", handle: "M1" },
      { objectClass: "Media", handle: "M1" },
      { objectClass: "Event", handle: "E22" },
      { objectClass: "Event", handle: "missing" },
    ]);
    expect(text.string).toBe(json);
    expect(text.tags!.map((t) => t.value)).toEqual(["gramps://Media/handle/M1", "gramps://Event/handle/E22"]);
    const chars = Array.from(json);
    for (const tag of text.tags!) {
      const [start, end] = tag.ranges[0];
      expect(String(tag.value).endsWith(`/${chars.slice(start, end).join("")}`)).toBe(true);
    }
  });

  it("reads back unchanged until a merge rewrites a link, then names the record kept everywhere", () => {
    const json = JSON.stringify({ points: [{ mediaRef: "M1" }, { moreMediaRefs: ["M1", "M2"] }] });
    const text = jsonWithRecordLinks(json, [{ objectClass: "Media", handle: "M1" }, { objectClass: "Media", handle: "M2" }]);
    expect(recordLinkedJson(text)).toBe(json);
    expect(JSON.parse(recordLinkedJson(merged(text, "M1", "M9")))).toEqual({ points: [{ mediaRef: "M9" }, { moreMediaRefs: ["M9", "M2"] }] });
  });

  it("leaves a note without links, or with other links, as it is", () => {
    expect(recordLinkedJson({ string: '{"a":"b"}' })).toBe('{"a":"b"}');
    expect(recordLinkedJson(undefined)).toBe("");
    const odd: StyledText = { string: '{"a":"b"}', tags: [{ name: "link", value: "https://example.com", ranges: [[6, 7]] }] };
    expect(recordLinkedJson(odd)).toBe('{"a":"b"}');
  });

  it("a story links its events and photos", () => {
    const text = storyNoteText({ title: "T", points: [{ text: "intro", mediaRef: "M1" }, { eventRef: "E1", mediaRef: "M2", moreMediaRefs: ["M3"] }] });
    expect(text.tags!.map((t) => t.value)).toEqual([
      "gramps://Media/handle/M1", "gramps://Event/handle/E1", "gramps://Media/handle/M2", "gramps://Media/handle/M3",
    ]);
  });

  it("a case file links its cards, replacing old links, and a merge folds two cards into one", () => {
    const file: CaseFile = {
      ...emptyCaseFile("Miller", "me"),
      cards: (["P1", "P2"] as const).map((handle, i) => ({ handle, class: "Person" as const, gramps_id: "", label: "", seenChange: 1, x: i, y: 0, size: "compact" as const })),
      stickies: [{ id: "s", text: "same man?", x: 0, y: 0, about: ["P1", "P2"] }],
    };
    const stale = { ...newCaseFileNote(), text: { _class: "StyledText", string: "{}", tags: [{ name: "link", value: "gramps://Person/handle/OLD", ranges: [[1, 2]] }] } };
    const note = writeCaseFileNote(stale, file, { newIds: {}, savedHandles: new Set() });
    const text = note.text as StyledText & { _class: string };
    expect(text._class).toBe("StyledText");
    expect(text.tags!.map((t) => t.value)).toEqual(["gramps://Person/handle/P1", "gramps://Person/handle/P2"]);
    expect(text.tags![0].name).toEqual({ _class: "StyledTextTagType", value: 8, string: "" }); // Gramps' own form

    const after = readCaseFileNote({ ...note, text: merged(text, "P2", "P1") });
    expect(after.cards.map((c) => c.handle)).toEqual(["P1"]);
    expect(after.stickies[0].about).toEqual(["P1"]);
  });
});
