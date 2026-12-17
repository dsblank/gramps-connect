#!/usr/bin/env node
// Collect every string Gramps Connect shows through t(), so each language's
// own catalog (app/public/lang/app/{lang}.json) can be checked against it.
//
// Found by parsing app/src (TypeScript/JSX turned into plain JavaScript by
// Vite's own esbuild step, then parsed with Vite's parseAst), not by regex:
//  - t("text"), including both arms of t(cond ? "a" : "b")
//  - N_("text"): marks text kept in a list or setting and translated later
//    by a t(variable) call, the same convention as gettext's N_()
//  - tNodes("text", {...}): a sentence with elements inside it
//
// t(variable) calls can't be followed; their text must be marked with N_()
// where it's written. `--calls` lists those call sites.
//
// Usage:
//   node scripts/i18n-extract.mjs                # JSON list of strings
//   node scripts/i18n-extract.mjs --calls        # t(variable) call sites
//   node scripts/i18n-extract.mjs --missing de   # strings with no German
//     (includes Gramps' own words, which the server translates; the
//     appCatalogs test leaves those out)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "app", "src");

function loadVite() {
  return import("vite");
}

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "testUtils") continue;
      out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(name) && !/\.(test|d)\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

/** The strings a t()/N_() argument can be, or null if it isn't only literals. */
function literalTexts(node) {
  if (node.type === "Literal" && typeof node.value === "string") return [node.value];
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return [node.quasis[0].value.cooked];
  if (node.type === "ConditionalExpression") {
    const a = literalTexts(node.consequent);
    const b = literalTexts(node.alternate);
    return a && b ? [...a, ...b] : null;
  }
  // "a long sentence " + "split over lines"
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const a = literalTexts(node.left);
    const b = literalTexts(node.right);
    return a?.length === 1 && b?.length === 1 ? [a[0] + b[0]] : null;
  }
  return null;
}

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) child.forEach((c) => walk(c, visit));
    else if (child && typeof child === "object" && typeof child.type === "string") walk(child, visit);
  }
}

/** { strings: Map<text, [file, ...]>, calls: ["file  t(expr)", ...] } */
export async function extract() {
  const { transformWithEsbuild, parseAst } = await loadVite();
  const strings = new Map();
  const calls = [];
  for (const file of sourceFiles(SRC)) {
    const where = relative(ROOT, file);
    const { code } = await transformWithEsbuild(readFileSync(file, "utf8"), file, { jsx: "automatic" });
    walk(parseAst(code), (node) => {
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      const name = node.callee.name;
      if (!["t", "N_", "tNodes"].includes(name) || node.arguments.length === 0) return;
      const texts = literalTexts(node.arguments[0]);
      if (texts) {
        for (const s of texts) {
          if (!strings.has(s)) strings.set(s, []);
          if (!strings.get(s).includes(where)) strings.get(s).push(where);
        }
      } else if (name === "t") {
        const arg = node.arguments[0];
        calls.push(`${where}  t(${code.slice(arg.start, arg.end)})`);
      }
    });
  }
  return { strings, calls };
}

/** The app's own catalog for a language ({} if there isn't one yet). */
export function readCatalog(lang) {
  try {
    return JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", "app", `${lang}.json`), "utf8"));
  } catch {
    return {};
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { strings, calls } = await extract();
  const arg = process.argv[2];
  if (arg === "--calls") {
    console.log(calls.join("\n"));
  } else if (arg === "--missing") {
    const lang = process.argv[3];
    const catalog = readCatalog(lang);
    const missing = [...strings.keys()].filter((s) => !catalog[s]).sort();
    console.log(JSON.stringify(missing, null, 1));
    console.error(`${missing.length} of ${strings.size} strings aren't in the ${lang} app catalog (Gramps' own words among them come from the server)`);
  } else {
    console.log(JSON.stringify([...strings.keys()].sort(), null, 1));
  }
}
