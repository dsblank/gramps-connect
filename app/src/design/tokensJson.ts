// Turns design/tokens.ts into the tokens.json of the Gramps Connect
// Design System artifact (design-system/project/tokens.json at the repo
// root). That page compiles its own tokens.css from this file, so the
// token names here are the CSS names without the "--": an artifact sees
// the same --gc-* variables as the app, the blog and design/tokens.css.
//
// Written by `npm run build:tokens` alongside tokens.css; tokensCss.test.ts
// fails if either is out of date.
import { DEFAULT_THEME } from "@mantine/core";
import * as tokens from "./tokens";
import { modeValues } from "./tokensCss";

type ColorValue = string | { light: string; dark: string };
interface Token { name: string; value: ColorValue; usage: string }

const SLOT_NAMES = ["blue", "orange", "aqua", "yellow", "magenta", "green", "violet", "red"];

/** What each mode-dependent color is for, keyed by its --gc- name. */
const SURFACE_USAGE: Record<string, string> = {
  surface: "Page background, and the background of cards, panels and dialogs.",
  "surface-alt": "Slightly tinted background: code blocks, table headers, striped rows, a card set apart from the page.",
  text: "Body text on gc-surface or gc-surface-alt.",
  "text-muted": "Secondary text: dates, captions, hints, counts. At least 5.2:1 on both surfaces in both modes, so it is fine at body size.",
  border: "Hairlines around inputs, cards and tables, and dividers between rows.",
  accent: "Filled buttons and other filled controls, the active nav item. Clears 3:1 against the page in both modes; text on it is gc-on-accent.",
  "on-accent": "Text and icons on gc-accent or gc-selection (4.5:1 or better).",
  "accent-tint": "Pale blue behind a light button (Map, Timeline) and behind a card that is itself a button (CardButton). It says \"you can click this\", so don't use it for decoration.",
  "accent-tint-hover": "gc-accent-tint under the pointer.",
  "on-accent-tint": "The label of a light button: 4:1 on it in light mode, so keep it semibold and short. Text in a CardButton stays gc-text.",
  link: "Links and text-style buttons on the page background.",
  selection: "The highlighted (selected) row in a list, with gc-on-accent text.",
  danger: "Delete buttons and error messages. White text on it is 4.5:1, and it stands out from the dark page (3.4:1).",
};

function rem(css: string): string {
  // Mantine writes sizes as calc(<n>rem * var(--mantine-scale)); the scale is 1.
  const m = /([\d.]+)rem/.exec(css);
  if (!m) throw new Error(`unexpected Mantine size: ${css}`);
  return `${m[1]}rem`;
}

