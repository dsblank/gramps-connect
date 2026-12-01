import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildTokensCss } from "../tokensCss";

describe("tokens.css", () => {
  it("is up to date with tokens.ts (run `npm run build:tokens-css`)", () => {
    const file = fileURLToPath(new URL("../tokens.css", import.meta.url));
    expect(readFileSync(file, "utf8")).toBe(buildTokensCss());
  });
});
