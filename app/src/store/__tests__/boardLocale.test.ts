// Board cards follow the date format and language set in Preferences (#435).
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DateFormat, loadLocale } from "@gramps-connect/gramps-date";

const settings = vi.hoisted(() => ({ format: 0 }));
vi.mock("../displaySettings", async () => {
  const actual = await vi.importActual<typeof import("../displaySettings")>("../displaySettings");
  const base = actual.DEFAULT_DISPLAY_SETTINGS;
  return { ...actual, getDisplaySettings: () => ({ ...base, date: { ...base.date, format: settings.format } }) };
});
vi.mock("../../i18n/i18n", async () => {
  const actual = await vi.importActual<typeof import("../../i18n/i18n")>("../../i18n/i18n");
  const fr: Record<string, string> = { City: "Ville", Library: "Bibliothèque", "{name}'s family": "Famille de {name}" };
  return { ...actual, getI18nSnapshot: () => ({ lang: "fr", strings: fr }), t: (s: string) => fr[s] ?? s };
});

import { blank, type GrampsRecord, type Records } from "../board/records";
import { boardDate, subtitleOf, titleOf } from "../board/view";

beforeAll(() => loadLocale("fr"));

describe("the board in French", () => {
  const date = blank("Date", { dateval: [12, 12, 2026, false] });

  it("writes dates in the chosen format and the interface language", () => {
    settings.format = DateFormat.ISO;
    expect(boardDate(date)).toBe("2026-12-12");
    settings.format = DateFormat.DAY_LONG_MONTH_YEAR;
    expect(boardDate(date)).toBe("12 décembre 2026");
  });

  it("shows a text-only date's text, and nothing for no date", () => {
    expect(boardDate(blank("Date", { modifier: 6, text: "un soir" }))).toContain("un soir");
    expect(boardDate(blank("Date", {}))).toBe("");
    expect(boardDate(undefined)).toBe("");
  });

  it("translates place and repository types and family names", () => {
    const records: Records = {
      p: blank<GrampsRecord>("Place", { handle: "p", place_type: { _class: "PlaceType", value: 4, string: "" } }),
      own: blank<GrampsRecord>("Place", { handle: "own", place_type: { _class: "PlaceType", value: 0, string: "Lieu-dit" } }),
      r: blank<GrampsRecord>("Repository", { handle: "r", type: { _class: "RepositoryType", value: 1, string: "" } }),
      f: blank<GrampsRecord>("Family", { handle: "f", father_handle: "j" }),
      j: blank<GrampsRecord>("Person", { handle: "j", primary_name: { first_name: "Jean", surname_list: [] } }),
    };
    expect(subtitleOf("p", records)).toBe("Ville");
    expect(subtitleOf("own", records)).toBe("Lieu-dit");
    expect(subtitleOf("r", records)).toBe("Bibliothèque");
    expect(titleOf("f", records)).toBe("Famille de Jean");
  });
});
