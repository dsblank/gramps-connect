// Citation templates written with the tree's part names
// (Preferences > Citations > Parts of a pasted citation): `Web address`
// instead of `attribute_list['URL'].value`. Templates are still stored as
// paths, so older versions of the app, the server and other tools read
// them unchanged; the editor and the format list show and take names,
// and saving turns them back into paths. Anything a part doesn't name (a
// function, an unnamed attribute, a path through another record) stays
// a path, which still works -- names are a way to write paths, not a
// replacement for them.
import type { CitationElement } from "./displaySettings";
import { partKey, pathTarget, type Line } from "./citationPaste";

/** Where part `key` is kept, as the source line writes it: a source
 * field or attribute, or the repository's name or call number. The
 * citation line writes a source part with "source." before it. */
export function partPathOn(key: string, line: Line): string | null {
  const attr = /^(source|citation):attr:(.+)$/.exec(key);
  const side = key.startsWith("citation:") ? "citation" : "source";
  if (side === "citation" && line === "source") return null;
  const prefix = side === "source" && line === "citation" ? "source." : "";
  if (attr) return `${prefix}attribute_list['${attr[2].replace(/'/g, "\\'")}'].value`;
  if (key === "repo:name") return `${prefix}repositories[0].name`;
  if (key === "repo:call") return `${prefix}reporef_list[0].call_number`;
  return `${prefix}${key.split(":")[1]}`;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The part `name` stands for on `line`: the citation line's own parts
 * first, then the source's. */
function partNamed(name: string, line: Line, parts: CitationElement[]): CitationElement | null {
  const on = (side: "source" | "citation") => parts.find((p) => same(p.name, name) && (p.key.startsWith("citation:") ? "citation" : "source") === side);
  return line === "source" ? on("source") ?? null : on("citation") ?? on("source") ?? null;
}

/** The path `expr` stands for on `line`: a part's path when it's a
 * part's name, else `expr` itself. */
export function exprFromName(expr: string, line: Line, parts: CitationElement[]): string {
  const part = partNamed(expr, line, parts);
  return (part && partPathOn(part.key, line)) ?? expr;
}

/** The name `expr` can be written as on `line`: the name of the part it
 * keeps, when writing that name gives the same part back; else null. */
export function nameForExpr(expr: string, line: Line, parts: CitationElement[]): string | null {
  const target = pathTarget(expr, line);
  if (!target) return null;
  const key = partKey(target);
  const part = parts.find((p) => p.key === key);
  if (!part || partNamed(part.name, line, parts)?.key !== key) return null;
  // A name that reads as template syntax can't stand in backticks.
  return /[`[\]*\\]/.test(part.name) ? null : part.name;
}

/** `template` (one line) with each backticked expression replaced by
 * `swap`'s answer, leaving the rest -- escapes, brackets, markup -- as is. */
function swapExpressions(template: string, swap: (expr: string) => string): string {
  let out = "";
  let i = 0;
  while (i < template.length) {
    const ch = template[i];
    if (ch === "\\") {
      out += template.slice(i, i + 2);
      i += 2;
    } else if (ch === "`") {
      const close = template.indexOf("`", i + 1);
      if (close < 0) return out + template.slice(i);
      const expr = template.slice(i + 1, close);
      const swapped = swap(expr.trim());
      out += "`" + (swapped === expr.trim() ? expr : swapped) + "`";
      i = close + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

/** A stored template line as the editor shows it: paths a part names
 * written as the part's name. */
export function lineToNames(template: string, line: Line, parts: CitationElement[]): string {
  return swapExpressions(template, (expr) => nameForExpr(expr, line, parts) ?? expr);
}

/** A template line as written in the editor, as it's stored: part names
 * written as their paths. */
export function lineFromNames(template: string, line: Line, parts: CitationElement[]): string {
  return swapExpressions(template, (expr) => exprFromName(expr, line, parts));
}

/** Both lines of a template, as the editor shows them. */
export function templateToNames<T extends { source: string; citation: string }>(template: T, parts: CitationElement[]): T {
  return { ...template, source: lineToNames(template.source, "source", parts), citation: lineToNames(template.citation, "citation", parts) };
}

/** Both lines of a template, as stored. */
export function templateFromNames<T extends { source: string; citation: string }>(template: T, parts: CitationElement[]): T {
  return { ...template, source: lineFromNames(template.source, "source", parts), citation: lineFromNames(template.citation, "citation", parts) };
}

/** The part names `line` can use, for Tab completion: each with the path
 * it stands for. */
export function namesForLine(line: Line, parts: CitationElement[]): { name: string; path: string }[] {
  return parts
    .map((p) => ({ name: p.name, path: partPathOn(p.key, line), ok: nameForExpr(partPathOn(p.key, line) ?? "", line, parts) === p.name }))
    .filter((x): x is { name: string; path: string; ok: true } => !!x.path && x.ok)
    .map(({ name, path }) => ({ name, path }));
}
