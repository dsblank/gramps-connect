import { describe, expect, it } from "vitest";
import {
  IMAGE_PLACEHOLDER, cssColor, isBibliographyMarker, parseCardBlock, parseMapBlock, recordBlock, docToStyledText, mediaLink, sameStyledText, styledTextToDoc, type StyledText,
} from "../styledText";

function roundTrip(text: StyledText): StyledText {
  return docToStyledText(styledTextToDoc(text));
}

describe("styledText", () => {
  it("round-trips plain text with blank and trailing lines", () => {
    const text = { string: "Line one\n\nLine three\n" };
    const doc = styledTextToDoc(text);
    expect(doc.content).toHaveLength(4);
    expect(roundTrip(text).string).toBe(text.string);
    expect(roundTrip(text).tags).toEqual([]);
  });

  it("round-trips the empty note", () => {
    expect(roundTrip({ string: "" }).string).toBe("");
  });

  it("round-trips overlapping and multi-line tags", () => {
    const text: StyledText = {
      string: "Born in Berlin\nand died in Paris",
      tags: [
        { name: "bold", value: null, ranges: [[0, 4], [20, 24]] },
        { name: "italic", value: null, ranges: [[2, 18]] },
        { name: "fontcolor", value: "#FF0000", ranges: [[8, 14]] },
        { name: "fontsize", value: 14, ranges: [[0, 30]] },
        { name: "link", value: "gramps://Place/handle/ABC", ranges: [[27, 32]] },
      ],
    };
    expect(sameStyledText(roundTrip(text), text)).toBe(true);
  });

  it("counts code points, not UTF-16 units", () => {
    // "👪" is two UTF-16 units but one Python character.
    const text: StyledText = { string: "👪 Family", tags: [{ name: "bold", value: null, ranges: [[2, 8]] }] };
    const doc = styledTextToDoc(text);
    const para = doc.content![0].content!;
    expect(para[0].text).toBe("👪 ");
    expect(para[1].text).toBe("Family");
    expect(para[1].marks).toEqual([{ type: "bold" }]);
    expect(sameStyledText(roundTrip(text), text)).toBe(true);
  });

  it("turns a media-linked placeholder into an inline image and back", () => {
    const text: StyledText = {
      string: `Photo: ${IMAGE_PLACEHOLDER} done`,
      tags: [{ name: "link", value: mediaLink("M1"), ranges: [[7, 8]] }],
    };
    const para = styledTextToDoc(text).content![0].content!;
    expect(para[1]).toEqual({ type: "grampsImage", attrs: { handle: "M1", link: mediaLink("M1") } });
    expect(sameStyledText(roundTrip(text), text)).toBe(true);
  });

  it("keeps an unknown tag type with its text", () => {
    const text: StyledText = { string: "abc", tags: [{ name: "futuretag", value: "x", ranges: [[1, 2]] }] };
    expect(sameStyledText(roundTrip(text), text)).toBe(true);
  });

  it("merges touching ranges of the same tag", () => {
    const doc = {
      type: "doc",
      content: [{ type: "paragraph", content: [
        { type: "text", text: "ab", marks: [{ type: "bold" }] },
        { type: "text", text: "cd", marks: [{ type: "bold" }, { type: "italic" }] },
      ] }],
    };
    const out = docToStyledText(doc);
    expect(out.tags!.find((t) => t.name === "bold")!.ranges).toEqual([[0, 4]]);
    expect(out.tags!.find((t) => t.name === "italic")!.ranges).toEqual([[2, 4]]);
  });

  it("normalizes GTK 16-bit colors for display only", () => {
    expect(cssColor("#ffff00000000")).toBe("#ff0000");
    expect(cssColor("#00FF00")).toBe("#00FF00");
    expect(cssColor("red; background:url(x)")).toBeUndefined();
  });

  // Gramps reads everything after "handle/" as the handle (Note.get_links:
  // value[9:].split("/", 2)); the same here, so a link written that doesn't
  // survive it is caught without a server. A suffix on the handle once made
  // a 66-character "handle" that PostgreSQL's 50-character column refused.
  const grampsHandles = (text: StyledText) =>
    (text.tags ?? [])
      .filter((t) => t.name === "link" && String(t.value).startsWith("gramps://"))
      .map((t) => String(t.value).slice(9).split("/", 3)[2]);

  it("names the record an inline image's box comes from in a second plain link", () => {
    const ref = { objectClass: "Citation", handle: "C1" };
    const text: StyledText = {
      string: IMAGE_PLACEHOLDER,
      tags: [
        { name: "link", value: mediaLink("M1"), ranges: [[0, 1]] },
        { name: "link", value: "gramps://Citation/handle/C1", ranges: [[0, 1]] },
      ],
    };
    expect(mediaLink("M1")).toBe("gramps://Media/handle/M1");
    const para = styledTextToDoc(text).content![0].content!;
    expect(para).toHaveLength(1);
    expect(para[0].attrs).toMatchObject({ handle: "M1", ref });
    // The owner's link isn't also a link mark on the picture.
    expect(para[0].marks).toBeUndefined();
    expect(sameStyledText(docToStyledText(styledTextToDoc(text)), text)).toBe(true);
    // A box chosen in the editor is written as that second link.
    const edited = { type: "doc", content: [{ type: "paragraph", content: [{ type: "grampsImage", attrs: { handle: "M1", link: mediaLink("M1"), ref } }] }] };
    const written = docToStyledText(edited);
    expect(written.tags!.map((t) => t.value).sort()).toEqual(["gramps://Citation/handle/C1", "gramps://Media/handle/M1"]);
    expect(grampsHandles(written).sort()).toEqual(["C1", "M1"]);
    // Choosing the whole picture drops it again.
    const whole = { type: "doc", content: [{ type: "paragraph", content: [{ type: "grampsImage", attrs: { handle: "M1", link: mediaLink("M1"), ref: null } }] }] };
    expect(docToStyledText(whole).tags!.map((t) => t.value)).toEqual(["gramps://Media/handle/M1"]);
  });

  it("still reads the first form of a crop, and writes it as the second link", () => {
    const text: StyledText = {
      string: IMAGE_PLACEHOLDER,
      tags: [{ name: "link", value: "gramps://Media/handle/M1?ref=Citation/C1", ranges: [[0, 1]] }],
    };
    const node = styledTextToDoc(text).content![0].content![0];
    expect(node.attrs).toMatchObject({ handle: "M1", link: "gramps://Media/handle/M1", ref: { objectClass: "Citation", handle: "C1" } });
    expect(grampsHandles(docToStyledText(styledTextToDoc(text))).sort()).toEqual(["C1", "M1"]);
  });

  it("recognizes the paragraph that places a post's list of sources", () => {
    const para = (text: string) => styledTextToDoc({ string: text }).content![0];
    expect(isBibliographyMarker(para("{{bibliography}}"))).toBe(true);
    expect(isBibliographyMarker(para("  {{bibliography}} "))).toBe(true);
    expect(isBibliographyMarker(para("see {{bibliography}}"))).toBe(false);
    expect(isBibliographyMarker(para("Sources"))).toBe(false);
  });

  it("reads the place a map paragraph names", () => {
    const para = (text: string) => styledTextToDoc({ string: text }).content![0];
    expect(parseMapBlock(para("{{map place=P1}}"))).toEqual({ place: "P1" });
    expect(parseMapBlock(para(" {{map place=abc123}} "))).toEqual({ place: "abc123" });
    expect(parseMapBlock(para("{{map}}"))).toBeNull();
    expect(parseMapBlock(para("a {{map place=P1}}"))).toBeNull();
  });

  it("stores a map or card as a line that links to its record", () => {
    const stored = docToStyledText({ type: "doc", content: [recordBlock("card", "Person", "I1", "Smith, {Anna} | b"), recordBlock("map", "Place", "P1", "Vienna")] });
    expect(stored.string).toBe("{{card: Smith, Anna | b}}\n{{map: Vienna}}");
    expect(stored.tags!.map((tag) => tag.value)).toEqual(["gramps://Person/handle/I1", "gramps://Place/handle/P1"]);
    const [card, map] = styledTextToDoc(stored).content!;
    expect(parseCardBlock(card)).toEqual({ type: "person", handle: "I1" });
    expect(parseMapBlock(card)).toBeNull();
    expect(parseMapBlock(map)).toEqual({ place: "P1" });
    expect(parseCardBlock(map)).toBeNull();
  });

  it("shows a card only for a line that is one, linked to a person or family", () => {
    const line = (text: string, value: string) => styledTextToDoc({ string: text, tags: [{ name: "link", value, ranges: [[0, text.length]] }] }).content![0];
    expect(parseCardBlock(line("{{card: A & B}}", "gramps://Family/handle/F1"))).toEqual({ type: "family", handle: "F1" });
    expect(parseCardBlock(line("{{card: Town}}", "gramps://Place/handle/P1"))).toBeNull();
    expect(parseCardBlock(line("see {{card: A}}", "gramps://Person/handle/I1"))).toBeNull();
    expect(parseCardBlock(styledTextToDoc({ string: "{{card: A}}" }).content![0])).toBeNull();
  });
});
