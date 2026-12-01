import { Avatar, createTheme, type CSSVariablesResolver, type MantineColorsTuple } from "@mantine/core";
import avatarClasses from "./avatar.module.css";
import * as tokens from "./design/tokens";

// The Mantine theme, built from design/tokens.ts -- change values there,
// not here. See tokens.ts for why selection is its own name.
const grampsBlue = [...tokens.brandBlue] as unknown as MantineColorsTuple;
const selection = [...tokens.selection] as unknown as MantineColorsTuple;

export const theme = createTheme({
  primaryColor: "grampsBlue",
  primaryShade: tokens.accentShade,
  colors: { grampsBlue, selection },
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
  },
});

/** CSS variables Mantine sets that the theme object has no field for. */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: { "--mantine-color-dimmed": tokens.textMuted.light },
  dark: { "--mantine-color-dimmed": tokens.textMuted.dark },
});
