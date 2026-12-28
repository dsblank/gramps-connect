// Turns design/tokens.ts into plain CSS custom properties (--gc-*), for
// pages that can't use Mantine: the Design System artifact, the blog, the
// story site. `npm run build:tokens` (scripts/build-tokens.ts) writes the
// result to design/tokens.css, and tokensCss.test.ts fails if that file is
// out of date, so tokens.ts stays the only place a value is changed. The
// Design System artifact gets the same values as tokens.json (tokensJson.ts). The app
// loads tokens.css too (main.tsx), so its own CSS can use --gc-* directly.
//
// The surface colors (page backgrounds, text, borders, links) aren't in
// tokens.ts: the app takes them from Mantine's defaults, so they are read
// from Mantine here, the same way Mantine itself resolves them.
import { DEFAULT_THEME } from "@mantine/core";
import * as tokens from "./tokens";

const mantine = DEFAULT_THEME.colors;
// Mantine uses step 4 of the primary color for links in dark mode, and
// the accent shade for them in light mode.
const DARK_LINK_STEP = 4;

export function modeValues(mode: "light" | "dark"): [string, string][] {
  const dark = mode === "dark";
  return [
    ["surface", dark ? mantine.dark[7] : DEFAULT_THEME.white],
    ["text", dark ? mantine.dark[0] : DEFAULT_THEME.black],
    ["text-muted", tokens.textMuted[mode]],
    ["border", dark ? mantine.dark[4] : mantine.gray[4]],
    ["surface-alt", dark ? mantine.dark[6] : mantine.gray[0]],
    ["accent", tokens.brandBlue[tokens.accentShade[mode]]],
    ["on-accent", DEFAULT_THEME.white],
    ["accent-tint", tokens.accentTint[mode]],
    ["accent-tint-hover", tokens.accentTintHover[mode]],
    ["on-accent-tint", tokens.onAccentTint[mode]],
    ["link", tokens.brandBlue[dark ? DARK_LINK_STEP : tokens.accentShade.light]],
    ["selection", tokens.selection[tokens.selectionShade[mode]]],
    // Delete buttons and error text: Mantine's red at dangerShade.
    ["danger", mantine.red[tokens.dangerShade[mode]]],
    ...tokens.series.map((c, i): [string, string] => [`series-${i + 1}`, c[mode]]),
  ];
}

function block(selector: string, entries: [string, string][], indent = ""): string {
  // Hex in lowercase whatever its source (Mantine writes some in caps).
  const body = entries
    .map(([k, v]) => `${indent}  --gc-${k}: ${/^#[0-9a-f]+$/i.test(v) ? v.toLowerCase() : v};`)
    .join("\n");
  return `${indent}${selector} {\n${body}\n${indent}}`;
}

/** The slot a token refers to, written as a var() so it follows the mode. */
function seriesRef(c: tokens.ModeColor): string {
  const i = tokens.series.indexOf(c);
  if (i < 0) throw new Error("token is not a series slot");
  return `var(--gc-series-${i + 1})`;
}

export function buildTokensCss(): string {
  const scale = (name: string, values: Record<string, string>) =>
    Object.entries(values).map(([k, v]): [string, string] => [`${name}-${k}`, v]);

  const fixed: [string, string][] = [
    ["font-body", tokens.font.body],
    ["font-mono", tokens.font.mono],
    ...scale("font-size", tokens.fontSize),
    ...scale("line-height", tokens.lineHeight),
    ...scale("spacing", tokens.spacing),
    ...scale("radius", tokens.radius),
    ["radius-default", `var(--gc-radius-${tokens.defaultRadius})`],
    ...tokens.brandBlue.map((c, i): [string, string] => [`brand-${i}`, c]),
    ...tokens.sequential.map((c, i): [string, string] => [`sequential-${i + 1}`, c]),
    ["no-data", tokens.noData],
    ["other-value", tokens.otherValue],
    ["gender-female", seriesRef(tokens.gender.female)],
    ["gender-male", seriesRef(tokens.gender.male)],
    ["event-birth", seriesRef(tokens.eventCategory.birth)],
    ["event-death", seriesRef(tokens.eventCategory.death)],
    ["event-marriage", seriesRef(tokens.eventCategory.marriage)],
    ...modeValues("light"),
  ];

  // Dark mode follows the viewer's system setting unless the page says
  // otherwise: data-theme for artifacts and static pages,
  // data-mantine-color-scheme for the app.
  const light = ':not([data-theme="light"]):not([data-mantine-color-scheme="light"])';
  const dark = modeValues("dark");

  return [
    "/* Gramps Connect design tokens. Generated from app/src/design/tokens.ts",
    "   by `npm run build:tokens` -- edit tokens.ts, not this file. */",
    "",
    block(":root", fixed),
    "",
    "@media (prefers-color-scheme: dark) {",
    block(`:root${light}`, dark, "  "),
    "}",
    "",
    block(':root[data-theme="dark"],\n:root[data-mantine-color-scheme="dark"]', dark),
    "",
  ].join("\n");
}
