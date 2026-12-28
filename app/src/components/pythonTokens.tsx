// Python code in color, the same everywhere the app shows it: Gramplets'
// code and an article's code blocks. The colors are in
// pythonTokens.module.css, on an element with its `python` class.
import Prism from "prismjs";
import "prismjs/components/prism-python";
import { TABLE_LANGUAGE } from "../store/tableCode";
import classes from "./pythonTokens.module.css";

// Loaded on a page, Prism otherwise colors every code element in it by
// itself, the article editor's included, which would undo the editor's own.
Prism.manual = true;
export { Prism };

/** Whether an article's code block with this language is Python to color. */
export const isPython = (language: unknown) => [TABLE_LANGUAGE, "python", "py"].includes(String(language ?? "").toLowerCase());

/** The code in pieces, in order, each with the class that colors it. */
export function pythonPieces(code: string): { text: string; className?: string }[] {
  const out: { text: string; className?: string }[] = [];
  const walk = (token: string | Prism.Token | (string | Prism.Token)[], className?: string) => {
    if (typeof token === "string") out.push({ text: token, className });
    else if (Array.isArray(token)) token.forEach((t) => walk(t, className));
    else walk(token.content as Parameters<typeof walk>[0], `token ${token.type}`);
  };
  walk(Prism.tokenize(code, Prism.languages.python));
  return out;
}

export function PythonCode({ code }: { code: string }) {
  return (
    <pre className={classes.python}>
      <code>{pythonPieces(code).map(({ text, className }, i) => (className ? <span key={i} className={className}>{text}</span> : text))}</code>
    </pre>
  );
}
