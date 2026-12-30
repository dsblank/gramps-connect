import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const GERMAN: Record<string, string> = {
  "%(male_name)s was born on %(birth_date)s in %(birth_place)s.": "%(male_name)s wurde am %(birth_date)s in %(birth_place)s geboren.",
  "%(female_name)s died in %(month_year)s.": "%(female_name)s starb im %(month_year)s.",
  "%(female_name)s died %(death_date)s.": "%(female_name)s starb %(death_date)s.",
  Emigration: "Auswanderung", Birth: "Geburt", Baptism: "Taufe", Witness: "Zeuge", father: "Vater",
};
vi.mock("../translationsApi", () => ({
  fetchTranslations: async (strings: string[]) => Object.fromEntries(strings.filter((s) => GERMAN[s]).map((s) => [s, GERMAN[s]])),
}));

import { setLanguage } from "../../i18n/i18n";
import type { Moment } from "../storyText";
import { describeMoment, lifeSpanText, loadStoryWords, storyLanguage, storyOpening, storyTitle } from "../storyWords";

const moment = (change: Partial<Moment>): Moment => ({
  type: "Birth", subjects: ["Hans Meyer"], gender: 1, dateText: "5. Mai 1850", datePreposition: "on", placeTitle: "Berlin", description: "", ...change,
});

describe("a story's words in German", () => {
  beforeEach(async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      new Response(url === "/lang/app/de.json" ? readFileSync("public/lang/app/de.json", "utf8") : "{}")));
    await setLanguage("de");
    await loadStoryWords();
  });
  afterEach(async () => {
    await setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("uses Gramps' sentence, saying who a relative is", () => {
    expect(describeMoment(moment({ relation: "His father", kin: "father" }))).toEqual({
      title: "Geburt von Hans Meyer",
      text: "Hans Meyer (Vater) wurde am 5. Mai 1850 in Berlin geboren.",
    });
    expect(describeMoment(moment({ type: "Death", subjects: ["Anna"], gender: 0, dateText: "Mai 1920", datePreposition: "in", placeTitle: "" })).text).toBe("Anna starb im Mai 1920.");
  });

  it("doesn't put 'im' before a year alone", () => {
    expect(describeMoment(moment({ type: "Death", subjects: ["Anna"], gender: 0, dateText: "1920", datePreposition: "in", placeTitle: "" })).text).toBe("Anna starb 1920.");
    expect(describeMoment(moment({ type: "Marriage", subjects: ["Hans", "Anna"], dateText: "1878", datePreposition: "in" })).text).toBe("Hans und Anna heirateten 1878 in Berlin.");
  });

  it("tells a couple's marriage", () => {
    expect(describeMoment(moment({ type: "Marriage", subjects: ["Hans Meyer", "Anna Schmidt"], description: "in kleinem Kreis" })).text)
      .toBe("Hans Meyer und Anna Schmidt heirateten am 5. Mai 1850 in Berlin. In kleinem Kreis.");
  });

  it("names any other event", () => {
    expect(describeMoment(moment({ type: "Emigration" })).text).toBe("Auswanderung von Hans Meyer, 5. Mai 1850, Berlin.");
    // No sentence came for this one.
    expect(describeMoment(moment({ type: "Baptism" })).text).toBe("Taufe von Hans Meyer, 5. Mai 1850, Berlin.");
  });

  it("doesn't say someone else's event is theirs", () => {
    expect(describeMoment(moment({ type: "Baptism", role: "Witness" }))).toEqual({ title: "Taufe (Zeuge)", text: "Taufe: Hans Meyer (Zeuge), 5. Mai 1850, Berlin." });
  });

  it("opens the story", () => {
    expect(storyTitle("Hans Meyer")).toBe("Die Geschichte von Hans Meyer");
    expect(storyOpening(3, "Hans Meyer", { span: lifeSpanText(1850, null) })).toBe("3 Momente aus dem Leben von Hans Meyer (geboren 1850).");
    expect(storyOpening(5, "Hans & Anna", { children: 2 })).toBe("5 Momente aus dem Leben von Hans & Anna und ihren 2 Kindern.");
  });
});

describe("a language the app has no translation for", () => {
  it("gets the whole story in English", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    await setLanguage("sv");
    try {
      expect(storyLanguage()).toBe("en");
      expect(describeMoment(moment({})).text).toBe("Hans Meyer was born on 5. Mai 1850 in Berlin.");
      expect(storyTitle("Hans")).toBe("The Story of Hans");
    } finally {
      await setLanguage("en");
      vi.unstubAllGlobals();
    }
  });
});
