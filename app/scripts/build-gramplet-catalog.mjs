// Aggregates gramplet-store/source/<slug>/{manifest.json,gramplet.py,icon.*} (one
// folder per published Gramplet -- see that directory's own README) into a
// single gramplet-store/catalog.json: a plain JSON array of CatalogEntry
// objects (app/src/pyodidePoc/types.ts), each manifest's fields plus its
// code inlined and, if present, an iconUrl pointing at gramplet-store/
// icons/<id>.<ext>. An entry with a screenshot.png gets a screenshot (small
// and full size) instead: see scripts/store-screenshots.py, which makes them.
//
// NOT part of `npm install`/the app build (see package.json's own
// "postinstall", which is copy-wasm.mjs, not this) -- gramplet-store/ ships
// independently of the app itself, published as static files (GitHub
// Pages) and fetched by the running app over plain fetch() at runtime, so
// there's nothing here for Vite to bundle. Run by hand (or a small CI step
// on push to gramplet-store/**) after adding/editing an entry:
//
//   node app/scripts/build-gramplet-catalog.mjs
//
// Fails loudly (throws, non-zero exit) on a malformed entry rather than
// skipping it -- unlike grampletMedia.ts's fetchGramplets(), which skips a
// bad *tree* manifest so one bad row doesn't sink a live user's whole
// panel, this only ever runs at author/publish time, where surfacing a
// mistake immediately is more useful than silently publishing a broken
// catalog entry.
import esbuild from "esbuild";
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createHash } from "node:crypto";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repoRoot = path.dirname(appDir);
const storeDir = path.join(repoRoot, "gramplet-store");
const iconsDir = path.join(storeDir, "icons");
// Made from each entry's screenshot.png by scripts/store-screenshots.py; this
// build only checks they're there and up to date.
const screenshotsDir = path.join(storeDir, "screenshots");
const MAX_SMALL_SCREENSHOT = 100 * 1024;
const MAX_FULL_SCREENSHOT = 1024 * 1024;
// The listing (metadata only, no code) and one zip per entry version
// (MULTIFILE_GRAMPLETS_PLAN.md). A published zip is never replaced.
const listingsDir = path.join(storeDir, "listings");
const downloadDir = path.join(storeDir, "download");
// Each entry's help, all languages: <id>.json.
const readmeDir = path.join(listingsDir, "readme");
// The entries themselves, one folder each.
const sourceDir = path.join(storeDir, "source");

// The app's own validator for the window-Gramplet fields (kind/
// category/allowChanges), so a Store entry and a tree manifest are held to the same
// rules. grampletManifest.ts has no runtime imports, so a bundle-free
// esbuild transform plus a data: URL import loads it in plain Node -- the
// same trick export-gql-presets.mjs uses.
const { validateGrampletKindFields } = await (async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(appDir, "src/pyodidePoc/grampletManifest.ts")],
    bundle: false,
    write: false,
    format: "esm",
    platform: "node",
  });
  return import(`data:text/javascript,${encodeURIComponent(result.outputFiles[0].text)}`);
})();

const REQUIRED_MANIFEST_FIELDS = ["id", "name", "description", "version", "author", "category"];
const ICON_EXTENSIONS = ["png", "jpg", "jpeg", "svg", "webp"];

