import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { jsPDF } from "jspdf";
import { articleTextToDoc } from "../articleMarkdown";
import type { ArticleCard } from "../articleCards";
import { breakLines, type Measure } from "../blogPdfLayout";
import {
  blogPdfFileName,
  buildBlogPdf,
  citedRecords,
  defaultPaper,
  paragraphRuns,
  planBlogPdf,
  type BlogPdfSource,
} from "../blogPdf";
import type { BibliographyData, CitationRow, SourceRow } from "../citationBibliography";
import { getDisplaySettings } from "../displaySettings";
import { PDF_FONT_FAMILY } from "../chartExport/pdfFonts";
import type { PmNode } from "../styledText";

// One mm per character, whatever the style: easy to reason about.
const perChar: Measure = (text) => Array.from(text).length;

describe("breakLines", () => {
  const style = { size: 11 };

  it("breaks at spaces and drops the space at a break", () => {
    const lines = breakLines([{ text: "aaa bbb ccc", style }], 7, perChar, 11);
    expect(lines.map((l) => l.pieces.map((p) => p.text).join(""))).toEqual(["aaa bbb", "ccc"]);
  });

  it("keeps a word and the superscript mark after it on one line", () => {
    const lines = breakLines(
      [{ text: "aaa bbb", style }, { text: "1a", style: { size: 11, superscript: true } }],
      8,
      perChar,
      11,
    );
    expect(lines.map((l) => l.pieces.map((p) => p.text).join(""))).toEqual(["aaa", "bbb1a"]);
  });

  it("breaks a word wider than the line between characters", () => {
    const lines = breakLines([{ text: "abcdefghij", style }], 4, perChar, 11);
    expect(lines.map((l) => l.pieces.map((p) => p.text).join(""))).toEqual(["abcd", "efgh", "ij"]);
  });

  it("gives an empty paragraph one line of space", () => {
    const lines = breakLines([], 50, perChar, 11);
    expect(lines).toHaveLength(1);
    expect(lines[0].height).toBeGreaterThan(0);
  });

  it("doesn't let a superscript open the line up", () => {
    const plain = breakLines([{ text: "a", style }], 50, perChar, 11)[0];
    const marked = breakLines([{ text: "a", style }, { text: "1", style: { size: 11, superscript: true } }], 50, perChar, 11)[0];
    expect(marked.height).toBe(plain.height);
  });
});

function text(t: string, marks: PmNode["marks"] = []): PmNode {
  return marks.length ? { type: "text", text: t, marks } : { type: "text", text: t };
}
const link = (href: string) => ({ type: "link", attrs: { href } });

describe("citedRecords", () => {
  it("lists linked citations and sources once, in order, and nothing else", () => {
    const doc: PmNode = {
      type: "doc",
      content: [
        { type: "paragraph", content: [text("Ann", [link("gramps://Person/handle/P1")]), text(" born", [link("gramps://Citation/handle/C2")])] },
        { type: "paragraph", content: [text("see", [link("gramps://Source/handle/S1")]), text("again", [link("gramps://Citation/handle/C2")])] },
      ],
    };
    expect(citedRecords(doc)).toEqual([
      { objectType: "citation", handle: "C2" },
      { objectType: "source", handle: "S1" },
    ]);
  });
});

describe("paragraphRuns", () => {
  const base = { size: 11 };

  it("puts one mark at the end of a link span, even across a style change", () => {
    const href = "gramps://Citation/handle/C1";
    const runs = paragraphRuns(
      [text("born in ", [link(href)]), text("Ohio", [link(href), { type: "bold" }]), text(" in 1850.")],
      base,
      new Map([["C1", "1a"]]),
    );
    expect(runs.map((r) => r.text)).toEqual(["born in ", "Ohio", "1a", " in 1850."]);
    expect(runs[1].style.bold).toBe(true);
    expect(runs[2].style.superscript).toBe(true);
  });

  it("leaves a link to a left-out or uncited record as plain text", () => {
    const runs = paragraphRuns([text("Ann", [link("gramps://Person/handle/P1")]), text("x", [link("gramps://Citation/handle/C9")])], base, new Map());
    expect(runs.map((r) => r.text)).toEqual(["Ann", "x"]);
    expect(runs.every((r) => !r.style.link)).toBe(true);
  });

  it("keeps a web link clickable and prints its address", () => {
    const runs = paragraphRuns([text("the census", [link("https://example.org/c")])], base, new Map());
    expect(runs.map((r) => r.text)).toEqual(["the census", " (https://example.org/c)"]);
    expect(runs[0].style.link).toBe("https://example.org/c");
  });

  it("doesn't repeat an address that is already the link's text", () => {
    const runs = paragraphRuns([text("https://example.org", [link("https://example.org")])], base, new Map());
    expect(runs.map((r) => r.text)).toEqual(["https://example.org"]);
  });
});

