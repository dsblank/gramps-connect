// The tree's display settings (store/displaySettings.ts) that Gramps
// itself has a setting for, as a Gramplet run carries them: the worker
// sets them as Gramps' own config and name/place formats before each run
// (_apply_gramps_settings() in pyodideWorker.ts), so Gramps code in a
// Gramplet -- config.get("behavior.max-age-prob-alive"), the name and
// place displayers -- follows the tree's Preferences the way it follows
// desktop Gramps' own.
import {
  DEFAULT_NAME_FORMAT,
  getDisplaySettings,
  getLoadedCustomNameFormats,
  type CustomNameFormat,
  type DisplaySettings,
  type PlaceFormatDef,
} from "../store/displaySettings";

export interface GrampletGrampsSettings {
  /** gramps.ini keys and their values. */
  config: Record<string, number | boolean>;
  /** The name format names are shown with, as a Gramps format string. */
  nameFormat: string;
  /** The tree's own name formats, which a name's "Display as" can name
   * by their (negative) number. */
  customNameFormats: { number: number; name: string; format: string; active: boolean }[];
  /** Desktop's place_formats.xml; config's preferences.place-format is
   * an index into it. */
  placeFormats: PlaceFormatDef[];
}

export function grampletGrampsSettings(
  settings: DisplaySettings = getDisplaySettings(),
  customNameFormats: CustomNameFormat[] = getLoadedCustomNameFormats(),
): GrampletGrampsSettings {
  return {
    config: {
      "behavior.max-age-prob-alive": settings.living.maxAge,
      "behavior.max-sib-age-diff": settings.living.maxSiblingGap,
      "behavior.min-generation-years": settings.living.minGeneration,
      "behavior.avg-generation-gap": settings.living.avgGeneration,
      "behavior.date-about-range": settings.date.aboutRange,
      // Gramps' date displayer isn't in the browser's Gramps, but a
      // Gramplet can still read which format was chosen.
      "preferences.date-format": settings.date.format,
      "preferences.place-auto": settings.place.auto,
      "preferences.place-format": settings.place.active,
    },
    nameFormat: settings.name.format || DEFAULT_NAME_FORMAT,
    customNameFormats: customNameFormats
      .filter((f) => f.usable)
      .map(({ number, name, format, active }) => ({ number, name, format, active })),
    placeFormats: settings.place.formats,
  };
}
