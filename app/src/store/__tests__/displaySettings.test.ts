import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DateFormat, loadLocale } from "@gramps-connect/gramps-date";
import {
  BUILTIN_TEMPLATES,
  DEFAULT_CITATION_ELEMENTS,
  DEFAULT_DISPLAY_SETTINGS,
  DEFAULT_MIN_COVERAGE,
  DEFAULT_MIN_LEAD,
  FULL_PLACE_FORMAT,
  activeCitationTemplate,
  builtinTemplateId,
  chooseCitationFormat,
  chooseGrampsFormat,
  grampsFormatFor,
  isValidIdTemplate,
  isValidNameFormat,
  sharedFormatFor,
  nameKeywordsToCodes,
  normalizeDisplaySettings,
  saveDisplaySettings,
  saveRepositoryFormat,
} from "../displaySettings";

// Languages other than English load on demand.
beforeAll(async () => {
  await Promise.all(["de", "fr", "sv"].map((code) => loadLocale(code)));
});

vi.mock("../../auth/auth", () => ({ getToken: vi.fn(async () => "tok") }));

describe("normalizeDisplaySettings", () => {
  it("returns defaults for nothing stored", () => {
    expect(normalizeDisplaySettings(undefined)).toEqual(DEFAULT_DISPLAY_SETTINGS);
    expect(normalizeDisplaySettings("junk")).toEqual(DEFAULT_DISPLAY_SETTINGS);
  });

  it("keeps valid values", () => {
    const custom = { name: "City", levels: "0", language: "de", street: 2, reverse: true };
    const settings = normalizeDisplaySettings({
      date: { format: DateFormat.ISO },
      name: { format: "%l, %f", surnames: "none" },
      place: { auto: false, active: 1, formats: [FULL_PLACE_FORMAT, custom] },
    });
    expect(settings).toEqual({
      version: 1,
      date: { format: DateFormat.ISO, byLanguage: {}, aboutRange: 50 },
      name: { format: "%l, %f", surnames: "none" },
      place: { auto: false, active: 1, formats: [FULL_PLACE_FORMAT, custom] },
      ids: DEFAULT_DISPLAY_SETTINGS.ids,
      living: { maxAge: 110, maxSiblingGap: 34, minGeneration: 14, avgGeneration: 20 },
      citation: { formatter: "legacy", templates: [], elements: DEFAULT_CITATION_ELEMENTS, minCoverage: DEFAULT_MIN_COVERAGE, minLead: DEFAULT_MIN_LEAD, byMediaType: [], byRepository: [] },
    });
  });

  it("keeps the tree's citation templates that parse, and a formatter naming one", () => {
    const good = { id: "tpl-a", name: " Mine ", source: "`title`", citation: "[`page`]" };
    const settings = normalizeDisplaySettings({
      citation: {
        formatter: "tpl-a",
        templates: [
          good,
          { ...good }, // duplicate id
          { id: "tpl-b", name: "Broken", source: "[`title`", citation: "" },
          { id: "legacy", name: "Shadow", source: "", citation: "" },
          { id: "tpl-c", name: "", source: "", citation: "" },
          "junk",
        ],
      },
    });
    expect(settings.citation).toMatchObject({ formatter: "tpl-a", templates: [{ ...good, name: "Mine" }] });
    expect(normalizeDisplaySettings({ citation: { formatter: "tpl-b", templates: [good] } }).citation.formatter).toBe("legacy");
  });

  it("keeps a known citation formatter, else Legacy", () => {
    expect(normalizeDisplaySettings({ citation: { formatter: "enhanced" } }).citation.formatter).toBe("enhanced");
    for (const bad of ["cite-legacy", "csl", 1, null]) {
      expect(normalizeDisplaySettings({ citation: { formatter: bad } }).citation.formatter).toBe("legacy");
    }
  });

  it("keeps a whole-number living age limit from 1 to 200, else 110", () => {
    expect(normalizeDisplaySettings({ living: { maxAge: 95 } }).living.maxAge).toBe(95);
    for (const bad of [0, 201, 99.5, "100", null]) {
      expect(normalizeDisplaySettings({ living: { maxAge: bad } }).living.maxAge).toBe(110);
    }
  });

  it("falls back per field on bad values", () => {
    const settings = normalizeDisplaySettings({
      date: { format: 42 },
      name: { format: "<script>", surnames: "icelandic" },
      place: { auto: "yes", active: 7, formats: [FULL_PLACE_FORMAT, { name: 3 }, { name: "A", levels: ":", street: 9 }] },
    });
    expect(settings.date.format).toBe(DEFAULT_DISPLAY_SETTINGS.date.format);
    expect(settings.name).toEqual({ format: "", surnames: "father" });
    expect(settings.place.auto).toBe(true);
    // The malformed entry is dropped, street clamps to 0, and the
    // out-of-range active index falls back to Full.
    expect(settings.place.formats).toEqual([FULL_PLACE_FORMAT, { name: "A", levels: ":", language: "", street: 0, reverse: false }]);
    expect(settings.place.active).toBe(0);
  });

  it("always pins Full as format 0", () => {
    const settings = normalizeDisplaySettings({ place: { formats: [{ name: "Edited", levels: "0", language: "", street: 0, reverse: false }] } });
    expect(settings.place.formats).toEqual([FULL_PLACE_FORMAT]);
  });
});

