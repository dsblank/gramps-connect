import { Avatar, createTheme, Modal, DEFAULT_THEME, type CSSVariablesResolver, type MantineColorsTuple } from "@mantine/core";
import avatarClasses from "./avatar.module.css";
import * as tokens from "./design/tokens";

// The Mantine theme, built from design/tokens.ts -- change values there,
// not here. See tokens.ts for why selection is its own name.
const grampsBlue = [...tokens.brandBlue] as unknown as MantineColorsTuple;
const selection = [...tokens.selection] as unknown as MantineColorsTuple;

export const theme = createTheme({
  primaryColor: "grampsBlue",
  primaryShade: tokens.accentShade,
  // Mantine's own "blue" is the brand blue too, so color="blue" and
  // --mantine-color-blue-* anywhere in the app can't drift to a second blue.
  colors: { grampsBlue, selection, blue: grampsBlue },
  // Filled buttons and badges pick black or white text by the color's
  // lightness (white on blue and red, black on yellow), as tags already do.
  autoContrast: true,
  fontFamily: tokens.font.body,
  fontFamilyMonospace: tokens.font.mono,
  // Mantine gives headings their own font stack unless told otherwise;
  // one family for the whole app.
  headings: { fontFamily: tokens.font.body },
  fontSizes: tokens.fontSize,
  lineHeights: tokens.lineHeight,
  spacing: tokens.spacing,
  radius: tokens.radius,
  defaultRadius: tokens.defaultRadius,
  components: {
    Avatar: Avatar.extend({ classNames: { placeholder: avatarClasses.placeholder } }),
    // A click outside a dialog never closes it: one stray click would
    // throw away whatever was typed in it. ×, Cancel and Escape still do.
    Modal: Modal.extend({ defaultProps: { closeOnClickOutside: false } }),
  },
});

/** CSS variables Mantine sets that the theme object has no field for. */
const red = DEFAULT_THEME.colors.red;
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-dimmed": tokens.textMuted.light,
    // Red buttons, and red text in light mode (Mantine derives it from
    // "filled"); see dangerShade.
    "--mantine-color-red-filled": red[tokens.dangerShade.light],
    "--mantine-color-red-filled-hover": red[9],
    "--mantine-color-red-light-color": red[tokens.dangerShade.light],
  },
  dark: {
    "--mantine-color-dimmed": tokens.textMuted.dark,
    "--mantine-color-red-filled": red[tokens.dangerShade.dark],
    "--mantine-color-red-filled-hover": red[9],
  },
});
