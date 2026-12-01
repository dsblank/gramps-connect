// Writes the generated forms of app/src/design/tokens.ts:
// - app/src/design/tokens.css (the app, blog and landing page)
// - design-system/project/tokens.json (the Design System artifact)
// Run with `npm run build:tokens` after changing a token; the tokensCss
// test fails until you do.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildTokensCss } from "../src/design/tokensCss";
import { buildTokensJson } from "../src/design/tokensJson";

for (const [rel, text] of [
  ["../src/design/tokens.css", buildTokensCss()],
  ["../../design-system/project/tokens.json", buildTokensJson()],
] as const) {
  const out = fileURLToPath(new URL(rel, import.meta.url));
  writeFileSync(out, text);
  console.log(`Wrote ${out}`);
}