describe("per-language date formats", () => {
  it("a format every language has becomes the shared one; a language-only one stays with that language", () => {
    // German 4 "Tag. Monat Jahr" is the shared DAY_LONG_MONTH_YEAR.
    let s = chooseGrampsFormat(DEFAULT_DISPLAY_SETTINGS, "de", 4);
    expect(s.date).toEqual({ format: DateFormat.DAY_LONG_MONTH_YEAR, byLanguage: {}, aboutRange: 50 });
    expect(grampsFormatFor(s, "fr")).toBe(2); // French writes it as its format 2

    // German 6 (leading zeros) exists only in German.
    s = chooseGrampsFormat(s, "de", 6);
    expect(s.date).toEqual({ format: DateFormat.DAY_LONG_MONTH_YEAR, byLanguage: { de: 6 }, aboutRange: 50 });
    expect(grampsFormatFor(s, "de")).toBe(6);
    expect(grampsFormatFor(s, "fr")).toBe(2);
    expect(sharedFormatFor("de", 6)).toBeUndefined();

    // Picking a shared one again clears German's own choice.
    s = chooseGrampsFormat(s, "de", 0);
    expect(s.date).toEqual({ format: DateFormat.ISO, byLanguage: {}, aboutRange: 50 });
  });

  it("normalizes the stored per-language map", () => {
    const s = normalizeDisplaySettings({ date: { format: 1, byLanguage: { de: 6, "bad key": 1, fr: -1, es: "x" } } });
    expect(s.date.byLanguage).toEqual({ de: 6 });
  });
});

describe("ID templates", () => {
  it("validates and keeps them per type", () => {
    expect(isValidIdTemplate("I%04d")).toBe(true);
    expect(isValidIdTemplate("ID-%d-x")).toBe(true);
    expect(isValidIdTemplate("I%04s")).toBe(false);
    expect(isValidIdTemplate("I")).toBe(false);
    expect(isValidIdTemplate("I%d%d")).toBe(false);
    const settings = normalizeDisplaySettings({ ids: { person: "P%05d", family: "bad", note: 3 } });
    expect(settings.ids.person).toBe("P%05d");
    expect(settings.ids.family).toBe("");
    expect(settings.ids.note).toBe("");
  });
});

describe("isValidNameFormat", () => {
  it("accepts the built-ins and rejects other characters", () => {
    expect(isValidNameFormat("%1m %2m %o, %f %1y %s %0m")).toBe(true);
    expect(isValidNameFormat("")).toBe(true);
    expect(isValidNameFormat("%f-%l")).toBe(false);
  });
});

describe("saveDisplaySettings", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("preserves other keys in the tree config blob", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return new Response("{}", { status: 200 });
      return new Response(JSON.stringify({ other: { keep: 1 }, display: { version: 1 } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const next = { ...DEFAULT_DISPLAY_SETTINGS, date: { format: DateFormat.ISO, byLanguage: {}, aboutRange: 50 } };
    await saveDisplaySettings(next);
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(put[0]).toMatch(/\/api\/trees\/-\/config$/);
    expect(JSON.parse(put[1]!.body as string)).toEqual({ other: { keep: 1 }, display: next });
  });

  it("sets one repository's template in the settings as the server has them now", async () => {
    // Someone else set R2's, and the date format, since this page loaded.
    let stored: Record<string, unknown> = {
      display: { version: 1, date: { format: DateFormat.ISO }, citation: { byRepository: [{ repository: "R2", formatter: "legacy" }] } },
    };
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") stored = JSON.parse(init.body as string);
      return new Response(JSON.stringify(stored), { status: 200 });
    }));
    const now = () => normalizeDisplaySettings(stored.display);
    await saveRepositoryFormat("R1", "Newspaper");
    expect(now().citation.byRepository).toEqual([{ repository: "R2", formatter: "legacy" }, { repository: "R1", formatter: "builtin:Newspaper" }]);
    expect(now().date.format).toBe(DateFormat.ISO);
    await saveRepositoryFormat("R1", "Enhanced");
    expect(now().citation.byRepository[1]).toEqual({ repository: "R1", formatter: "enhanced" });
    await saveRepositoryFormat("R1", "");
    expect(now().citation.byRepository).toEqual([{ repository: "R2", formatter: "legacy" }]);
    await expect(saveRepositoryFormat("R1", "Gone")).rejects.toThrow(/Gone/);
  });
});

