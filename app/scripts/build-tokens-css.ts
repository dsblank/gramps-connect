// Writes app/src/design/tokens.css from app/src/design/tokens.ts.
// Run with `npm run build:tokens-css` after changing a token; the
// tokensCss test fails until you do.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildTokensCss } from "../src/design/tokensCss";

const out = fileURLToPath(new URL("../src/design/tokens.css", import.meta.url));
writeFileSync(out, buildTokensCss());
console.log(`Wrote ${out}`);
