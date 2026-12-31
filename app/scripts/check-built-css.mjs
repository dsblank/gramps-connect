// Checks that the light-dark() colors in our stylesheets survive the
// production build. A CSS minifier that rewrites them can leave variables
// nothing defines; browsers then drop the color without a word, and list
// rows show through the column titles (#425). The dev server doesn't minify,
// so it never shows this.
//
// Usage, after `npm run build -w app`:
//   node app/scripts/check-built-css.mjs [dist folder]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = process.argv[2] ?? fileURLToPath(new URL("../dist", import.meta.url));
const assets = join(dist, "assets");
const css = readdirSync(assets)
  .filter((name) => name.endsWith(".css"))
  .map((name) => readFileSync(join(assets, name), "utf8"))
  .join("\n");

const problems = [];
if (!css.includes("light-dark(")) problems.push("no light-dark() color is left");

const used = new Set([...css.matchAll(/var\((--lightningcss-[\w-]+)/g)].map((m) => m[1]));
for (const name of used) {
  if (!new RegExp(`${name}\\s*:`).test(css)) problems.push(`${name} is used but never defined`);
}

if (problems.length > 0) {
  console.error(`Built CSS in ${assets}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
console.log("Built CSS keeps its light-dark() colors.");