describe("nameKeywordsToCodes", () => {
  it("converts desktop's keyword formats to %-codes", () => {
    expect(nameKeywordsToCodes("SURNAME, given (common)")).toBe("%L, %f (%x)");
    expect(nameKeywordsToCodes("Given Surname")).toBe("%f %l");
    // Longest keyword first: notpatronymic isn't eaten by patronymic.
    expect(nameKeywordsToCodes("notpatronymic patronymic[sur]")).toBe("%o %1y");
    expect(nameKeywordsToCodes('"%f %l"')).toBe("%f %l");
  });

  it("leaves unknown (e.g. translated) words, which then fail validation", () => {
    const converted = nameKeywordsToCodes("Nachname, Vorname");
    expect(isValidNameFormat(converted)).toBe(false);
  });
});


describe("chooseCitationFormat", () => {
  const mine = { id: "tpl-a", name: "Archive First", source: "`title`", citation: "`page`" };
  const settings = normalizeDisplaySettings({ citation: { formatter: "enhanced", templates: [mine] } });

  it("uses the tree's format when nothing is asked for", () => {
    expect(chooseCitationFormat(settings, "")).toEqual({ choice: { formatter: "enhanced", template: null }, unknown: null, byMediaType: null, byRepository: false });
  });

  it("finds a template or built-in by name, ignoring case and spaces", () => {
    expect(chooseCitationFormat(settings, " archive first ").choice).toEqual({ formatter: null, template: mine });
    expect(chooseCitationFormat(settings, "LEGACY").choice).toEqual({ formatter: "legacy", template: null });
  });

  it("falls back to the tree's format for a name it doesn't have, and says which", () => {
    expect(chooseCitationFormat(settings, "Gone ")).toEqual({
      choice: { formatter: "enhanced", template: null },
      unknown: "Gone",
      byMediaType: null, byRepository: false,
    });
    const withTemplate = normalizeDisplaySettings({ citation: { formatter: "tpl-a", templates: [mine] } });
    expect(chooseCitationFormat(withTemplate, "Gone").choice).toEqual({ formatter: null, template: mine });
  });
  it("finds a built-in template by name without the tree having it", () => {
    const fag = BUILTIN_TEMPLATES.find((b) => b.name === "Find a Grave")!;
    expect(chooseCitationFormat(settings, "find a grave").choice.template?.citation).toBe(fag.citation);
    expect(chooseCitationFormat(settings, "Book").choice.template?.name).toBe("Book");
  });

  it("a tree template of the same name replaces the built-in", () => {
    const copy = { id: "tpl-b", name: "Find a Grave", source: "`title`", citation: "Memorial `page`" };
    const own = normalizeDisplaySettings({ citation: { formatter: builtinTemplateId("Find a Grave"), templates: [copy] } });
    expect(chooseCitationFormat(own, "Find a Grave").choice.template).toEqual(copy);
    // Chosen in Preferences by the built-in's id, it's the tree's copy that's used.
    expect(activeCitationTemplate(own)).toEqual(copy);
  });

  describe("a template for a kind of source", () => {
    const at = (mediaType: string) => ({ repository: "R1", mediaType });
    const byType = normalizeDisplaySettings({
      citation: {
        formatter: "enhanced",
        templates: [mine],
        byMediaType: [
          { mediaType: "Newspaper", formatter: builtinTemplateId("Newspaper") },
          { mediaType: "Book", formatter: "tpl-a" },
          { mediaType: "Film", formatter: "legacy" },
        ],
      },
    });

    it("is used when nothing is asked for, matching the media type in any case", () => {
      expect(chooseCitationFormat(byType, "", at("newspaper"))).toMatchObject({ choice: { template: { name: "Newspaper" } }, byMediaType: "Newspaper" });
      expect(chooseCitationFormat(byType, "", at("Book")).choice).toEqual({ formatter: null, template: mine });
      expect(chooseCitationFormat(byType, "", at("Film")).choice).toEqual({ formatter: "legacy", template: null });
    });

    it("gives way to a template the record asks for", () => {
      expect(chooseCitationFormat(byType, "Legacy", at("Newspaper"))).toEqual({ choice: { formatter: "legacy", template: null }, unknown: null, byMediaType: null, byRepository: false });
    });

    it("is what a name the tree doesn't have falls back to", () => {
      expect(chooseCitationFormat(byType, "Gone", at("Newspaper"))).toMatchObject({ unknown: "Gone", byMediaType: "Newspaper" });
    });

    it("leaves other kinds of source, and sources with none, to the tree's default", () => {
      expect(chooseCitationFormat(byType, "", at("Map"))).toEqual({ choice: { formatter: "enhanced", template: null }, unknown: null, byMediaType: null, byRepository: false });
      expect(chooseCitationFormat(byType, "", at("")).byMediaType).toBeNull();
    });

    it("keeps each kind once and only formats there are", () => {
      const s = normalizeDisplaySettings({
        citation: {
          templates: [mine],
          byMediaType: [
            { mediaType: " Book ", formatter: "tpl-a" },
            { mediaType: "book", formatter: "legacy" },
            { mediaType: "Map", formatter: "tpl-gone" },
            { mediaType: "", formatter: "legacy" },
            { mediaType: "Photo" },
          ],
        },
      });
      expect(s.citation.byMediaType).toEqual([{ mediaType: "Book", formatter: "tpl-a" }]);
      expect(normalizeDisplaySettings({}).citation.byMediaType).toEqual([]);
    });
  });

  describe("a template for a repository", () => {
    const byRepo = normalizeDisplaySettings({
      citation: {
        formatter: "legacy",
        templates: [mine],
        byMediaType: [{ mediaType: "Newspaper", formatter: builtinTemplateId("Newspaper") }],
        byRepository: [
          { repository: "R1", formatter: "tpl-a" },
          { repository: "R1", formatter: "legacy" },
          { repository: "R2", formatter: "tpl-gone" },
          { repository: "", formatter: "legacy" },
        ],
      },
    });

    it("keeps each repository once and only formats there are", () => {
      expect(byRepo.citation.byRepository).toEqual([{ repository: "R1", formatter: "tpl-a" }]);
    });

    it("comes before the one for its media type, which other repositories still use", () => {
      expect(chooseCitationFormat(byRepo, "", { repository: "R1", mediaType: "Newspaper" })).toEqual({
        choice: { formatter: null, template: mine }, unknown: null, byMediaType: null, byRepository: true,
      });
      expect(chooseCitationFormat(byRepo, "", { repository: "R2", mediaType: "Newspaper" })).toMatchObject({ byMediaType: "Newspaper", byRepository: false });
    });

    it("gives way to a template the record asks for, but not to one that's gone", () => {
      expect(chooseCitationFormat(byRepo, "Legacy", { repository: "R1", mediaType: "" })).toMatchObject({ choice: { formatter: "legacy" }, byRepository: false });
      expect(chooseCitationFormat(byRepo, "Gone", { repository: "R1", mediaType: "" })).toMatchObject({ unknown: "Gone", byRepository: true });
    });
  });

  it("keeps a built-in template chosen as the tree's format", () => {
    const chosen = normalizeDisplaySettings({ citation: { formatter: builtinTemplateId("Online record"), templates: [] } });
    expect(chosen.citation.formatter).toBe(builtinTemplateId("Online record"));
    expect(chooseCitationFormat(chosen, "").choice.template?.name).toBe("Online record");
  });
});

