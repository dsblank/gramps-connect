// Reading short pieces of Python-like text without running them.

/** `text` split at `separator` where it isn't inside quotes or brackets.
 * With `comments`, `#` to the end of its line is dropped. */
export function splitTopLevel(text: string, separator: string, { comments = false } = {}): string[] {
  const out: string[] = [];
  let current = "";
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < text.length) current += text[++i];
      else if (ch === quote) quote = "";
      continue;
    }
    if (comments && ch === "#") {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
      continue;
    }
    if (ch === separator && depth === 0) {
      out.push(current);
      current = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
    current += ch;
  }
  out.push(current);
  return out;
}

/** The text a quoted literal stands for, or null when it isn't one. */
export function unquote(literal: string): string | null {
  const m = /^(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)')$/.exec(literal.trim());
  return m ? (m[1] ?? m[2]).replace(/\\([\s\S])/g, (_, ch) => (ch === "n" ? "\n" : ch)) : null;
}
