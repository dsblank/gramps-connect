import { describe, expect, it } from "vitest";
import { docToArticleText } from "../articleMarkdown";
import { looksLikeMarkdown, markdownToDoc } from "../markdownImport";

const stored = (md: string) => docToArticleText(markdownToDoc(md));

describe("looksLikeMarkdown", () => {
  it.each(["# Title", "- one\n- two", "1. a\n2. b", "> said", "a **bold** word", "[x](https://a.org)", "| a | b |", "Text\n\n[^1]: note"])("yes: %s", (s) => {
    expect(looksLikeMarkdown(s)).toBe(true);
  });
  it.each(["* 1850 in Wien", "12. Mai 1850", "1850. Moved", "#family", "Just a line\nand another", "a - b", "5 * 3 * 2"])("no: %s", (s) => {
    expect(looksLikeMarkdown(s)).toBe(false);
  });
});

describe("markdownToDoc", () => {
  it("turns signs into formatting and joins a paragraph's lines", () => {
    const text = stored("# A **b**\n\none\ntwo *three*\n\nfour `x`");
    expect(text.string).toBe("# A b\none two three\n\nfour x");
    expect(text.tags!.map((t) => [t.name, t.ranges])).toEqual([["bold", [[4, 5]]], ["italic", [[14, 19]]], ["fontface", [[26, 27]]]]);
  });

  it("reads nested lists, tasks, tables and code", () => {
    expect(stored("* a\n    * b\n\n1. x\n2. y\n\n- [x] done\n- [ ] not\n\n| a | b |\n|:-:|---|\n| 1 \\| 2 | **3** |\n\n```py\nx = 1\n```").string)
      .toBe("- a\n  - b\n1. x\n2. y\n- [x] done\n- [ ] not\n| a | b |\n| :---: | --- |\n| 1 \\| 2 | 3 |\n```py\nx = 1\n```");
  });

  it("reads tasks that follow plain items in the same list", () => {
    expect(stored("- a\n\n- [x] b\n- [ ] c").string).toBe("- a\n- [x] b\n- [ ] c");
  });

  it("keeps footnotes, with their texts at the end", () => {
    expect(stored("Born[^a] here.\n\n[^a]: In *Wien*\n\nMore.").string).toBe("Born[^a] here.\n\nMore.\n[^a]: In Wien");
  });

  it("keeps record links, and never raw HTML, scripts or pictures from the web", () => {
    const text = stored("[Anna](gramps://Person/handle/P1) <b>x</b> [bad](javascript:alert(1)) ![cat](https://a.org/c.png)\n\n<script>alert(1)</script>");
    expect(text.string).toBe("Anna <b>x</b> bad cat\n\n<script>alert(1)</script>");
    expect(text.tags!.map((t) => t.value)).toEqual(["gramps://Person/handle/P1", "https://a.org/c.png"]);
  });

  it("leaves a birth mark in the text", () => {
    expect(stored("# Anna\n\n* 1850 in Wien").string).toBe("# Anna\n* 1850 in Wien");
  });
});
