import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildTokensCss } from "../tokensCss";
import { buildTokensJson } from "../tokensJson";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("generated token files", () => {
  it("tokens.css is up to date with tokens.ts (run `npm run build:tokens`)", () => {
    expect(read("../tokens.css")).toBe(buildTokensCss());
  });
  it("the Design System's tokens.json is up to date with tokens.ts (run `npm run build:tokens`)", () => {
    expect(read("../../../../design-system/project/tokens.json")).toBe(buildTokensJson());
  });
});