describe("citation elements and recognition", () => {
  it("defaults when nothing is stored, and keeps valid stored ones", () => {
    expect(normalizeDisplaySettings({}).citation.elements).toEqual(DEFAULT_CITATION_ELEMENTS);
    const elements = [
      { key: "citation:attr:Cemetery", name: " Cemetery " },
      { key: "citation:page", name: "Memorial ID" },
      { key: "citation:page", name: "Twice" },
      { key: "source:nonsense", name: "Bad key" },
      { key: "citation:attr:Empty", name: " " },
    ];
    const settings = normalizeDisplaySettings({ citation: { elements, minCoverage: 12 } });
    expect(settings.citation.elements).toEqual([
      { key: "citation:attr:Cemetery", name: "Cemetery" },
      { key: "citation:page", name: "Memorial ID" },
    ]);
    expect(settings.citation.minCoverage).toBe(12);
    expect(normalizeDisplaySettings({ citation: { minCoverage: 0 } }).citation.minCoverage).toBe(DEFAULT_MIN_COVERAGE);
    expect(normalizeDisplaySettings({ citation: { minLead: 2.5 } }).citation.minLead).toBe(2.5);
    expect(normalizeDisplaySettings({ citation: { minLead: 0.5 } }).citation.minLead).toBe(DEFAULT_MIN_LEAD);
  });
});