async function fileExists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function loadEntry(slug) {
  const entryDir = path.join(sourceDir, slug);
  const manifestPath = path.join(entryDir, "manifest.json");
  const codePath = path.join(entryDir, "gramplet.py");

  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (err) {
    throw new Error(`gramplet-store/source/${slug}/manifest.json: ${err.message}`);
  }

  for (const field of REQUIRED_MANIFEST_FIELDS) {
    if (typeof manifest[field] !== "string" || manifest[field].trim() === "") {
      throw new Error(`gramplet-store/source/${slug}/manifest.json: missing or empty required field "${field}"`);
    }
  }
  if (manifest.id !== slug) {
    throw new Error(`gramplet-store/source/${slug}/manifest.json: id "${manifest.id}" must match its folder name "${slug}"`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error(`gramplet-store/source/${slug}/manifest.json: version "${manifest.version}" isn't a plain semver string (e.g. "1.0.0")`);
  }
  // When the entry first appeared in the Store: a first check on a new
  // computer still reports recently added Gramplets (grampletStoreNews.ts).
  if (typeof manifest.added !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(manifest.added) || Number.isNaN(Date.parse(manifest.added))) {
    throw new Error(`gramplet-store/source/${slug}/manifest.json: "added" must be the date it was first added to the Store, as YYYY-MM-DD`);
  }
  if (manifest.views !== undefined && (!Array.isArray(manifest.views) || !manifest.views.every((v) => typeof v === "string"))) {
    throw new Error(`gramplet-store/source/${slug}/manifest.json: "views", if present, must be an array of strings`);
  }
  const kindFieldsError = validateGrampletKindFields(manifest);
  if (kindFieldsError) {
    throw new Error(`gramplet-store/source/${slug}/manifest.json: ${kindFieldsError}`);
  }

  let code;
  try {
    code = await readFile(codePath, "utf8");
  } catch (err) {
    throw new Error(`gramplet-store/source/${slug}/gramplet.py: ${err.message}`);
  }
  if (code.trim() === "") {
    throw new Error(`gramplet-store/source/${slug}/gramplet.py: empty`);
  }

  let iconUrl;
  for (const ext of ICON_EXTENSIONS) {
    const iconPath = path.join(entryDir, `icon.${ext}`);
    if (await fileExists(iconPath)) {
      await mkdir(iconsDir, { recursive: true });
      const destName = `${slug}.${ext}`;
      await copyFile(iconPath, path.join(iconsDir, destName));
      iconUrl = `icons/${destName}`;
      break;
    }
  }

  // Its picture: named after the screenshot's own hash, so one made from an
  // older screenshot is never taken for the current one.
  let screenshot;
  const screenshotPath = path.join(entryDir, "screenshot.png");
  if (await fileExists(screenshotPath)) {
    const hash = createHash("sha256").update(await readFile(screenshotPath)).digest("hex").slice(0, 8);
    screenshot = { small: `screenshots/${slug}-${hash}-small.webp`, full: `screenshots/${slug}-${hash}.webp` };
    for (const [file, limit] of [[screenshot.small, MAX_SMALL_SCREENSHOT], [screenshot.full, MAX_FULL_SCREENSHOT]]) {
      const filePath = path.join(storeDir, file);
      if (!(await fileExists(filePath))) {
        throw new Error(`gramplet-store/source/${slug}/screenshot.png is new or changed: run python3 scripts/store-screenshots.py ${slug}`);
      }
      const { size } = await stat(filePath);
      if (size > limit) {
        throw new Error(`gramplet-store/${file} is ${Math.round(size / 1024)} KB; the most allowed is ${limit / 1024} KB. Use a simpler or smaller screenshot`);
      }
    }
  }

  // Every other file in the folder goes into the zip as it is.
  const files = {};
  async function collect(dir, prefix) {
    for (const d of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix + d.name;
      if (d.isDirectory()) {
        if (d.name !== "__pycache__") await collect(path.join(dir, d.name), rel + "/");
      } else if (!(prefix === "" && (d.name === "manifest.json" || d.name === "gramplet.py" || /^README(\.[a-z]{2,3}(_[A-Z]{2})?)?\.md$/.test(d.name) || /^icon\./.test(d.name) || d.name === "screenshot.png"))) {
        files[rel] = new Uint8Array(await readFile(path.join(dir, d.name)));
      }
    }
  }
  await collect(entryDir, "");

  // Files kept in another repository, pinned to an exact commit (never a
  // branch): downloaded from that commit when the Store is built, so the
  // zip carries them and nothing is fetched when the Gramplet runs.
  let source;
  if (manifest.files !== undefined) {
    const f = manifest.files;
    const where = `gramplet-store/source/${slug}/manifest.json "files"`;
    const repo = typeof f.from === "string" && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)\/?$/.exec(f.from);
    if (!repo) throw new Error(`${where}: "from" must be a https://github.com/<owner>/<repo> address`);
    if (typeof f.commit !== "string" || !/^[0-9a-f]{40}$/.test(f.commit)) {
      throw new Error(`${where}: "commit" must be a full 40-character commit id, not a branch or tag`);
    }
    if (typeof f.path !== "string" || f.path.startsWith("/") || f.path.includes("..")) {
      throw new Error(`${where}: "path" must be a folder inside the repository`);
    }
    if (!Array.isArray(f.names) || f.names.length === 0 || !f.names.every((n) => typeof n === "string" && /^[\w.-]+$/.test(n))) {
      throw new Error(`${where}: "names" must list plain file names`);
    }
    for (const name of f.names) {
      if (files[name] || name === "gramplet.py" || name === "gramplet.json") {
        throw new Error(`${where}: "${name}" is also a file in the entry's own folder`);
      }
      const url = `https://raw.githubusercontent.com/${repo[1]}/${f.commit}/${f.path ? f.path.replace(/\/$/, "") + "/" : ""}${name}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${where}: couldn't download ${url} (${res.status})`);
      files[name] = new Uint8Array(await res.arrayBuffer());
    }
    source = { from: f.from, commit: f.commit };
  }
  if (files["gramplet.json"]) {
    throw new Error(`gramplet-store/source/${slug}: gramplet.json is made from manifest.json; don't add one`);
  }

  // README.md: how to use it, as Markdown. Not a file in the zip but a
  // setting in its gramplet.json (`readme`), so a Gramplet that is only
  // code stays a single file, and one written in the app has the same
  // field; the (?) button on every Gramplet shows it.
  // README.<lang>.md ("README.de.md", "README.zh_CN.md", named like the
  // wiki's translated pages) are the same in other languages
  // (`readmeTranslations`); the app shows the one in its own language.
  let readme;
  const readmeTranslations = {};
  for (const name of (await readdir(entryDir)).sort()) {
    const m = /^README(?:\.([a-z]{2,3}(?:_[A-Z]{2})?))?\.md$/.exec(name);
    if (!m) continue;
    const text = (await readFile(path.join(entryDir, name), "utf8")).trim();
    if (!text) continue;
    if (m[1]) readmeTranslations[m[1]] = text;
    else readme = text;
  }
  if (Object.keys(readmeTranslations).length && !readme) {
    throw new Error(`gramplet-store/source/${slug}: translated README files need an English README.md too`);
  }

  for (const field of ["license", "homepage", "requires", "help"]) {
    if (manifest[field] !== undefined && (typeof manifest[field] !== "string" || manifest[field].trim() === "")) {
      throw new Error(`gramplet-store/source/${slug}/manifest.json: "${field}", if present, must be a non-empty string`);
    }
  }

  for (const field of ["homepage", "help"]) {
    if (manifest[field] !== undefined && !/^https:\/\//.test(manifest[field])) {
      throw new Error(`gramplet-store/source/${slug}/manifest.json: "${field}" must be an https:// address`);
    }
  }

  // translations: the name and description in other languages, by
  // language code ({"de": {"name": "...", "description": "..."}}). The
  // English ones are added as "en", so the app can tell an installed
  // Gramplet that still has the Store's name from one someone renamed.
  let translations;
  if (manifest.translations !== undefined) {
    const where = `gramplet-store/source/${slug}/manifest.json: "translations"`;
    if (!manifest.translations || typeof manifest.translations !== "object" || Array.isArray(manifest.translations)) {
      throw new Error(`${where} must be an object of language codes`);
    }
    translations = {};
    for (const [lang, text] of Object.entries(manifest.translations)) {
      if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang) || lang === "en") throw new Error(`${where}: "${lang}" isn't a language code other than "en"`);
      if (!text || typeof text !== "object") throw new Error(`${where}: "${lang}" must be {"name": ..., "description": ...}`);
      for (const key of Object.keys(text)) {
        if ((key !== "name" && key !== "description") || typeof text[key] !== "string" || !text[key].trim()) {
          throw new Error(`${where}: "${lang}" may only have a non-empty "name" and "description"`);
        }
      }
      translations[lang] = text;
    }
    translations.en = { name: manifest.name, description: manifest.description };
  }

  const { id, name, description, version, added, author, category, views, listensToSelection, listensToFilter, kind, allowChanges, license, homepage, requires, help } =
    manifest;
  return {
    id,
    name,
    description,
    version,
    added,
    author,
    category,
    views,
    listensToSelection,
    listensToFilter,
    kind,
    allowChanges,
    license,
    homepage,
    requires,
    help,
    translations,
    readme,
    readmeTranslations: Object.keys(readmeTranslations).length ? readmeTranslations : undefined,
    source,
    iconUrl,
    screenshot,
    code,
    files,
  };
}

