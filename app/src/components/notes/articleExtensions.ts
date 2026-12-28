// What an article's editor adds to a note's (noteExtensions.tsx): the
// blocks articleMarkdown.ts can store. Node names and attributes match the
// document it reads and writes.
//
// Typing a sign and a space starts a block, as in other Markdown editors,
// but only where family history doesn't write the same thing: "- " and
// "1. " do, "* 1850" (a birth) and "12. Mai" (a date) don't.
import { Extension, Mark, Node, markInputRule, wrappingInputRule, type CommandProps, type Editor, type Extensions } from "@tiptap/core";
import { BulletList, OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { TrailingNode } from "@tiptap/extensions";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { looksLikeMarkdown, markdownToDoc } from "../../store/markdownImport";
import { isPython, pythonPieces } from "../pythonTokens";
import tokenClasses from "../pythonTokens.module.css";

/** Inline code, allowed together with bold or a link (TipTap's own isn't):
 * it's stored as a font, so any mix can come back from a note. */
const Code = Mark.create({
  name: "code",
  excludes: "",
  parseHTML() {
    return [{ tag: "code" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["code", HTMLAttributes, 0];
  },
  addCommands() {
    return { toggleCode: () => ({ commands }: CommandProps) => commands.toggleMark(this.name) } as never;
  },
  addKeyboardShortcuts() {
    return { "Mod-e": () => this.editor.commands.toggleMark(this.name) };
  },
  addInputRules() {
    return [markInputRule({ find: /(?:^|[^`])(`([^`]+)`)$/, type: this.type })];
  },
});

function pythonColors(doc: ProseMirrorNode): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return !node.isTextblock;
    if (!isPython(node.attrs.language)) return false;
    out.push(Decoration.node(pos, pos + node.nodeSize, { class: tokenClasses.python }));
    let at = pos + 1;
    for (const { text, className } of pythonPieces(node.textContent)) {
      if (className) out.push(Decoration.inline(at, at + text.length, { class: className }));
      at += text.length;
    }
    return false;
  });
  return DecorationSet.create(doc, out);
}

/** Colors tables' code and other Python, on screen only: the text itself
 * stays plain. */
const PythonColors = Extension.create({
  name: "pythonColors",
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>("pythonColors");
    return [new Plugin<DecorationSet>({
      key,
      state: {
        init: (_, state) => pythonColors(state.doc),
        apply: (tr, colors) => (tr.docChanged ? pythonColors(tr.doc) : colors),
      },
      props: { decorations: (state) => key.getState(state) },
    })];
  },
});

/** Backspace at the start turns a caption or footnote back into a paragraph. */
function backToParagraph(editor: Editor, name: string): boolean {
  const { empty, $from } = editor.state.selection;
  return empty && $from.parentOffset === 0 && $from.parent.type.name === name && editor.commands.setNode("paragraph");
}

const Caption = Node.create({
  name: "caption",
  group: "block",
  content: "inline*",
  defining: true,
  parseHTML() {
    return [{ tag: "div[data-article-caption]" }, { tag: "figcaption" }];
  },
  renderHTML() {
    return ["div", { "data-article-caption": "" }, 0];
  },
  addKeyboardShortcuts() {
    return { Backspace: () => backToParagraph(this.editor, this.name) };
  },
});

const FootnoteRef = Node.create({
  name: "footnoteRef",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { label: { default: "1", parseHTML: (el) => el.getAttribute("data-footnote-ref"), renderHTML: () => ({}) } };
  },
  parseHTML() {
    return [{ tag: "span[data-footnote-ref]" }];
  },
  renderHTML({ node }) {
    return ["span", { "data-footnote-ref": node.attrs.label }, String(node.attrs.label)];
  },
});

const FootnoteDef = Node.create({
  name: "footnoteDef",
  group: "block",
  content: "inline*",
  defining: true,
  addAttributes() {
    return { label: { default: "1", parseHTML: (el) => el.getAttribute("data-footnote-def"), renderHTML: () => ({}) } };
  },
  parseHTML() {
    return [{ tag: "div[data-footnote-def]", contentElement: "div" }];
  },
  renderHTML({ node }) {
    return ["div", { "data-footnote-def": node.attrs.label }, ["span", { contenteditable: "false" }, `${node.attrs.label}.`], ["div", {}, 0]];
  },
  addKeyboardShortcuts() {
    return { Backspace: () => backToParagraph(this.editor, this.name) };
  },
  // Footnotes stay numbered 1, 2, 3 in the order the text mentions them,
  // whatever is added, moved or removed; ones not mentioned come after.
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("footnoteNumbers"),
      appendTransaction: (transactions, _old, state) => {
        if (!transactions.some((tr) => tr.docChanged)) return null;
        const refs: { pos: number; label: string }[] = [];
        const defs: { pos: number; label: string }[] = [];
        state.doc.descendants((node, pos) => {
          if (node.type.name === "footnoteRef") refs.push({ pos, label: String(node.attrs.label) });
          if (node.type.name === "footnoteDef") defs.push({ pos, label: String(node.attrs.label) });
        });
        const numbers = new Map<string, string>();
        for (const { label } of refs) if (!numbers.has(label)) numbers.set(label, String(numbers.size + 1));
        let next = numbers.size;
        const taken = new Set<string>();
        const tr = state.tr;
        const renumber = (pos: number, from: string, to: string) => {
          if (from !== to) tr.setNodeAttribute(pos, "label", to);
        };
        for (const { pos, label } of refs) renumber(pos, label, numbers.get(label)!);
        for (const { pos, label } of defs) {
          // A second text for the same footnote (a pasted copy) gets its own number.
          const number = numbers.has(label) && !taken.has(label) ? numbers.get(label)! : String(++next);
          taken.add(label);
          renumber(pos, label, number);
        }
        return tr.docChanged ? tr : null;
      },
    })];
  },
});

