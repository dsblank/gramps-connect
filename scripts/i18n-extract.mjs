#!/usr/bin/env node
// Collect every string Gramps Connect shows through t(), so each language's
// own catalog (app/public/lang/app/{lang}.json) can be checked against it.
//
// Found by parsing app/src (TypeScript/JSX turned into plain JavaScript by
// Vite's own esbuild step, then parsed with Vite's parseAst), not by regex:
//  - t("text"), including both arms of t(cond ? "a" : "b")
//  - tx("context", "text"): text that means something else elsewhere, kept
//    under "context\u0004text" (gettext's own separator)
//  - N_("text"): marks text kept in a list or setting and translated later
//    by a t(variable) call, the same convention as gettext's N_()
//  - tNodes("text", {...}): a sentence with elements inside it
//  - the story editor's words: its package's English lists
//    (packages/story/src/editor), and say("text") in components/story. Only
//    languages the package has no words for take these from the catalogs
//    (components/story/storyStrings.ts), so only their catalogs need them.
//
// t(variable) calls can't be followed; their text must be marked with N_()
// where it's written. `--calls` lists those call sites.
//
// Usage:
//   node scripts/i18n-extract.mjs                # JSON list of strings
//   node scripts/i18n-extract.mjs --calls        # t(variable) call sites
//   node scripts/i18n-extract.mjs --missing de   # strings with no German
//   node scripts/i18n-extract.mjs --vocabulary   # Gramps' words the app shows, as JSON
//   node scripts/i18n-extract.mjs --template     # rewrite app/public/lang/app/en.json
//   node scripts/i18n-extract.mjs --status       # how much each language covers, as JSON
//   node scripts/i18n-extract.mjs --where de "Clear" "Birth"
//                                  # where each word's German comes from
//   node scripts/i18n-extract.mjs --lowercased   # translated text lowercased
//   node scripts/i18n-extract.mjs --merge FILE... [LANG] [--write]
//                                  # check suggestions from the app's "Help
//                                  # translate" copy; --write applies them
//
// --missing leaves out Gramps' own words (i18n.ts's desktopStrings), which
// the server translates. --where reads Gramps' own catalog from a sibling
// ../gramps checkout (po/{lang}.po) when there is one; the server uses
// whichever Gramps it has installed, so that's a close guess, not a promise.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

/** gettext's separator between a context and its text (app/src/i18n/marker.ts). */
const CONTEXT_SEPARATOR = "\u0004";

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

/** The story package's English lists, which storyStrings.ts puts through t(). */
const STORY_LISTS = [
  ["strings.ts", "EDITOR_ENGLISH"],
  ["mapEditorStrings.ts", "MAP_EDITOR_ENGLISH"],
].map(([file, list]) => [join(ROOT, "packages", "story", "src", "editor", file), list]);

/** { strings: Map<text, [file, ...]>, calls: ["file  t(expr)", ...],
 * story: Set of the texts only the story editor shows } */
