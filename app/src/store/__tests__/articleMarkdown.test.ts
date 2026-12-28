import { describe, expect, it } from "vitest";
import {
  articleTextToDoc, docToArticleText, footnotesOf, isMarkdownArticle, plainToArticleText, withMarkdownAttribute,
} from "../articleMarkdown";
import { IMAGE_PLACEHOLDER, mediaLink, sameStyledText, styledTextToDoc, type PmNode, type StyledText } from "../styledText";

const read = (string: string, tags: StyledText["tags"] = []) => articleTextToDoc({ string, tags }).content!;
const write = (...content: PmNode[]) => docToArticleText({ type: "doc", content });
const text = (t: string, ...marks: string[]): PmNode => (marks.length ? { type: "text", text: t, marks: marks.map((type) => ({ type })) } : { type: "text", text: t });
const p = (...content: (PmNode | string)[]): PmNode => {
  const nodes = content.map((c) => (typeof c === "string" ? text(c) : c));
  return nodes.length ? { type: "paragraph", content: nodes } : { type: "paragraph" };
};
const types = (nodes: PmNode[]) => nodes.map((n) => n.type);
/** Markdown that is read and written back exactly. */
const stable = (string: string) => expect(docToArticleText(articleTextToDoc({ string })).string).toBe(string);

describe("article blocks", () => {
  it("reads each kind of block", () => {
    const doc = read([
      "# Title", "Text", "", "- a", "  - b", "- c", "", "1. one", "2. two", "", "- [ ] to do", "- [x] done",
      "> said", "> ", "> twice", "---", "```js", "- not a list", "```", "| a | b |", "| --- | ---: |", "| 1 | 2 |", ": A caption", "[^1]: A note",
    ].join("\n"));
    expect(types(doc)).toEqual([
      "heading", "paragraph", "paragraph", "bulletList", "paragraph", "orderedList", "paragraph", "taskList",
      "blockquote", "horizontalRule", "codeBlock", "table", "caption", "footnoteDef",
    ]);
    expect(doc[3].content![0].content![1].type).toBe("bulletList");
    expect(doc[7].content!.map((i) => i.attrs?.checked)).toEqual([false, true]);
    expect(doc[10]).toEqual({ type: "codeBlock", attrs: { language: "js" }, content: [text("- not a list")] });
    expect(doc[11].content![1].content![1].attrs).toEqual({ align: "right" });
  });

  it("writes them back exactly", () => {
    stable("## A\n- a\n  - b\n    1. c\n    2. d\n- e\n\n> q\n> - r\n> > s\n---\n```\ncode\n\n  more\n```\n| a | b |\n| :--- | :---: |\n| x |  |\n: Cap\nSee[^1].\n[^1]: Note");
  });

  it("keeps formatting and record links as Gramps formatting, in every block", () => {
    const string = "# Anna\n- born in Wien\n| Anna | b |\n| --- | --- |";
    const link = (from: number, to: number) => ({ name: "link", value: "gramps://Person/handle/P1", ranges: [[from, to] as [number, number]] });
    const stored: StyledText = { string, tags: [link(2, 6), { name: "bold", value: null, ranges: [[17, 21]] }, { ...link(24, 28), value: "gramps://Person/handle/P2" }] };
    expect(sameStyledText(docToArticleText(articleTextToDoc(stored)), stored)).toBe(true);
  });

  it("keeps a picture in a list and in a table cell", () => {
    const string = `- ${IMAGE_PLACEHOLDER} x\n| ${IMAGE_PLACEHOLDER} |\n| --- |`;
    const stored: StyledText = { string, tags: [{ name: "link", value: mediaLink("M1"), ranges: [[2, 3], [8, 9]] }] };
    const doc = articleTextToDoc(stored);
    expect(doc.content![0].content![0].content![0].content![0].type).toBe("grampsImage");
    expect(sameStyledText(docToArticleText(doc), stored)).toBe(true);
  });

  it("counts code points, not UTF-16 units, after a sign", () => {
    const stored: StyledText = { string: "- 👪 Family", tags: [{ name: "bold", value: null, ranges: [[4, 10]] }] };
    expect(sameStyledText(docToArticleText(articleTextToDoc(stored)), stored)).toBe(true);
  });

  it("stores inline code as Gramps' monospace font", () => {
    const stored = write(p("a ", text("b", "code")));
    expect(stored.string).toBe("a b");
    expect(stored.tags).toEqual([{ _class: "StyledTextTag", name: "fontface", value: "Monospace", ranges: [[2, 3]] }]);
    expect(articleTextToDoc(stored).content).toEqual([p("a ", text("b", "code"))]);
  });

  it("puts a blank line between two lists that would run together", () => {
    const list = { type: "bulletList", content: [{ type: "listItem", content: [p("a")] }] };
    expect(write(list, list).string).toBe("- a\n\n- a");
  });

  it("leaves an unfinished code block as text", () => {
    expect(types(read("```\nabc"))).toEqual(["paragraph", "paragraph"]);
  });
});