function citation(handle: string, source: string, extra: Partial<CitationRow> = {}): [string, CitationRow] {
  return [handle, { handle, source, attributes: [], private: false, ...extra }];
}
function sourceRow(handle: string, title: string, extra: Partial<SourceRow> = {}): [string, SourceRow] {
  return [handle, { handle, title, attributes: [], repositoryName: null, private: false, ...extra }];
}

function post(extra: Partial<BlogPdfSource> = {}): BlogPdfSource {
  const doc: PmNode = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          text("Grandpa was born", [link("gramps://Citation/handle/C1")]),
          text(" and baptized", [link("gramps://Citation/handle/C2")]),
          text(" and married.", [link("gramps://Citation/handle/C3")]),
        ],
      },
      { type: "paragraph" },
      { type: "paragraph", content: [text("See the parish book.", [link("gramps://Source/handle/S2")])] },
    ],
  };
  const data: BibliographyData = {
    citations: new Map([
      citation("C1", "S1", { page: "p. 12" }),
      citation("C2", "S1", { page: "p. 40", private: true }),
      citation("C3", "S3", { page: "entry 7" }),
    ]),
    sources: new Map([
      sourceRow("S1", "Census of 1850", { author: "U.S. Census" }),
      sourceRow("S2", "Parish register"),
      sourceRow("S3", "Secret diary", { private: true }),
    ]),
  };
  return {
    handle: "B1",
    title: "Grandpa's Farm",
    author: "Ann",
    change: 1_765_000_000,
    private: false,
    doc,
    media: [
      { handle: "M1", private: false },
      { handle: "M2", private: true, desc: "The barn" },
      { handle: "M3", private: false, desc: "The house" },
    ],
    inlineMedia: new Map(),
    inlineBoxes: new Map(),
    maps: new Map(),
    cards: new Map(),
    tables: new Map(),
    cited: citedRecords(doc),
    data,
    ...extra,
  };
}

describe("planBlogPdf", () => {
  it("leaves out the map of a private place", () => {
    const maps = new Map([
      ["P1", { title: "Town", private: false, picture: null }],
      ["P2", { title: "Hideout", private: true, picture: null }],
    ]);
    expect([...planBlogPdf(post({ maps }), { includePrivate: false }).maps]).toEqual(["P1"]);
    expect([...planBlogPdf(post({ maps }), { includePrivate: true }).maps]).toEqual(["P1", "P2"]);
  });

  it("leaves out private photos, private citations and citations of private sources", () => {
    const plan = planBlogPdf(post(), { includePrivate: false });
    expect(plan.blocked).toBeNull();
    expect(plan.media.map((m) => m.handle)).toEqual(["M1", "M3"]);
    expect([...plan.data.citations.keys()]).toEqual(["C1"]);
    expect([...plan.data.sources.keys()]).toEqual(["S1", "S2"]);
    expect(plan.photosLeftOut).toBe(1);
    expect(plan.sourcesLeftOut).toBe(2);
    expect(plan.sourcesKept).toBe(2);
  });

  it("keeps everything when private data is included", () => {
    const plan = planBlogPdf(post(), { includePrivate: true });
    expect(plan.media).toHaveLength(3);
    expect(plan.photosLeftOut).toBe(0);
    expect(plan.sourcesLeftOut).toBe(0);
    expect(plan.sourcesKept).toBe(4);
  });

  it("blocks a private post until private data is included", () => {
    expect(planBlogPdf(post({ private: true }), { includePrivate: false }).blocked).toMatch(/private/);
    expect(planBlogPdf(post({ private: true }), { includePrivate: true }).blocked).toBeNull();
  });
});