/** Same date on every file, so the same content always makes the same zip. */
const ZIP_MTIME = new Date("1980-01-02T00:00:00Z");

/** The entry's zip: gramplet.json (the Gramplet's settings, as an installed
 * Gramplet has them), gramplet.py and its other files. */
function entryZip(entry) {
  const settings = {
    id: entry.id,
    label: entry.name,
    description: entry.description,
    author: entry.author,
    kind: entry.kind,
    category: entry.category,
    views: entry.views,
    listensToSelection: entry.listensToSelection,
    listensToFilter: entry.listensToFilter,
    allowChanges: entry.allowChanges,
    sourceId: entry.id,
    sourceVersion: entry.version,
    source: entry.source,
    help: entry.help,
    translations: entry.translations,
    readme: entry.readme,
    readmeTranslations: entry.readmeTranslations,
  };
  const zipEntries = {
    "gramplet.json": strToU8(JSON.stringify(settings, null, 2) + "\n"),
    "gramplet.py": strToU8(entry.code),
    ...entry.files,
  };
  const sorted = {};
  for (const name of Object.keys(zipEntries).sort()) sorted[name] = [zipEntries[name], { mtime: ZIP_MTIME }];
  return zipSync(sorted, { level: 9 });
}

/** The settings that are only text about a Gramplet. They're published
 * outside the zip too (the listing, and readmeDir), where the app reads
 * them, so changing or translating them needs no new version. */