function colorTokens(): Token[] {
  const light = new Map(modeValues("light"));
  const dark = new Map(modeValues("dark"));
  const out: Token[] = [];
  for (const [name, usage] of Object.entries(SURFACE_USAGE)) {
    out.push({ name: `gc-${name}`, value: { light: light.get(name)!.toLowerCase(), dark: dark.get(name)!.toLowerCase() }, usage });
  }
  tokens.brandBlue.forEach((c, i) => out.push({
    name: `gc-brand-${i}`,
    value: c,
    usage: i === tokens.accentShade.light
      ? "Brand blue, step 6: the accent in both modes (gc-accent)."
      : i === 7 ? "Brand blue, step 7: the selected row in light mode, and the logo mark on a light page."
      : i === 3 ? "Brand blue, step 3: the logo mark on a dark page."
      : i === 4 ? "Brand blue, step 4: links in dark mode."
      : `Brand blue, step ${i} of 0 (lightest) to 9 (darkest). Use the role tokens (gc-accent, gc-link, ...) in UI; the steps are for tints and charts.`,
  }));
  tokens.series.forEach((c, i) => out.push({
    name: `gc-series-${i + 1}`,
    value: c,
    usage: `Chart color ${i + 1} (${SLOT_NAMES[i]}). Take slots in order from 1; the first three stay apart with every pair on screen, all eight only side by side (bars, stacks, lines).`
      + (["aqua", "yellow", "magenta"].includes(SLOT_NAMES[i]) ? " Below 3:1 on the light page: label the marks directly." : ""),
  }));
  tokens.sequential.forEach((c, i) => out.push({
    name: `gc-sequential-${i + 1}`,
    value: c,
    usage: ["Numbers, low end (lightest that still shows on the light page).", "Numbers, middle.", "Numbers, high end."][i],
  }));
  out.push(
    { name: "gc-no-data", value: tokens.noData, usage: "Chart fill for a person or place the coloring has nothing to say about." },
    { name: "gc-other-value", value: tokens.otherValue, usage: "Chart fill for values past the eight chart colors; darker than gc-no-data." },
    { name: "gc-gender-female", value: "{gc-series-5}", usage: "Female accent on chart boxes. Unknown and other gender get no accent." },
    { name: "gc-gender-male", value: "{gc-series-1}", usage: "Male accent on chart boxes." },
    { name: "gc-event-birth", value: "{gc-series-1}", usage: "Birth events in timelines and visuals." },
    { name: "gc-event-death", value: "{gc-series-2}", usage: "Death events in timelines and visuals." },
    { name: "gc-event-marriage", value: "{gc-series-3}", usage: "Marriage events in timelines and visuals. Other events are a hollow ring in gc-text-muted, not a fourth color." },
  );
  return out;
}

export function buildTokensJson(): string {
  const sizes = ["xs", "sm", "md", "lg", "xl"] as const;
  const headings = DEFAULT_THEME.headings;
  const json = {
    name: "Gramps Connect",
    version: 1,
    meta: {
      source: "github",
      repo: "dsblank/gramps-connect",
      package: "app",
      paths: { tokens: ["app/src/design/tokens.ts"], docs: ["design-system/project"] },
      note: "Generated by `npm run build:tokens` in app/. Change app/src/design/tokens.ts, not this file.",
    },
    color: {
      themes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }],
      tokens: colorTokens(),
    },
    type: {
      fonts: [],
      families: {
        body: tokens.font.body,
        mono: tokens.font.mono,
      },
      groups: [
        {
          name: "Headings",
          family: "body",
          styles: (["h1", "h2", "h3", "h4", "h5", "h6"] as const).map((h) => ({
            name: h,
            fontSize: rem(headings.sizes[h].fontSize!),
            lineHeight: headings.sizes[h].lineHeight!,
            fontWeight: Number(headings.fontWeight),
            sample: "The Lincoln family",
          })),
        },
        {
          name: "Text",
          family: "body",
          styles: sizes.map((s) => ({
            name: `text-${s}`,
            fontSize: tokens.fontSize[s],
            lineHeight: tokens.lineHeight[s],
            fontWeight: 400,
            usage: s === "sm" ? "Most UI text: lists, forms, panels." : s === "md" ? "Body text in stories and notes." : undefined,
            sample: "Born 12 February 1809, Hodgenville, Kentucky",
          })),
        },
      ],
    },
    spacing: {
      tokens: sizes.map((s) => ({
        name: `gc-spacing-${s}`,
        value: tokens.spacing[s],
        usage: { xs: "Gap between an icon and its label; tight lists.", sm: "Gap between controls in a row.", md: "Card and dialog padding; gap between sections of a form.", lg: "Gap between panels.", xl: "Space around a page's main blocks." }[s],
      })),
    },
    radius: {
      tokens: sizes.map((s) => ({
        name: `gc-radius-${s}`,
        value: tokens.radius[s],
        usage: s === tokens.defaultRadius
          ? "The default corner: buttons, inputs, cards, menus."
          : { xs: "Small tags and badges inside dense rows.", md: "Larger cards and image frames.", lg: "Pills and chips.", xl: "Fully rounded controls." }[s],
      })),
    },
  };
  return JSON.stringify(json, (_k, v) => (v === undefined ? undefined : v), 2) + "\n";
}
