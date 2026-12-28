// Gramps Connect's design tokens: the one place the app's colors, type,
// spacing and corner radius are written down. theme.ts builds the Mantine
// theme from these, chart code reads its palettes from here, and
// `npm run build:tokens` turns this file into a plain tokens.css (for the
// blog, the landing page and anything else without Mantine) and the Design
// System artifact's tokens.json. Change a value here, run that, and every
// one of those follows; don't copy a hex value out of this file into a
// component.
//
// Plain data only -- no imports, no Mantine -- so a build script can read
// it without loading the app.
//
// Not here on purpose:
// - Named outside palettes a person picks from by name (fanPalettes.ts's
//   ColorBrewer sets, fanChart.ts's "Original" generation colors from the
//   harrywind chart): they belong to the chart that offers them.
// - The Evidence Board's corkboard skin (corkboard.module.css): a
//   deliberate look of its own, not the app's.
// - Mantine's built-in color scales (gray, red, ...), used as-is.

/** A color with a value for each of light and dark mode. */
export interface ModeColor {
  light: string;
  dark: string;
}

// ---- Brand ---------------------------------------------------------------

/** Blue close to the Gramps project's own branding (the tree-icon logo):
 * the top bar, active nav item, buttons and links. Ten steps, lightest to
 * darkest, as Mantine expects; Mantine picks step 6 for filled controls in
 * light mode and step 8 in dark. */
export const brandBlue = [
  "#e7f1fb", "#cfe0f5", "#a4c6ec", "#75a9e2", "#4f91da", "#3781d5",
  "#2777d3", "#1866ba", "#0f5aa7", "#004c93",
] as const;

/** The highlighted table row. The Gramps desktop client uses orange, and
 * this app once did too, but next to the blue rail and links it read as a
 * third, unrelated accent rather than "this row is active". Kept as its
 * own name so selection and brand can split again by changing one line. */
export const selection = brandBlue;
/** Which step of `brandBlue` fills buttons and other filled controls.
 * Mantine's own default for dark mode is step 8 (#0f5aa7), which is only
 * 2.25:1 against the dark page -- a dark button on a dark page. Step 6
 * clears 3:1 against the dark page (3.45:1) and still 4.5:1 under white
 * text (4.50:1), so it serves both modes. */
export const accentShade = { light: 6, dark: 6 } as const;
/** Which step of `selection` the highlighted row uses. Light mode goes one
 * step darker than buttons, so white row text has room to spare (5.8:1);
 * dark mode can't go darker than step 6 and still stand out from the page. */
export const selectionShade = { light: 7, dark: 6 } as const;
/** Which step of Mantine's red fills Delete buttons and colors error text
 * (in light mode; dark mode's red text is Mantine's lighter step 4). Step
 * 8 (#e03131) is the one step that holds white text at 4.5:1 and still
 * stands out from the dark page (3.4:1); Mantine's default step 6 gave
 * white text only 3.3:1. */
export const dangerShade = { light: 8, dark: 8 } as const;

/** The pale blue behind a "light" button (Map, Timeline, Graphs) and a card
 * that is a button (FamilyCard), and its color under the pointer. See-through,
 * so it works on any surface. What Mantine makes of `brandBlue` for
 * variant="light"; tokensCss.test.ts checks they stay the same. */
export const accentTint: ModeColor = { light: "rgba(39, 119, 211, 0.1)", dark: "rgba(79, 145, 218, 0.15)" };
export const accentTintHover: ModeColor = { light: "rgba(39, 119, 211, 0.12)", dark: "rgba(79, 145, 218, 0.2)" };
/** A light button's own label on it. A card's text stays the text color. */
export const onAccentTint: ModeColor = { light: brandBlue[6], dark: brandBlue[1] };

// ---- Text ------------------------------------------------------------------

/** Secondary text: dates, captions, hints, counts. Mantine's own default
 * (gray-6 #868e96 / dark-2 #828282) is only 3.3:1 on white and 4.0:1 on
 * the dark page, below the 4.5:1 body-size text needs, so it is replaced
 * everywhere (theme.ts overrides Mantine's "dimmed"). These clear 4.5:1 on
 * the page and on the slightly tinted backgrounds of cards and hovered rows
 * too (light >= 5.5:1, dark >= 5.2:1). */
export const textMuted: ModeColor = { light: "#59636e", dark: "#a0a0a0" };

// ---- Type, spacing, shape (Mantine's defaults, stated) -------------------

export const font = {
  /** Everything, headings included. */
  body: "system-ui, sans-serif",
  /** Code, GOQL queries, Gramplet source. */
  mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, Courier New, monospace",
} as const;

export const fontSize = { xs: "0.75rem", sm: "0.875rem", md: "1rem", lg: "1.125rem", xl: "1.25rem" } as const;
export const lineHeight = { xs: "1.4", sm: "1.45", md: "1.55", lg: "1.6", xl: "1.65" } as const;
export const spacing = { xs: "0.625rem", sm: "0.75rem", md: "1rem", lg: "1.25rem", xl: "2rem" } as const;
export const radius = { xs: "0.125rem", sm: "0.25rem", md: "0.5rem", lg: "1rem", xl: "2rem" } as const;
/** Corner radius controls get unless they say otherwise. */
export const defaultRadius = "sm" as const;

// ---- Data colors (charts, maps, visuals) ---------------------------------

/** The categorical palette for marks in a chart, in its fixed order: the
 * order is what keeps neighbors apart under color-vision deficiency, so
 * take slots from the front rather than picking favorites. The dark values
 * are the same eight hues stepped for a dark surface. Validated as a set
 * (dataviz skill's references/palette.md): the first three slots stay
 * distinct with every pair on screen, all eight only side by side. */
export const series: readonly ModeColor[] = [
  { light: "#2a78d6", dark: "#3987e5" }, // 1 blue
  { light: "#eb6834", dark: "#d95926" }, // 2 orange
  { light: "#1baf7a", dark: "#199e70" }, // 3 aqua
  { light: "#eda100", dark: "#c98500" }, // 4 yellow
  { light: "#e87ba4", dark: "#d55181" }, // 5 magenta
  { light: "#008300", dark: "#0ca30c" }, // 6 green
  { light: "#6250d6", dark: "#9085e9" }, // 7 violet
  { light: "#e34948", dark: "#e66767" }, // 8 red
];

/** One hue, light to dark, for numbers (the blue ramp's 250/450/700 steps;
 * 250 is the lightest that still shows against the light surface). */
export const sequential = ["#86b6ef", "#2a78d6", "#0d366b"] as const;

/** A person or place the coloring has nothing to say about. */
export const noData = "#c9c2b3";
/** Values past the palette's eight slots -- darker than noData so "some
 * other value" and "no value" stay apart. */
export const otherValue = "#8a877f";

/** Male/female accents: series slots 1 and 5, blue/pink being the
 * convention people expect. Unknown and other gender get no accent rather
 * than a made-up third color. */
export const gender = { female: series[4], male: series[0] } as const;

/** Event dots on the timeline-style visuals: the first three series slots,
 * the ones that stay distinct with every pair on screen. "Other" events
 * are a hollow ring in the muted text color, not a fourth color. */
export const eventCategory = { birth: series[0], death: series[1], marriage: series[2] } as const;