const FONT_DIR = fileURLToPath(new URL("../../assets/fonts/", import.meta.url));
const b64 = (file: string) => readFileSync(FONT_DIR + file).toString("base64");

/** Embeds the real fonts from disk, and records every string drawn. */
function recordingFonts(drawn: string[]) {
  return async (doc: jsPDF) => {
    for (const [file, style] of [
      ["NotoSans-Regular-subset.ttf", "normal"],
      ["NotoSans-Bold-subset.ttf", "bold"],
      ["NotoSans-Italic-subset.ttf", "italic"],
      ["NotoSans-BoldItalic-subset.ttf", "bolditalic"],
    ]) {
      doc.addFileToVFS(file, b64(file));
      doc.addFont(file, PDF_FONT_FAMILY, style);
    }
    const original = doc.text.bind(doc);
    doc.text = ((t: string | string[], ...rest: unknown[]) => {
      drawn.push(...(Array.isArray(t) ? t : [t]));
      return (original as (...a: unknown[]) => jsPDF)(t, ...rest);
    }) as typeof doc.text;
  };
}

describe("buildBlogPdf", () => {
  it("writes the cited sources out as numbered notes, marks in the text", async () => {
    const drawn: string[] = [];
    const source = post();
    const plan = planBlogPdf(source, { includePrivate: false });
    const built = await buildBlogPdf(source, plan, {
      settings: getDisplaySettings(),
      paper: "A4",
      loadImage: async () => null,
      registerFonts: recordingFonts(drawn),
    });
    expect(built.fileName).toBe("Grandpa's Farm.pdf");
    expect(built.pdf.type).toBe("application/pdf");
    expect(built.pdf.size).toBeGreaterThan(1000);
    // Every photo the loader couldn't give.
    expect(built.failedImages).toBe(2);
    expect(drawn).toContain("Grandpa's");
    expect(drawn).toContain("Sources");
    // C1 is source 1's citation a; the parish register is source 2; the
    // private citation and the one of a private source get no mark.
    expect(drawn).toContain("1a");
    expect(drawn).toContain("2");
    expect(drawn.join(" ")).toContain("U.S. Census");
    expect(drawn.join(" ")).toContain("Parish");
    expect(drawn.join(" ")).not.toContain("Secret");
    expect(drawn).not.toContain("1b");
  });

  it("writes an article's blocks, a long table over several pages under its heading row", async () => {
    const drawn: string[] = [];
    const rows = Array.from({ length: 90 }, (_, i) => `| ${1800 + i} | Place${i} |`);
    const doc = articleTextToDoc({
      string: ["## Childhood", "- first", "  1. nested", "- [x] done", "> quoted", "---", "```", "  code", "```", "| Year | Where |", "| --- | ---: |", ...rows, "Text[^1].", "[^1]: Footnote"].join("\n"),
    });
    const source = post({ doc, cited: [], media: [] });
    const built = await buildBlogPdf(source, planBlogPdf(source, { includePrivate: false }), {
      settings: getDisplaySettings(), paper: "A4", loadImage: async () => null, registerFonts: recordingFonts(drawn),
    });
    for (const word of ["Childhood", "•", "nested", "quoted", "code", "Place0", "Place89", "[1]", "Footnote"]) expect(drawn).toContain(word);
    expect(drawn.join(" ")).not.toMatch(/##|\| |```|\[\^/);
    const pages = drawn.filter((d) => /^\d+ \/ \d+$/.test(d)).length;
    expect(pages).toBeGreaterThan(1);
    // Once on each page the table is on.
    expect(drawn.filter((d) => d === "Year").length).toBeGreaterThan(1);
  });

  it("draws a card with its photo, and nothing private in it", async () => {
    const line = "{{card: Zoe & Bob}}";
    const fact = { type: "Marriage", date: "1870", place: "Vienna", private: false, placePrivate: true };
    const person = (name: string, photo: string, priv = false) => ({ handle: name, name, private: false, facts: [], photo: { handle: photo, private: priv } });
    const family: ArticleCard = {
      type: "family", handle: "F1", private: false, people: [person("Zoe", "PA"), person("Bob", "PB", true)], facts: [fact], children: [false, true],
    };
    const hidden: ArticleCard = { ...family, type: "person", handle: "I9", private: true, people: [person("Nobody", "PN")] };
    const doc = articleTextToDoc({
      string: `${line}\n{{card: Nobody}}\n| Who |\n| --- |\n| ${line} |`,
      tags: [
        { name: "link", value: "gramps://Family/handle/F1", ranges: [[0, 19], [55, 74]] },
        { name: "link", value: "gramps://Person/handle/I9", ranges: [[20, 36]] },
      ],
    });
    const source = post({ doc, cited: [], media: [], cards: new Map([["F1", family], ["I9", hidden]]) });
    const build = async (includePrivate: boolean) => {
      const drawn: string[] = [];
      const loaded: string[] = [];
      await buildBlogPdf(source, planBlogPdf(source, { includePrivate }), {
        settings: getDisplaySettings(), paper: "A4", registerFonts: recordingFonts(drawn), loadImage: async (h) => (loaded.push(h), null),
      });
      return { text: drawn.join(" "), loaded };
    };
    const open = await build(false);
    expect(open.text).toContain("1870");
    expect(open.text).toMatch(/Children: +1/);
    expect(open.text).not.toMatch(/Vienna|Nobody|\{\{/);
    expect(open.text.match(/Zoe/g)).toHaveLength(2);
    expect(open.loaded).toEqual(["PA"]);
    const all = await build(true);
    expect(all.text).toMatch(/Vienna/);
    expect(all.text).toMatch(/Nobody/);
    expect(all.loaded).toEqual(["PA", "PB", "PN"]);
  });

  it("writes a table from the tree, without what's private in it", async () => {
    const code = "for p in people(limit=3):\n    row(p, p.birth.date)";
    const cell = (text: string, priv = false) => ({ text, private: priv });
    const table = {
      view: "person", linked: [0], columns: ["Name", "Birth"], total: 9, privateTotal: 2,
      rows: [
        { handle: "1", private: false, cells: [cell("Zoe"), cell("1850", true)] },
        { handle: "2", private: true, cells: [cell("Hidden"), cell("1851")] },
        { handle: "3", private: false, cells: [cell("Karl"), cell("1852")] },
      ],
    };
    const doc = articleTextToDoc({ string: `\`\`\`table\n${code}\n\`\`\`` });
    const source = post({ doc, cited: [], media: [], tables: new Map([[code, table]]) });
    const drawn = async (includePrivate: boolean) => {
      const out: string[] = [];
      await buildBlogPdf(source, planBlogPdf(source, { includePrivate }), {
        settings: getDisplaySettings(), paper: "A4", loadImage: async () => null, registerFonts: recordingFonts(out),
      });
      return out.join(" ").replace(/ +/g, " ");
    };
    const open = await drawn(false);
    for (const word of ["Name", "Birth", "Zoe", "Karl", "1852", "first 2 of 7"]) expect(open).toContain(word);
    expect(open).not.toMatch(/Hidden|1850|1851|people/);
    const all = await drawn(true);
    for (const word of ["Hidden", "1850", "first 3 of 9"]) expect(all).toContain(word);
  });

  it("refuses a blocked plan", async () => {
    const source = post({ private: true });
    const plan = planBlogPdf(source, { includePrivate: false });
    await expect(
      buildBlogPdf(source, plan, { settings: getDisplaySettings(), paper: "A4", loadImage: async () => null, registerFonts: recordingFonts([]) }),
    ).rejects.toThrow(/private/);
  });
});

describe("helpers", () => {
  it("names the file after the post", () => {
    expect(blogPdfFileName('A "big" day: 1850/51')).toBe("A big day 1850 51.pdf");
    expect(blogPdfFileName("  ")).toBe("blog post.pdf");
  });

  it("defaults to Letter where it's used", () => {
    expect(defaultPaper("en-US")).toBe("Letter");
    expect(defaultPaper("en-GB")).toBe("A4");
    expect(defaultPaper("de")).toBe("A4");
  });
});