const TEXT_SETTINGS = ["label", "description", "translations", "readme", "readmeTranslations"];

function withoutText(zip) {
  const files = unzipSync(zip);
  const settings = JSON.parse(strFromU8(files["gramplet.json"]));
  for (const key of TEXT_SETTINGS) delete settings[key];
  return { ...files, "gramplet.json": strToU8(JSON.stringify(settings)) };
}

/** True when two zips are the same Gramplet: the same code, other files and
 * settings, whatever the text about it says. */
function sameGramplet(a, b) {
  const x = withoutText(a);
  const y = withoutText(b);
  const names = Object.keys(x).sort();
  if (names.join("\n") !== Object.keys(y).sort().join("\n")) return false;
  return names.every((n) => Buffer.from(x[n]).equals(Buffer.from(y[n])));
}

const slugs = (await readdir(sourceDir, { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

if (slugs.length === 0) {
  throw new Error(`gramplet-store/source/ has no entries (looked in ${sourceDir})`);
}

const entries = [];
const seenIds = new Set();
for (const slug of slugs) {
  const entry = await loadEntry(slug);
  if (seenIds.has(entry.id)) {
    throw new Error(`duplicate Gramplet id "${entry.id}"`);
  }
  seenIds.add(entry.id);
  entries.push(entry);
}

// Alphabetical by name -- the order a browsing UI would show by default;
// re-sorted client-side for any other ordering (category, author, ...).
entries.sort((a, b) => a.name.localeCompare(b.name));

// The listing, and a zip for each entry version not published yet. An
// existing zip of a different Gramplet (sameGramplet()) means the entry
// changed without a version bump. One whose text alone differs is kept: its
// text is what it was when that version was published.
await mkdir(listingsDir, { recursive: true });
await mkdir(downloadDir, { recursive: true });
await rm(readmeDir, { recursive: true, force: true });
await mkdir(readmeDir);
// Pictures nothing uses any more (a replaced screenshot, a removed entry).
const usedScreenshots = new Set(entries.flatMap((e) => (e.screenshot ? Object.values(e.screenshot) : [])));
if (await fileExists(screenshotsDir)) {
  for (const name of await readdir(screenshotsDir)) {
    if (!usedScreenshots.has(`screenshots/${name}`)) await rm(path.join(screenshotsDir, name));
  }
}
const listing = [];
for (const entry of entries) {
  const zipName = `${entry.id}-${entry.version}.zip`;
  const zipPath = path.join(downloadDir, zipName);
  let bytes = entryZip(entry);
  if (await fileExists(zipPath)) {
    const published = new Uint8Array(await readFile(zipPath));
    if (!sameGramplet(published, bytes)) {
      throw new Error(`gramplet-store/source/${entry.id} changed but its version is still ${entry.version}: bump "version" in manifest.json`);
    }
    bytes = published;
  } else {
    await writeFile(zipPath, bytes);
  }
  if (entry.readme) {
    const help = { readme: entry.readme, readmeTranslations: entry.readmeTranslations };
    await writeFile(path.join(readmeDir, `${entry.id}.json`), JSON.stringify(help, null, 2) + "\n");
  }
  const { code: _code, files: _files, readme: _readme, readmeTranslations: _readmeTranslations, iconUrl, screenshot, ...meta } = entry;
  listing.push({
    ...meta,
    ...(iconUrl ? { iconUrl: `../${iconUrl}` } : {}),
    ...(screenshot ? { screenshot: { small: `../${screenshot.small}`, full: `../${screenshot.full}` } } : {}),
    url: `../download/${zipName}`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    ...(entry.readme ? { readmeUrl: `readme/${entry.id}.json` } : {}),
  });
}
const listingPath = path.join(listingsDir, "gramplets-en.json");
await writeFile(listingPath, JSON.stringify(listing, null, 2) + "\n");
console.log(`build-gramplet-catalog: wrote ${listing.length} entries to ${path.relative(repoRoot, listingPath)}`);

// Older Gramps Connect versions read catalog.json, with the code inside.
// Only single-file entries can go there.
const catalogPath = path.join(storeDir, "catalog.json");
const singleFile = entries.filter((e) => Object.keys(e.files).length === 0).map(({ files: _files, readme: _readme, readmeTranslations: _readmeTranslations, screenshot: _screenshot, ...e }) => e);
await writeFile(catalogPath, JSON.stringify(singleFile, null, 2) + "\n");
console.log(`build-gramplet-catalog: wrote ${singleFile.length} entries to ${path.relative(repoRoot, catalogPath)}`);
