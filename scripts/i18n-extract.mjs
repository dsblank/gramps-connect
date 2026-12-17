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
//   node scripts/i18n-extract.mjs --where de "Clear" "Birth"
//                                  # where each word's German comes from
//   node scripts/i18n-extract.mjs --lowercased   # translated text lowercased
//   node scripts/i18n-extract.mjs --merge FILE... [LANG] [--write]
//                                  # check suggestions from the app's "Help
//                                  # translate" download; --write applies them
//
// --missing leaves out Gramps' own words (i18n.ts's desktopStrings), which
// the server translates. --where reads Gramps' own catalog from a sibling
// ../gramps checkout (po/{lang}.po) when there is one; the server uses
// whichever Gramps it has installed, so that's a close guess, not a promise.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, dirname, basename } from "node:path";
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

/** Gramps' own words, as i18n.ts lists them: listedDesktopStrings plus
 * every Gramps type name, and the desktopOverrides the app catalog may
 * translate itself. Read from the source, so it can't drift from i18n.ts. */
export async function desktopVocabulary() {
  const { transformWithEsbuild, parseAst } = await loadVite();
  const file = join(SRC, "i18n", "i18n.ts");
  const { code } = await transformWithEsbuild(readFileSync(file, "utf8"), file, {});
  const listed = [];
  const overrides = [];
  walk(parseAst(code), (node) => {
    if (node.type !== "VariableDeclarator" || node.id.type !== "Identifier" || !node.init) return;
    const strings = (arr) => arr.elements.flatMap((e) => (e?.type === "Literal" && typeof e.value === "string" ? [e.value] : []));
    if (node.id.name === "listedDesktopStrings" && node.init.type === "ArrayExpression") listed.push(...strings(node.init));
    if (node.id.name === "desktopOverrides" && node.init.type === "NewExpression" && node.init.arguments[0]?.type === "ArrayExpression") {
      overrides.push(...strings(node.init.arguments[0]));
    }
  });
  const shapes = JSON.parse(readFileSync(join(SRC, "data", "grampsRecordShapes.json"), "utf8"));
  const typeNames = Object.values(shapes.type_names).flatMap((names) => Object.values(names));
  return { desktop: new Set([...listed, ...typeNames]), overrides: new Set(overrides) };
}

/** Gramps' own catalog for a language, from a sibling ../gramps checkout's
 * po/{lang}.po ({} if there's no checkout). Fuzzy and context-specific
 * entries are left out, as gettext's plain lookup does. */