const inCell = (editor: Editor) => editor.isActive("tableCell") || editor.isActive("tableHeader");

/** A cell is one paragraph, since a table row is one line of Markdown: Enter
 * starts a new line inside it. */
const CellKeys = Extension.create({
  name: "articleCellKeys",
  priority: 1000,
  addKeyboardShortcuts() {
    return { Enter: () => inCell(this.editor) && this.editor.commands.setHardBreak() };
  },
});

/** Pasted Markdown becomes formatting. Ctrl/Cmd+Shift+V pastes it as typed,
 * and text copied with its formatting (a web page) already has it. */
const PasteMarkdown = Extension.create({
  name: "pasteMarkdown",
  addProseMirrorPlugins() {
    let shift = false;
    return [new Plugin({
      key: new PluginKey("pasteMarkdown"),
      props: {
        handleDOMEvents: {
          keydown: (_view, event) => {
            shift = event.shiftKey;
            return false;
          },
          keyup: (_view, event) => {
            shift = event.shiftKey;
            return false;
          },
        },
        handlePaste: (_view, event) => {
          const text = event.clipboardData?.getData("text/plain") ?? "";
          if (shift || event.clipboardData?.getData("text/html") || !looksLikeMarkdown(text)) return false;
          if (this.editor.isActive("codeBlock") || inCell(this.editor)) return false;
          return this.editor.commands.insertContent(markdownToDoc(text).content ?? []);
        },
      },
    })];
  },
});

export function articleExtensions(): Extensions {
  return [
    Code,
    BulletList.extend({
      addInputRules() {
        return [wrappingInputRule({ find: /^\s*(-)\s$/, type: this.type })];
      },
    }),
    OrderedList.extend({
      addInputRules() {
        return [wrappingInputRule({ find: /^1\.\s$/, type: this.type })];
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: "paragraph" }),
    TableCell.extend({ content: "paragraph" }),
    Caption,
    FootnoteRef,
    FootnoteDef,
    CellKeys,
    PasteMarkdown,
    PythonColors,
    // Somewhere to go on writing after a block that has no "after" to click.
    TrailingNode.configure({
      notAfter: ["heading", "bulletList", "orderedList", "taskList", "blockquote", "caption", "footnoteDef"],
    }),
  ];
}

/** Puts a footnote mark at the cursor and its (empty) text at the end of the
 * article, with the cursor there to write it. */
export function addFootnote(editor: Editor): void {
  editor.chain().focus().command(({ tr, state, dispatch }) => {
    if (!dispatch) return true;
    let highest = 0;
    state.doc.descendants((node) => {
      if (node.type.name.startsWith("footnote")) highest = Math.max(highest, Number(node.attrs.label) || 0);
    });
    const label = String(highest + 1);
    // Marked where the selected words end, not in their place.
    tr.insert(state.selection.to, state.schema.nodes.footnoteRef.create({ label }));
    // After the last footnote or text; blank lines at the end stay last.
    let end = tr.doc.content.size;
    for (let i = tr.doc.childCount - 1; i > 0; i--) {
      const last = tr.doc.child(i);
      if (last.type.name !== "paragraph" || last.childCount) break;
      end -= last.nodeSize;
    }
    tr.insert(end, state.schema.nodes.footnoteDef.create({ label }));
    tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView();
    return true;
  }).run();
}

/** A caption: under the picture or table the cursor is at, or else the
 * line itself, turned into one or back. */
export function addCaption(editor: Editor): void {
  const { $from } = editor.state.selection;
  const inTable = inCell(editor);
  const pictureLine = $from.parent.type.name === "paragraph" && $from.parent.childCount > 0
    && $from.parent.content.content.every((n) => n.type.name === "grampsImage" || !n.text?.trim());
  if (!inTable && !pictureLine) {
    editor.chain().focus().toggleNode("caption", "paragraph").run();
    return;
  }
  let depth = $from.depth;
  if (inTable) while ($from.node(depth).type.name !== "table") depth--;
  const after = $from.after(depth);
  editor.chain().focus().insertContentAt(after, { type: "caption" }).setTextSelection(after + 1).run();
}
