// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { Editor } from "@tiptap/core";
import { renderWithProviders, screen, within } from "../../../testUtils/renderWithProviders";

vi.mock("../../../auth/auth", () => ({
  getToken: vi.fn(async () => "tok"),
  hasPermissions: vi.fn(() => true),
  getTreeId: vi.fn(() => null),
  getCurrentUsername: vi.fn(() => "tester"),
}));

import { addCaption, addFootnote } from "../articleExtensions";
import { noteExtensions } from "../noteExtensions";
import { ArticleText } from "../../ArticleText";
import { articleTextToDoc, docToArticleText } from "../../../store/articleMarkdown";
import { IMAGE_PLACEHOLDER, mediaLink, type StyledText } from "../../../store/styledText";

let editor: Editor;
const open = (string: string, tags: StyledText["tags"] = []) =>
  (editor = new Editor({ extensions: noteExtensions({ article: true }), content: articleTextToDoc({ string, tags }) }));
const stored = () => docToArticleText(editor.getJSON()).string;
/** Types text the way the browser reports it, so input rules run. */
const type = (text: string) => {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    if (!editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)))) {
      editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
    }
  }
};
afterEach(() => editor?.destroy());

const EVERYTHING = "## A\n- a\n  1. b\n- [x] c\n> q\n---\n```\ncode\n```\n| a | b |\n| --- | ---: |\n| x | y<br>z |\n: Cap\nSee[^1].\n[^1]: Note";

describe("the article editor", () => {
  it("accepts every block and gives the same text back", () => {
    open(EVERYTHING);
    editor.state.doc.check();
    expect(stored()).toBe(EVERYTHING);
  });

  it("starts a table's code from three backticks and its name", () => {
    open("");
    type("```table for p in people(): row(p)");
    expect(stored().trimEnd()).toBe("```table\nfor p in people(): row(p)\n```");
  });

  it("colors a table's code and other Python as it is typed, and stores it plain", () => {
    const colored = () => [...editor.view.dom.querySelectorAll(".token.keyword, .token.string")].map((e) => e.textContent);
    open("```table\nfor p in people('x'): row(p)\n```\n```\nfor x in y\n```");
    expect(colored()).toEqual(["for", "in", "'x'"]);
    editor.commands.insertContentAt(1, "import a\n");
    expect(colored()).toEqual(["import", "for", "in", "'x'"]);
    expect(stored()).toContain("```table\nimport a\nfor p in people('x'): row(p)\n```");
  });

  it("starts blocks from typed signs, but not from dates and birth marks", () => {
    open("");
    type("- one");
    expect(stored()).toBe("- one");
    for (const text of ["* 1850", "12. Mai 1850", "1850. x"]) {
      editor.commands.setContent("<p></p>");
      type(text);
      expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    }
    editor.commands.setContent("<p></p>");
    type("## Title");
    expect(stored()).toBe("## Title");
  });

  it("adds footnotes, numbered by where they stand in the text", () => {
    open("one two");
    editor.commands.setTextSelection(8);
    addFootnote(editor);
    type("second");
    editor.commands.setTextSelection(4);
    addFootnote(editor);
    type("first");
    expect(stored()).toBe("one[^1] two[^2]\n[^2]: second\n[^1]: first");
  });

  it("puts a caption under the picture's line, and otherwise turns the line into one", () => {
    open(`${IMAGE_PLACEHOLDER}\nText`, [{ name: "link", value: mediaLink("M1"), ranges: [[0, 1]] }]);
    editor.commands.setTextSelection(1);
    addCaption(editor);
    type("The farm");
    expect(stored()).toBe(`${IMAGE_PLACEHOLDER}\n: The farm\nText`);
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    addCaption(editor);
    expect(stored()).toBe(`${IMAGE_PLACEHOLDER}\n: The farm\n: Text`);
  });

  it("pastes Markdown as formatting", () => {
    open("");
    const event = new Event("paste") as Event & { clipboardData: unknown };
    event.clipboardData = { getData: (kind: string) => (kind === "text/plain" ? "# Hi\n\n- **a**" : "") };
    const handled = editor.view.someProp("handlePaste", (f) => f(editor.view, event as unknown as ClipboardEvent, null as never));
    expect(handled).toBe(true);
    expect(stored()).toContain("# Hi\n- a");
  });

  it("starts a new line in a table cell with Enter", () => {
    open("| ab |\n| --- |");
    editor.commands.setTextSelection(5);
    editor.commands.keyboardShortcut("Enter");
    expect(stored().split("\n")[0]).toBe("| a<br>b |");
  });
});

describe("reading an article", () => {
  it("shows its blocks, with footnotes at the end and working record links", async () => {
    const onNavigate = vi.fn();
    const at = EVERYTHING.indexOf("| x") + 2;
    const text: StyledText = { string: EVERYTHING, tags: [{ name: "link", value: "gramps://Person/handle/P1", ranges: [[at, at + 1]] }] };
    const { container } = renderWithProviders(<ArticleText text={text} markdown onNavigate={onNavigate} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("A");
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", true);
    expect(container.querySelector("li ol")).not.toBeNull();
    expect(container.querySelector("blockquote, hr, pre")).not.toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(2);
    const notes = screen.getByRole("region", { name: "Footnotes" });
    expect(notes.textContent).toContain("Note");
    await userEvent.setup().click(within(table).getByRole("button", { name: "x" }));
    expect(onNavigate).toHaveBeenCalledWith("person", "P1");
  });

  it("shows an article from before as the lines it is", () => {
    const { container } = renderWithProviders(<ArticleText text={{ string: "# 1\n- 2" }} markdown={false} onNavigate={() => {}} />);
    expect(container.textContent).toContain("# 1\n- 2");
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