export function grampsCatalog(lang) {
  let text;
  try {
    text = readFileSync(join(ROOT, "..", "gramps", "po", `${lang}.po`), "utf8");
  } catch {
    return {};
  }
  const unquote = (lines) => lines.map((l) => JSON.parse(l.slice(l.indexOf('"')))).join("");
  const catalog = {};
  for (const block of text.split(/\n\s*\n/)) {
    if (/^#,.*fuzzy/m.test(block) || /^msgctxt /m.test(block)) continue;
    const lines = block.split("\n").filter((l) => !l.startsWith("#"));
    const field = (name) => {
      const start = lines.findIndex((l) => l.startsWith(`${name} `));
      if (start < 0) return null;
      let end = start + 1;
      while (end < lines.length && lines[end].startsWith('"')) end++;
      return unquote(lines.slice(start, end));
    };
    const id = field("msgid");
    const str = field("msgstr") ?? field("msgstr[0]");
    if (id && str) catalog[id] = str;
  }
  return catalog;
}

/** Where each word's translation comes from, in the order setLanguage()
 * merges them (later wins): Gramps Web's words, the app catalog, then
 * Gramps' own words, except the few the app catalog may override. */
export async function whereFrom(lang, words) {
  const { desktop, overrides } = await desktopVocabulary();
  const web = (() => {
    try {
      return JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", `${lang}.json`), "utf8"));
    } catch {
      return {};
    }
  })();
  const app = readCatalog(lang);
  const gramps = grampsCatalog(lang);
  return words.map((word) => {
    const sources = [];
    if (web[word]) sources.push(["Gramps Web", web[word]]);
    if (app[word]) sources.push(["app catalog", app[word]]);
    if (desktop.has(word)) sources.push(["Gramps", gramps[word] ? gramps[word].replace("_", "") : "(from the server)"]);
    let shown = sources.at(-1) ?? null;
    if (overrides.has(word) && app[word]) shown = ["app catalog", app[word]];
    return { word, shown, sources };
  });
}

/** Translated text lowercased for display, which breaks German nouns
 * ("Hochzeit" -> "hochzeit"): t(...).toLowerCase() anywhere but a
 * comparison or a Map/Set key. Use lowerFirst() from i18n.ts instead. */
export async function lowercasedTranslations() {
  const { transformWithEsbuild, parseAst } = await loadVite();
  const found = [];
  const lowering = (n) => n?.type === "CallExpression" && n.callee.type === "MemberExpression"
    && ["toLowerCase", "toLocaleLowerCase"].includes(n.callee.property.name)
    && n.callee.object.type === "CallExpression" && n.callee.object.callee.type === "Identifier"
    && n.callee.object.callee.name === "t";
  for (const file of sourceFiles(SRC)) {
    const { code } = await transformWithEsbuild(readFileSync(file, "utf8"), file, { jsx: "automatic" });
    const allowed = new Set();
    walk(parseAst(code), (node) => {
      if (node.type === "BinaryExpression" && ["===", "!==", "==", "!="].includes(node.operator)) {
        allowed.add(node.left.start).add(node.right.start);
      }
      if (node.type === "CallExpression" && node.callee.type === "MemberExpression"
        && ["set", "has", "get", "add", "delete"].includes(node.callee.property.name) && node.arguments[0]) {
        allowed.add(node.arguments[0].start);
      }
      if (lowering(node) && !allowed.has(node.start)) {
        found.push(`${relative(ROOT, file)}  ${code.slice(node.start, node.end)}`);
      }
    });
  }
  return found;
}

/** The app's own catalog for a language ({} if there isn't one yet). */
export function readCatalog(lang) {
  try {
    return JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", "app", `${lang}.json`), "utf8"));
  } catch {
    return {};
  }
}

/** The {placeholders} in a text, sorted, so two wordings can be compared. */
function placeholders(text) {
  return (text.match(/\{[^{}]*\}/g) ?? []).sort().join(" ");
}

/** Put several suggestion files together. Where two files give the same
 * English text different wording, neither is taken: it is listed as a
 * conflict for a person to settle. The same wording twice counts once. */
export function combineSuggestions(files) {
  const combined = {};
  const seenOn = {};
  const wordings = {};
  for (const { name, content } of files) {
    const { _seen_on: places = {}, ...own } = content;
    for (const [english, text] of Object.entries(own)) {
      if (typeof text !== "string" || !text.trim()) continue;
      (wordings[english] ??= []).push({ file: name, text: text.trim() });
      if (places[english]) seenOn[english] = places[english];
    }
  }
  const conflicts = [];
  for (const [english, list] of Object.entries(wordings)) {
    if (new Set(list.map((w) => w.text)).size > 1) conflicts.push({ english, wordings: list });
    else combined[english] = list[0].text;
  }
  return { combined: { ...combined, _seen_on: seenOn }, conflicts };
}

/** Check suggested translations (the file the app's "Help translate" panel
 * downloads: English text -> better wording) against the app's own text and
 * catalog. Returns what can be taken, with the wording it replaces, and what
 * can't, with the reason. Nothing is written here. */
export function checkSuggestions(file, strings, catalog, desktop) {
  const { _seen_on: seenOn = {}, ...suggested } = file;
  const accepted = [];
  const rejected = [];
  for (const [english, text] of Object.entries(suggested)) {
    const reject = (reason) => rejected.push({ english, reason });
    if (typeof text !== "string" || !text.trim()) reject("empty");
    else if (!strings.has(english)) reject("this English text is not in the app (any more)");
    else if (desktop.has(english)) reject("a Gramps word: it comes from Gramps' own translation, not this app's");
    else if (placeholders(english) !== placeholders(text)) {
      reject(`the {placeholders} differ: ${placeholders(english) || "none"} vs ${placeholders(text) || "none"}`);
    } else if (catalog[english] === text.trim()) reject("already the current translation");
    else accepted.push({ english, old: catalog[english] ?? "", text: text.trim(), seenOn: seenOn[english] ?? "" });
  }
  return { accepted, rejected };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { strings, calls } = await extract();
  const arg = process.argv[2];
  if (arg === "--calls") {
    console.log(calls.join("\n"));
  } else if (arg === "--missing") {
    const lang = process.argv[3];
    const catalog = readCatalog(lang);
    const { desktop } = await desktopVocabulary();
    const needed = [...strings.keys()].filter((s) => !desktop.has(s));
    const missing = needed.filter((s) => !catalog[s]).sort();
    console.log(JSON.stringify(missing, null, 1));
    console.error(`${missing.length} of ${needed.length} strings have no ${lang} translation (Gramps' own words come from the server)`);
  } else if (arg === "--where") {
    const [lang, ...words] = process.argv.slice(3);
    for (const { word, shown, sources } of await whereFrom(lang, words)) {
      const used = strings.has(word) ? "" : "  (not in the app's code)";
      if (!shown) console.log(`${JSON.stringify(word)}: no ${lang} translation${used}`);
      else console.log(`${JSON.stringify(word)}: ${JSON.stringify(shown[1])}, from ${shown[0]}${used}`);
      for (const [from, text] of sources) if (from !== shown?.[0]) console.log(`    also ${from}: ${JSON.stringify(text)}`);
    }
  } else if (arg === "--merge") {
    // --merge FILE... [LANG] [--write]: LANG defaults to the one in the first
    // file's name (translation-suggestions-de.json). Shows the differences;
    // only --write changes the catalog.
    const rest = process.argv.slice(3).filter((a) => a !== "--write");
    const files = rest.filter((a) => a.endsWith(".json"));
    const lang = rest.find((a) => !a.endsWith(".json")) ?? basename(files[0] ?? "").match(/-([A-Za-z_]+)\.json$/)?.[1];
    if (!files.length || !lang) {
      console.error("usage: --merge FILE... [LANG] [--write]");
      process.exit(2);
    }
    const catalog = readCatalog(lang);
    const { desktop } = await desktopVocabulary();
    const { combined, conflicts } = combineSuggestions(
      files.map((f) => ({ name: basename(f), content: JSON.parse(readFileSync(f, "utf8")) })),
    );
    for (const { english, wordings } of conflicts) {
      console.log(`CONFLICT ${JSON.stringify(english)}: not taken, decide between`);
      for (const { file, text } of wordings) console.log(`   ${file}: ${JSON.stringify(text)}`);
    }
    const { accepted, rejected } = checkSuggestions(combined, strings, catalog, desktop);
    for (const { english, old, text, seenOn } of accepted) {
      console.log(`${JSON.stringify(english)}\n   was: ${JSON.stringify(old)}\n   now: ${JSON.stringify(text)}${seenOn ? `\n   seen on: ${seenOn}` : ""}`);
    }
    for (const { english, reason } of rejected) console.log(`SKIPPED ${JSON.stringify(english)}: ${reason}`);
    if (process.argv.includes("--write") && accepted.length) {
      const next = { ...catalog };
      for (const { english, text } of accepted) next[english] = text;
      const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      writeFileSync(join(ROOT, "app", "public", "lang", "app", `${lang}.json`), JSON.stringify(sorted, null, 1) + "\n");
    }
    console.error(`${accepted.length} to take, ${rejected.length} skipped, ${conflicts.length} in conflict${process.argv.includes("--write") ? " (written)" : " (use --write to apply)"}`);
  } else if (arg === "--lowercased") {
    const found = await lowercasedTranslations();
    console.log(found.join("\n"));
    console.error(`${found.length} place(s) lowercase translated text`);
  } else {
    console.log(JSON.stringify([...strings.keys()].sort(), null, 1));
  }
}
