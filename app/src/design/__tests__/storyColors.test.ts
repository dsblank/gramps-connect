// The story player (packages/story) is published on its own, so it keeps
// a copy of the app's colors rather than importing design/tokens.ts. This
// keeps the copy honest: change a token, and this fails until the
// player's defaultColors() matches.
import { describe, expect, it } from "vitest";
import { defaultColors } from "../../../../packages/story/src/player/theme";
import * as tokens from "../tokens";
import { modeValues } from "../tokensCss";

/** Lowercase, and #rgb spelled out as #rrggbb (Mantine writes "#fff"). */
const hex = (c: string | undefined) => {
  const v = (c ?? "").toLowerCase();
  return /^#[0-9a-f]{3}$/.test(v) ? "#" + [...v.slice(1)].map((d) => d + d).join("") : v;
};

describe("story player default colors", () => {
  for (const mode of ["light", "dark"] as const) {
    it(`match the design tokens in ${mode} mode`, () => {
      const gc = new Map(modeValues(mode).map(([k, v]) => [k, hex(v)]));
      const player = defaultColors(mode === "dark");
      expect({
        surface: hex(player.surface),
        text: hex(player.text),
        muted: hex(player.muted),
        border: hex(player.border),
        mark: hex(player.mark),
      }).toEqual({
        surface: gc.get("surface"),
        text: gc.get("text"),
        muted: gc.get("text-muted"),
        border: gc.get("border"),
        mark: tokens.series[0][mode],
      });
    });
  }
});