export async function extract() {
  const { transformWithEsbuild, parseAst } = await loadVite();
  const strings = new Map();
  const calls = [];
  const story = new Map();
  const addStory = (text, where) => story.set(text, [...new Set([...(story.get(text) ?? []), where])]);
  for (const [file, list] of STORY_LISTS) {
    const { code } = await transformWithEsbuild(readFileSync(file, "utf8"), file, {});
    walk(parseAst(code), (node) => {
      if (node.type !== "VariableDeclarator" || node.id.name !== list || node.init?.type !== "ObjectExpression") return;
      for (const prop of node.init.properties) {
        for (const text of (prop.value && literalTexts(prop.value)) ?? []) addStory(text, relative(ROOT, file));
      }
    });
  }
  for (const file of sourceFiles(SRC)) {
    const where = relative(ROOT, file);
    const { code } = await transformWithEsbuild(readFileSync(file, "utf8"), file, { jsx: "automatic" });
    walk(parseAst(code), (node) => {
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      const name = node.callee.name;
      if (name === "say" && where.startsWith(join("app", "src", "components", "story"))) {
        for (const text of (node.arguments[0] && literalTexts(node.arguments[0])) ?? []) addStory(text, where);
        return;
      }
      if (!["t", "tx", "N_", "tNodes"].includes(name) || node.arguments.length === 0) return;
      // tx(context, text): kept under "context<EOT>text", as the catalogs have it.
      if (name === "tx") {
        const contexts = literalTexts(node.arguments[0]);
        const texts = node.arguments[1] ? literalTexts(node.arguments[1]) : null;
        if (contexts && texts) {
          for (const c of contexts) for (const text of texts) {
            const key = c + CONTEXT_SEPARATOR + text;
            if (!strings.has(key)) strings.set(key, []);
            if (!strings.get(key).includes(where)) strings.get(key).push(where);
          }
        } else {
          calls.push(`${where}  tx(${code.slice(node.arguments[0].start, node.arguments[node.arguments.length - 1].end)})`);
        }
        return;
      }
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
  const storyOnly = new Set([...story.keys()].filter((s) => !strings.has(s)));
  for (const s of storyOnly) strings.set(s, story.get(s));
  return { strings, calls, story: storyOnly };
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
  const contexts = {};
  walk(parseAst(code), (node) => {
    if (node.type !== "VariableDeclarator" || node.id.type !== "Identifier" || !node.init) return;
    if (node.id.name === "desktopContexts" && node.init.type === "ObjectExpression") {
      for (const prop of node.init.properties) {
        const key = prop.key?.type === "Identifier" ? prop.key.name : prop.key?.value;
        if (typeof key === "string" && prop.value?.type === "Literal") contexts[key] = prop.value.value;
      }
    }
    // "text", or N_("text") for a word no t() in the code shows by name.
    const strings = (arr) => arr.elements.flatMap((e) => {
      const text = e?.type === "CallExpression" && e.callee.name === "N_" ? e.arguments[0] : e;
      return text?.type === "Literal" && typeof text.value === "string" ? [text.value] : [];
    });
    if (node.id.name === "listedDesktopStrings" && node.init.type === "ArrayExpression") listed.push(...strings(node.init));
    if (node.id.name === "desktopOverrides" && node.init.type === "NewExpression" && node.init.arguments[0]?.type === "ArrayExpression") {
      overrides.push(...strings(node.init.arguments[0]));
    }
  });
  const shapes = JSON.parse(readFileSync(join(SRC, "data", "grampsRecordShapes.json"), "utf8"));
  const typeNames = Object.values(shapes.type_names).flatMap((names) => Object.values(names));
  return { desktop: new Set([...listed, ...typeNames]), overrides: new Set(overrides), contexts };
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

/** Gramps' words from its latest catalog, as bootstrap-translations.py wrote them. */
function readLatestGramps(lang) {
  try {
    return JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", "gramps", `${lang}.json`), "utf8"));
  } catch {
    return {};
  }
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
  // Gramps' latest catalog (app/public/lang/gramps/, from Weblate) first; a
  // sibling checkout's po only for a word that file lacks.
  const gramps = { ...grampsCatalog(lang), ...readLatestGramps(lang) };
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

/** What stands for CONTEXT_SEPARATOR in the catalog files: "␄", the visible
 * symbol for it, since translation tools such as Weblate refuse a control
 * character in a key (app/src/i18n/marker.ts's FILE_CONTEXT_SEPARATOR). */
const FILE_CONTEXT_SEPARATOR = "\u2404";
const toFileKey = (key) => key.split(CONTEXT_SEPARATOR).join(FILE_CONTEXT_SEPARATOR);
const fromFileKey = (key) => key.split(FILE_CONTEXT_SEPARATOR).join(CONTEXT_SEPARATOR);

/** A catalog as its file holds it: keys in file form, sorted, one per line. */
export function catalogFileText(catalog) {
  const keys = Object.keys(catalog).map(toFileKey).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(Object.fromEntries(keys.map((k) => [k, catalog[fromFileKey(k)]])), null, 1) + "\n";
}

/** The app's own catalog for a language ({} if there isn't one yet), with
 * the keys the app looks up. */
export function readCatalog(lang) {
  try {
    const entries = JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", "app", `${lang}.json`), "utf8"));
    return Object.fromEntries(Object.entries(entries).map(([k, v]) => [fromFileKey(k), v]));
  } catch {
    return {};
  }
}

/** The English template translators work from (app/public/lang/app/en.json,
 * Weblate's "monolingual base language file"): every key a language's own
 * catalog may hold, each with the English it shows. That is the app's own
 * text plus the Gramps words a catalog may override (desktopOverrides), so
 * a translation tool that rewrites a catalog keeps those entries. A key
 * with a context ("source code\u0004Code") shows the text after it. Keys
 * are as the app looks them up; catalogFileText() writes the file. */
export function templateCatalog(strings, desktop, overrides) {
  const keys = [...strings.keys()].filter((s) => !desktop.has(s) || overrides.has(s));
  return Object.fromEntries(keys.map((k) => [k, k.split(CONTEXT_SEPARATOR).at(-1)]));
}

export const TEMPLATE_PATH = join(ROOT, "app", "public", "lang", "app", "en.json");

/** The placeholders ({name}, %s, %d) in a text, sorted, so two wordings can be compared. */
function placeholders(text) {
  return (text.match(/\{[^{}]*\}|%[sd]/g) ?? []).sort().join(" ");
}

/** A suggestions file as {language, own: {key: text}, places: {key: screen}},
 * whichever form it is in: what "Copy my suggestions" writes now (a language
 * and a list of {english, context?, text, seen_on?}), or the older flat
 * {english: text} with a "_seen_on" map. A key is the English text, or
 * "context\u0004english" for a text with a context. */
export function readSuggestionFile(content) {
  if (Array.isArray(content?.suggestions)) {
    const own = {};
    const places = {};
    for (const { english, context, text, seen_on: seenOn } of content.suggestions) {
      if (typeof english !== "string") continue;
      const key = context ? context + CONTEXT_SEPARATOR + english : english;
      own[key] = text;
      if (seenOn) places[key] = seenOn;
    }
    return { language: content.language, own, places };
  }
  const { _seen_on: places = {}, ...own } = content ?? {};
  return { language: undefined, own, places };
}

/** A key as it reads in a message: "context / english". */
const shownKey = (key) => key.replace(CONTEXT_SEPARATOR, " / ");

/** Put several suggestion files together. Where two files give the same
 * English text different wording, neither is taken: it is listed as a
 * conflict for a person to settle. The same wording twice counts once. */
export function combineSuggestions(files) {
  const combined = {};
  const seenOn = {};
  const wordings = {};
  for (const { name, content } of files) {
    const { own, places } = readSuggestionFile(content);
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

/** The Gramplet Store entries' names and descriptions, by English text, with
 * what each says in `lang` now: {english -> [{id, field, current}]}. */
export function storeTexts(lang) {
  const found = new Map();
  const dir = join(ROOT, "gramplet-store", "source");
  let ids = [];
  try {
    ids = readdirSync(dir);
  } catch {
    return found;
  }
  for (const id of ids) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(join(dir, id, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    for (const field of ["name", "description"]) {
      const english = manifest[field];
      if (typeof english !== "string" || !english) continue;
      if (!found.has(english)) found.set(english, []);
      found.get(english).push({ id, field, current: manifest.translations?.[lang]?.[field] });
    }
  }
  return found;
}

/** Writes accepted Store-entry suggestions into their manifests. Their versions
 * stay: a translation isn't a new version of the Gramplet. Returns the ids written. */
export function writeStoreTranslations(accepted, lang) {
  const byId = new Map();
  for (const { text, store = [] } of accepted) {
    for (const { id, field } of store) {
      if (!byId.has(id)) byId.set(id, {});
      byId.get(id)[field] = text;
    }
  }
  for (const [id, fields] of byId) {
    const path = join(ROOT, "gramplet-store", "source", id, "manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.translations = { ...(manifest.translations ?? {}), [lang]: { ...(manifest.translations?.[lang] ?? {}), ...fields } };
    writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
  }
  return [...byId.keys()];
}

/** Check suggested translations (the file the app's "Help translate" panel
 * copies: English text -> better wording) against the app's own text and
 * catalog. Returns what can be taken, with the wording it replaces, and what
 * can't, with the reason. Nothing is written here. */
export function checkSuggestions(file, strings, catalog, desktop, store = new Map()) {
  const { own: suggested, places: seenOn } = readSuggestionFile(file);
  const accepted = [];
  const rejected = [];
  for (const [english, text] of Object.entries(suggested)) {
    const reject = (reason) => rejected.push({ english, reason });
    if (typeof text !== "string" || !text.trim()) reject("empty");
    else if (!strings.has(english) && store.has(english)) {
      // A Gramplet Store entry's name or description: it belongs in that
      // entry's manifest (its `translations`), not in the app's catalog.
      const places = store.get(english);
      if (places.every((p) => p.current === text.trim())) reject("already the current translation");
      else accepted.push({ english, old: places[0].current ?? "", text: text.trim(), seenOn: seenOn[english] ?? "", store: places });
    } else if (!strings.has(english)) reject("this English text is not in the app (any more)");
    else if (desktop.has(english)) reject("a Gramps word: it comes from Gramps' own translation, not this app's");
    else if (placeholders(english) !== placeholders(text)) {
      reject(`the {placeholders} differ: ${placeholders(english) || "none"} vs ${placeholders(text) || "none"}`);
    } else if (catalog[english] === text.trim()) reject("already the current translation");
    else accepted.push({ english, old: catalog[english] ?? "", text: text.trim(), seenOn: seenOn[english] ?? "" });
  }
  return { accepted, rejected };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { strings, calls, story } = await extract();
  const arg = process.argv[2];
  if (arg === "--calls") {
    console.log(calls.join("\n"));
  } else if (arg === "--missing") {
    const lang = process.argv[3];
    const catalog = readCatalog(lang);
    const { desktop } = await desktopVocabulary();
    // Not the story editor's words where its package has the language.
    const packaged = existsSync(join(ROOT, "packages", "story", "src", "editor", "translations", `${lang.split("_")[0]}.ts`));
    const needed = [...strings.keys()].filter((s) => !desktop.has(s) && !(packaged && story.has(s)));
    const missing = needed.filter((s) => !catalog[s]).sort();
    console.log(JSON.stringify(missing, null, 1));
    console.error(`${missing.length} of ${needed.length} strings have no ${lang} translation (Gramps' own words come from the server)`);
  } else if (arg === "--template") {
    const { desktop, overrides } = await desktopVocabulary();
    const text = catalogFileText(templateCatalog(strings, desktop, overrides));
    writeFileSync(TEMPLATE_PATH, text);
    console.error(`wrote ${relative(ROOT, TEMPLATE_PATH)}: ${text.split("\n").length - 3} strings`);
  } else if (arg === "--status") {
    // How much of the app each language covers, as JSON for
    // scripts/translation-status.py: its own text (from its app catalog or
    // Gramps Web's), and the Gramps words it shows (Gramps' latest catalog).
    const { desktop, contexts } = await desktopVocabulary();
    // The story editor's words are counted apart, by the chart itself.
    const own = [...strings.keys()].filter((s) => !desktop.has(s) && !story.has(s));
    const grampsWords = [...strings.keys()].filter((s) => desktop.has(s));
    const locales = JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", "index.json"), "utf8"));
    const names = new Intl.DisplayNames(["en"], { type: "language" });
    const status = {};
    for (const lang of locales) {
      const app = readCatalog(lang);
      let web = {};
      try {
        web = JSON.parse(readFileSync(join(ROOT, "app", "public", "lang", `${lang}.json`), "utf8"));
      } catch { /* no Gramps Web catalog */ }
      // The latest catalog leaves out words a language spells as English
      // does ("Name" in German), so a sibling ../gramps checkout's po counts too.
      const gramps = { ...grampsCatalog(lang), ...readLatestGramps(lang) };
      const inGramps = (w) => gramps[contexts[w] ? `${contexts[w]}\u0004${w}` : w] || gramps[w];
      status[lang] = {
        name: names.of(lang.replace("_", "-")),
        own: [own.filter((s) => app[s] || web[s]).length, own.length],
        gramps: [grampsWords.filter(inGramps).length, grampsWords.length],
      };
    }
    console.log(JSON.stringify(status, null, 1));
  } else if (arg === "--vocabulary") {
    // Gramps' words the app shows, and the gettext context each is kept under
    // (scripts/bootstrap-translations.py reads this to pick them out of Gramps'
    // catalogs).
    const { desktop, overrides, contexts } = await desktopVocabulary();
    console.log(JSON.stringify({ words: [...desktop].sort(), overrides: [...overrides].sort(), contexts }, null, 1));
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
    const language = (f) => {
      try {
        return readSuggestionFile(JSON.parse(readFileSync(f, "utf8"))).language;
      } catch {
        return undefined;
      }
    };
    const lang = rest.find((a) => !a.endsWith(".json")) ?? files.map(language).find(Boolean)
      ?? basename(files[0] ?? "").match(/-([A-Za-z_]+)\.json$/)?.[1];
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
      console.log(`CONFLICT ${JSON.stringify(shownKey(english))}: not taken, decide between`);
      for (const { file, text } of wordings) console.log(`   ${file}: ${JSON.stringify(text)}`);
    }
    const { accepted, rejected } = checkSuggestions(combined, strings, catalog, desktop, storeTexts(lang));
    for (const { english, old, text, seenOn, store } of accepted) {
      const where = store ? `\n   Gramplet Store: ${store.map((p) => `${p.id} ${p.field}`).join(", ")}` : "";
      console.log(`${JSON.stringify(shownKey(english))}\n   was: ${JSON.stringify(old)}\n   now: ${JSON.stringify(text)}${seenOn ? `\n   seen on: ${seenOn}` : ""}${where}`);
    }
    for (const { english, reason } of rejected) console.log(`SKIPPED ${JSON.stringify(shownKey(english))}: ${reason}`);
    if (process.argv.includes("--write") && accepted.some((a) => a.store)) {
      const written = writeStoreTranslations(accepted.filter((a) => a.store), lang);
      console.error(`Gramplet Store: ${written.join(", ")} -- now run: npm --prefix app run build:gramplet-catalog`);
    }
    if (process.argv.includes("--write") && accepted.some((a) => !a.store)) {
      const next = { ...catalog };
      for (const { english, text, store } of accepted) if (!store) next[english] = text;
      writeFileSync(join(ROOT, "app", "public", "lang", "app", `${lang}.json`), catalogFileText(next));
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
