import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, defaultCssVariablesResolver, mergeMantineTheme } from "@mantine/core";
import { theme } from "../../theme";
import { buildTokensCss, modeValues } from "../tokensCss";
import { buildTokensJson } from "../tokensJson";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("accent tint", () => {
  it.each(["light", "dark"] as const)("is what Mantine's light buttons use (%s mode)", (mode) => {
    const mantine = defaultCssVariablesResolver(mergeMantineTheme(DEFAULT_THEME, theme))[mode];
    const ours = Object.fromEntries(modeValues(mode));
    expect(ours["accent-tint"]).toBe(mantine["--mantine-color-blue-light"]);
    expect(ours["accent-tint-hover"]).toBe(mantine["--mantine-color-blue-light-hover"]);
    expect(mantine["--mantine-color-blue-light-color"]).toBeDefined();
  });
});

describe("generated token files", () => {
  it("tokens.css is up to date with tokens.ts (run `npm run build:tokens`)", () => {
    expect(read("../tokens.css")).toBe(buildTokensCss());
  });
  it("the Design System's tokens.json is up to date with tokens.ts (run `npm run build:tokens`)", () => {
    expect(read("../../../../design-system/project/tokens.json")).toBe(buildTokensJson());
  });
});
