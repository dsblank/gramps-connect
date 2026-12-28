// Markdown written elsewhere (pasted into an article) -> the article
// document of articleMarkdown.ts. This reads real Markdown, where "**" is
// bold and lines of a paragraph run together; articleMarkdown.ts reads the
// form articles are stored in, which has neither.
//
// Raw HTML stays as the text it is, and a picture from the web becomes a
// link to it: an article never loads anything from another site.
import { Marked, type Token, type Tokens } from "marked";
import { MEDIA_LINK_RE, isSafeExternalUrl, mediaLink, parseGrampsLink, type PmMark, type PmNode } from "./styledText";

const marked = new Marked({ gfm: true });

const BLOCK_SIGN = /^ {0,3}(#{1,6} \S|[-+*] \D|> |```|~~~|\|.+\|\s*$|\[\^[^\]\s]+\]: )/m;
const NUMBERED = /^ {0,3}1[.)] .+\n+ {0,3}2[.)] /m;
const INLINE_SIGN = /\*\*\S[^*\n]*\*\*|(?<!!)\[[^\]\n]+\]\((?:https?:|mailto:|gramps:)[^)\s]+\)/;

/** Whether pasted text was written as Markdown, rather than being ordinary
 * text with a stray sign in it ("* 1850", "12. Mai"). */
export function looksLikeMarkdown(text: string): boolean {
  return BLOCK_SIGN.test(text) || NUMBERED.test(text) || INLINE_SIGN.test(text);
}

const FOOTNOTE_LINE = /^\[\^([^\][\s]+)\]:[ \t]+(.*)$/;

export function markdownToDoc(markdown: string): PmNode {
  const { body, notes } = takeFootnotes(markdown.replace(/\r\n?/g, "\n"));
  const content = readBlocks(marked.lexer(body));
  for (const { label, text } of notes) {
    content.push(node("footnoteDef", inline(new marked.Lexer(marked.defaults).inlineTokens(text)), { label }));
  }
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** Footnote texts, taken out first: marked would read them as link
 * definitions. Birth marks ("* 1850") are kept from becoming lists. */
function takeFootnotes(markdown: string): { body: string; notes: { label: string; text: string }[] } {
  const notes: { label: string; text: string }[] = [];
  const body: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? null : mark;
    const m = fence || mark ? null : FOOTNOTE_LINE.exec(line);
    if (m) notes.push({ label: m[1], text: m[2] });
    else body.push(fence ? line : line.replace(/^(\s*)([*+])(?= \d)/, "$1\\$2"));
  }
  return { body: body.join("\n"), notes };
}

function node(type: string, content: PmNode[], attrs?: Record<string, unknown>): PmNode {
  return { type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
}

function readBlocks(tokens: Token[]): PmNode[] {
  const out: PmNode[] = [];
  const add = (block: PmNode) => {
    // Articles show paragraphs as lines, so the space Markdown leaves
    // between two of them is a blank line here.
    if (block.type === "paragraph" && out[out.length - 1]?.type === "paragraph") out.push({ type: "paragraph" });
    out.push(block);
  };
  for (const token of tokens) {
    switch (token.type) {
      case "heading":
        add(node("heading", inline(token.tokens), { level: (token as Tokens.Heading).depth }));
        break;
      case "paragraph":
      case "text":
        add(node("paragraph", inline(token.tokens ?? [token])));
        break;
      case "hr":
        add({ type: "horizontalRule" });
        break;
      case "blockquote":
        add(node("blockquote", atLeastOne(readBlocks(token.tokens ?? []))));
        break;
      case "code":
        add(node("codeBlock", token.text ? [{ type: "text", text: token.text }] : [], { language: (token as Tokens.Code).lang || null }));
        break;
      case "list": {
        const list = token as Tokens.List;
        // Tasks and plain items can share a Markdown list; here they're a list each.
        let from = 0;
        while (from < list.items.length) {
          const tasks = !!list.items[from].task;
          let to = from;
          while (to < list.items.length && !!list.items[to].task === tasks) to++;
          const items = list.items.slice(from, to).map((item) => {
            const content = readBlocks(item.tokens);
            if (content[0]?.type !== "paragraph") content.unshift({ type: "paragraph" });
            return node(tasks ? "taskItem" : "listItem", content, tasks ? { checked: !!item.checked } : undefined);
          });
          if (tasks) add(node("taskList", items));
          else if (list.ordered) add(node("orderedList", items, { start: (Number(list.start) || 1) + from }));
          else add(node("bulletList", items));
          from = to;
        }
        break;
      }
      case "table": {
        const table = token as Tokens.Table;
        const row = (type: string, cells: Tokens.TableCell[]) => node("tableRow", cells.map((cell, i) =>
          node(type, [node("paragraph", inline(cell.tokens))], table.align[i] ? { align: table.align[i] } : undefined)));
        add(node("table", [row("tableHeader", table.header), ...table.rows.map((cells) => row("tableCell", cells))]));
        break;
      }
      case "space":
      case "def":
      case "checkbox":
        break;
      default:
        // Raw HTML, or a kind this doesn't know: its own text, a line each.
        String(token.raw ?? "").trimEnd().split("\n").forEach((line, i) => {
          const block = node("paragraph", line ? [{ type: "text", text: line }] : []);
          if (i) out.push(block);
          else add(block);
        });
    }
  }
  return out;
}

const atLeastOne = (blocks: PmNode[]) => (blocks.length ? blocks : [{ type: "paragraph" }]);

function inline(tokens: Token[] | undefined, marks: PmMark[] = []): PmNode[] {
  const out: PmNode[] = [];
  const text = (value: string, extra: PmMark[] = []) => {
    const all = [...marks, ...extra];
    if (value) out.push(all.length ? { type: "text", text: value, marks: all } : { type: "text", text: value });
  };
  for (const token of tokens ?? []) {
    const withMark = (type: string) => out.push(...inline((token as Tokens.Strong).tokens, [...marks, { type }]));
    switch (token.type) {
      case "strong": withMark("bold"); break;
      case "em": withMark("italic"); break;
      case "del": withMark("strike"); break;
      case "codespan": text(token.text, [{ type: "code" }]); break;
      // A task's box, already read from its item.
      case "checkbox": break;
      case "br": out.push({ type: "hardBreak" }); break;
      case "link": {
        const href = (token as Tokens.Link).href;
        const usable = parseGrampsLink(href) || isSafeExternalUrl(href);
        out.push(...inline(token.tokens, usable ? [...marks, { type: "link", attrs: { href } }] : marks));
        break;
      }
      case "image": {
        const { href, text: alt } = token as Tokens.Image;
        const media = MEDIA_LINK_RE.exec(href)?.[1];
        if (media) out.push({ type: "grampsImage", attrs: { handle: media, link: mediaLink(media) } });
        else text(alt || href, isSafeExternalUrl(href) ? [{ type: "link", attrs: { href } }] : []);
        break;
      }
      default: {
        if ((token as Tokens.Text).tokens?.length) {
          out.push(...inline((token as Tokens.Text).tokens, marks));
          break;
        }
        // A paragraph's lines run together; footnote marks are in the text.
        const value = String((token.type === "escape" || token.type === "text" ? token.text : token.raw) ?? "").replace(/ *\n */g, " ");
        value.split(/(\[\^[^\][\s]+\])/).forEach((part, i) => {
          if (i % 2) out.push({ type: "footnoteRef", attrs: { label: part.slice(2, -1) } });
          else text(part);
        });
      }
    }
  }
  return out;
}
