// An article's text as it reads: headings, lists, tables, footnotes and the
// rest of what articleMarkdown.ts can hold, as plain React. Inline
// formatting, record links and pictures are drawn as in any note
// (related/NoteText.tsx).
import { useRef, type CSSProperties, type ReactNode } from "react";
import { Anchor } from "@mantine/core";
import { articleTextToDoc, footnotesOf, type Footnotes } from "../store/articleMarkdown";
import { isBibliographyMarker, parseCardBlock, parseMapBlock, type PmNode, type StyledText } from "../store/styledText";
import { TABLE_LANGUAGE } from "../store/tableCode";
import { linkWebAddresses } from "../store/webAddresses";
import { PythonCode, isPython } from "./pythonTokens";
import { NoteText, renderInlineNode } from "./related/NoteText";
import { ArticleCardView } from "./ArticleCardView";
import { ArticleTableView } from "./ArticleTableView";
import { PostMap } from "./PostMap";
import type { OnNavigate } from "./related/types";
import { t } from "../i18n/i18n";
import classes from "./articleText.module.css";

/** An article's text, whichever way it was written: an older one, from
 * before articles had blocks, is shown as the lines it is. */
export function ArticleText({ text, markdown, onNavigate }: { text: StyledText; markdown: boolean; onNavigate: OnNavigate }) {
  if (!markdown) return <NoteText text={text} onNavigate={onNavigate} postBlocks />;
  return <MarkdownArticle text={text} onNavigate={onNavigate} />;
}

function MarkdownArticle({ text, onNavigate }: { text: StyledText; onNavigate: OnNavigate }) {
  const root = useRef<HTMLDivElement>(null);
  const doc = articleTextToDoc(text);
  const footnotes = footnotesOf(doc);
  // Not <a href="#...">: the address's hash is the app's own navigation.
  const scrollTo = (attribute: string, number: number) => {
    root.current?.querySelector(`[${attribute}="${number}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const context: Context = { onNavigate, footnotes, toNote: (n) => scrollTo("data-note", n) };
  return (
    <div className={classes.article} ref={root}>
      {renderBlocks(doc.content, context)}
      {footnotes.notes.length > 0 && (
        <section className={classes.notes} aria-label={t("Footnotes")}>
          <ol>
            {footnotes.notes.map((note) => (
              <li key={note.label} value={note.number} data-note={note.number}>
                {renderInline(note.content, context)}{" "}
                <Anchor
                  component="button" type="button" underline="never" style={{ font: "inherit" }}
                  aria-label={t("Back to the text")} title={t("Back to the text")}
                  onClick={() => scrollTo("data-mark", note.number)}
                >
                  ↩
                </Anchor>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

interface Context {
  onNavigate: OnNavigate;
  footnotes: Footnotes;
  toNote: (number: number) => void;
}

function renderInline(content: PmNode[] | undefined, context: Context): ReactNode[] {
  return linkWebAddresses(content ?? []).map((node, i) => {
    if (node.type === "hardBreak") return <br key={i} />;
    if (node.type === "footnoteRef") {
      const number = context.footnotes.numbers.get(String(node.attrs?.label ?? "")) ?? 0;
      return (
        <Anchor
          key={i} component="button" type="button" className={classes.footnoteMark} data-mark={number}
          aria-label={t("Footnote %s").replace("%s", String(number))}
          onClick={(e) => {
            e.stopPropagation();
            context.toNote(number);
          }}
        >
          {number}
        </Anchor>
      );
    }
    return renderInlineNode(node, context.onNavigate, i);
  });
}

function renderBlocks(blocks: PmNode[] | undefined, context: Context): ReactNode[] {
  return (blocks ?? []).map((block, i) => renderBlock(block, i, context));
}

function renderBlock(block: PmNode, key: number, context: Context): ReactNode {
  const inline = () => renderInline(block.content, context);
  const inner = () => renderBlocks(block.content, context);
  switch (block.type) {
    case "paragraph": {
      if (isBibliographyMarker(block)) return <p key={key}><em style={{ opacity: 0.6 }}>{t("The sources are listed here in the PDF.")}</em></p>;
      const map = parseMapBlock(block);
      if (map) return <div key={key}><PostMap place={map.place} /></div>;
      const card = parseCardBlock(block);
      if (card) return <ArticleCardView key={key} type={card.type} handle={card.handle} onNavigate={context.onNavigate} />;
      return <p key={key}>{block.content?.length ? inline() : <br />}</p>;
    }
    case "heading": {
      const Heading = `h${Math.min(6, Math.max(1, Number(block.attrs?.level ?? 1)))}` as "h1";
      return <Heading key={key}>{inline()}</Heading>;
    }
    case "caption":
      return <div key={key} className={classes.caption}>{inline()}</div>;
    case "horizontalRule":
      return <hr key={key} />;
    case "blockquote":
      return <blockquote key={key}>{inner()}</blockquote>;
    case "bulletList":
      return <ul key={key}>{inner()}</ul>;
    case "orderedList":
      return <ol key={key} start={Number(block.attrs?.start ?? 1)}>{inner()}</ol>;
    case "listItem":
      return <li key={key}>{inner()}</li>;
    case "taskList":
      return <ul key={key} data-type="taskList">{inner()}</ul>;
    case "taskItem":
      return (
        <li key={key}>
          <label><input type="checkbox" checked={!!block.attrs?.checked} disabled readOnly /></label>
          <div>{inner()}</div>
        </li>
      );
    case "codeBlock": {
      const code = (block.content ?? []).map((n) => n.text).join("");
      if (block.attrs?.language === TABLE_LANGUAGE) return <ArticleTableView key={key} code={code} onNavigate={context.onNavigate} />;
      if (isPython(block.attrs?.language)) return <PythonCode key={key} code={code} />;
      return <pre key={key}><code>{code}</code></pre>;
    }
    case "table": {
      const [head, ...rows] = block.content ?? [];
      const cells = (row: PmNode) => (row.content ?? []).map((cell, i) => {
        const Cell = cell.type === "tableHeader" ? "th" : "td";
        const style = cell.attrs?.align ? { textAlign: cell.attrs.align } as CSSProperties : undefined;
        return <Cell key={i} style={style}>{renderBlocks(cell.content, context)}</Cell>;
      });
      return (
        <div key={key} className={classes.tableScroll}>
          <table>
            {head && <thead><tr>{cells(head)}</tr></thead>}
            <tbody>{rows.map((row, i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    // Shown together at the end.
    case "footnoteDef":
      return null;
    default:
      return <div key={key}>{inner()}</div>;
  }
}