describe("text that only looks like Markdown", () => {
  const lines = [
    "1850. Moved to Vienna", "12. Mai 1850", "# 5 on the list", "- dash", "> x", "| x", "---", "```", ": x", "[ ] x", "[^1]: x", "see [^1]",
    "\\# x", "\\\\# x", "1850\\. x", "  - x", "\\", "\\ x", "a\\[^1]", "~~~", "    indented",
  ];

  it.each(lines)("stays a paragraph: %s", (line) => {
    const stored = plainToArticleText({ string: line });
    expect(articleTextToDoc(stored)).toEqual(styledTextToDoc({ string: line }));
  });

  it("leaves ordinary writing alone", () => {
    const string = "*1850 in Wien\n* 1850\n#family\n-5 degrees\n1850 was cold.\n+1850\n\nEnd";
    expect(plainToArticleText({ string }).string).toBe(string);
  });

  it("keeps a map line readable", () => {
    expect(plainToArticleText({ string: "{{map place=abc}}\n{{bibliography}}" }).string).toBe("{{map place=abc}}\n{{bibliography}}");
  });

  it("keeps formatting over the escaped sign", () => {
    const old: StyledText = { string: "- bold", tags: [{ name: "bold", value: null, ranges: [[0, 6]] }] };
    expect(articleTextToDoc(plainToArticleText(old))).toEqual(styledTextToDoc(old));
  });
});

describe("footnotes", () => {
  it("numbers them in the order they're mentioned, unmentioned ones last", () => {
    const doc = articleTextToDoc({ string: "a[^x] b[^y] c[^x]\n[^z]: Z\n[^y]: Y\n[^x]: X" });
    const { numbers, notes } = footnotesOf(doc);
    expect([...numbers]).toEqual([["x", 1], ["y", 2], ["z", 3]]);
    expect(notes.map((n) => n.content[0].text)).toEqual(["X", "Y", "Z"]);
  });
});

describe("the Markdown mark on a Source", () => {
  it("is added once and recognized in either form the server sends", () => {
    const once = withMarkdownAttribute([{ type: "Other", value: "x" }]);
    expect(once).toHaveLength(2);
    expect(withMarkdownAttribute(once)).toBe(once);
    expect(isMarkdownArticle({ attribute_list: [{ type: { string: "Markdown" } }] })).toBe(true);
    expect(isMarkdownArticle({ attribute_list: [] })).toBe(false);
  });
});

// Random documents, many of them made of the very signs that need escaping.
describe("any document", () => {
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const pick = <T,>(items: T[]): T => items[random(items.length)];
  const PIECES = ["# ", "- ", "> ", "|", "\\", "1. ", "[^1]", ": ", "[x] ", "---", "```", " ", "  ", "a", "word", "👪", "<br>", "~~~", "]", "[^"];
  const inline = (inCell = false): PmNode[] => {
    const out: PmNode[] = [];
    for (let i = random(6); i > 0; i--) {
      if (random(8) === 0) out.push({ type: "footnoteRef", attrs: { label: String(random(3)) } });
      else if (inCell && random(8) === 0) out.push({ type: "hardBreak" });
      else {
        const node = text(pick(PIECES), ...pick([[], [], ["bold"], ["code"], ["italic"]] as string[][]));
        const last = out[out.length - 1];
        if (last?.type === "text" && JSON.stringify(last.marks) === JSON.stringify(node.marks)) last.text += node.text!;
        else out.push(node);
      }
    }
    if (!inCell) return out;
    // Spaces around a cell's text aren't kept.
    if (out[0]?.type === "text") out[0] = { ...out[0], text: `a${out[0].text}` };
    const last = out[out.length - 1];
    if (last?.type === "text") out[out.length - 1] = { ...last, text: `${last.text}a` };
    return out;
  };
  const make = (type: string, content: PmNode[], attrs?: Record<string, unknown>): PmNode => ({ type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) });
  const blocks = (depth: number, item = false): PmNode[] => {
    const out: PmNode[] = item ? [make("paragraph", inline())] : [];
    for (let i = random(4) + (item ? 0 : 1); i > 0; i--) {
      const kind = random(depth > 0 ? 12 : 7);
      const items = (type: string, attrs?: () => Record<string, unknown>) =>
        Array.from({ length: 1 + random(3) }, () => make(type, blocks(depth - 1, true), attrs?.()));
      const next =
        kind < 3 ? make("paragraph", inline())
        : kind === 3 ? make("heading", inline(), { level: 1 + random(6) })
        : kind === 4 ? { type: "horizontalRule" }
        : kind === 5 ? make("codeBlock", [text(pick(["a", "```", "  x\n\n- y", "````\nz"]))], { language: null })
        : kind === 6 ? make(pick(["caption"]), inline())
        : kind === 7 ? make("bulletList", items("listItem"))
        : kind === 8 ? make("orderedList", items("listItem"), { start: 1 + random(12) })
        : kind === 9 ? make("taskList", items("taskItem", () => ({ checked: random(2) === 1 })))
        : kind === 10 ? make("blockquote", blocks(depth - 1))
        : (() => {
            const columns = 1 + random(3);
            return make("table", Array.from({ length: 1 + random(3) }, (_, r) =>
              make("tableRow", Array.from({ length: columns }, () => make(r ? "tableCell" : "tableHeader", [make("paragraph", inline(true))])))));
          })();
      // Two in a row would (rightly) get a blank line between them.
      if (out[out.length - 1]?.type !== next.type || next.type === "paragraph") out.push(next);
    }
    return out;
  };

  it("comes back as it was written", () => {
    for (let n = 0; n < 3000; n++) {
      const doc: PmNode = { type: "doc", content: blocks(3) };
      const stored = docToArticleText(doc);
      expect(articleTextToDoc(stored), stored.string).toEqual(doc);
    }
  });
});
