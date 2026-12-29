import { beforeEach, describe, expect, it, vi } from "vitest";

const { records, asked } = vi.hoisted(() => ({ records: {} as Record<string, any[]>, asked: [] as string[] }));
vi.mock("../apiFetch", async (original) => ({
  ...(await original<typeof import("../apiFetch")>()),
  apiFetch: async (url: string) => {
    const m = /\/api\/(\w+)\/\?handles=([^&]*)/.exec(url)!;
    asked.push(m[1]);
    const handles = m[2].split(",").map(decodeURIComponent);
    return new Response(JSON.stringify((records[m[1]] ?? []).filter((r) => handles.includes(r.handle))));
  },
}));

import { cardLines, cardTitle, fetchArticleCard, fetchArticlePictures, fetchStoryPictures, publicCard } from "../articleCards";

const date = (year: number) => ({ _class: "Date", calendar: 0, modifier: 0, quality: 0, dateval: [0, 0, year, false], text: "", sortval: year * 366, newyear: 0, year });
const event = (handle: string, type: string, year: number, place = "", priv = false) => ({ handle, type, date: date(year), place, private: priv });
const person = (handle: string, name: string, events: any[], extra = {}) => ({
  handle, private: false, birth_ref_index: -1, death_ref_index: -1, media_list: [],
  primary_name: { first_name: name, surname_list: [] },
  event_ref_list: events.map((e) => ({ ref: e.handle, role: "Primary", private: false })),
  extended: { events }, ...extra,
});

beforeEach(() => {
  asked.length = 0;
  records.places = [{ handle: "P1", title: "Vienna", private: true }];
  records.media = [{ handle: "DOC", mime: "application/pdf" }, { handle: "PIC", mime: "image/jpeg", private: false }];
  records.people = [
    person("I1", "Anna", [event("E0", "Residence", 1860), event("E1", "Birth", 1853, "P1"), event("E2", "Burial", 1920)], {
      birth_ref_index: 1, media_list: [{ ref: "DOC" }, { ref: "PIC", rect: [1, 2, 30, 40] }],
    }),
    person("I2", "Karl", [], { private: true }),
  ];
  records.families = [{
    handle: "F1", private: false, father_handle: "I2", mother_handle: "I1",
    event_ref_list: [{ ref: "E3", role: "Family" }], child_ref_list: [{ ref: "C1" }, { ref: "C2" }, { ref: "HIDDEN" }],
    extended: { events: [event("E3", "Marriage", 1875)], children: [{ handle: "C1" }, { handle: "C2", private: true }] },
  }];
});

describe("fetchArticleCard", () => {
  it("reads a person's photo, birth and death, with burial standing in for a missing death", async () => {
    const card = (await fetchArticleCard("tok", "person", "I1"))!;
    expect(cardTitle(card)).toContain("Anna");
    expect(cardLines(card)).toEqual(["Birth: 1853, Vienna", "Burial: 1920"]);
    expect(card.people[0].photo).toEqual({ handle: "PIC", rect: [1, 2, 30, 40], private: false });
  });

  it("isn't thrown off when an event the reader can't see is missing", async () => {
    records.people[0].extended.events.shift();
    expect(cardLines((await fetchArticleCard("tok", "person", "I1"))!)).toEqual(["Birth: 1853, Vienna", "Burial: 1920"]);
  });

  it("reads a family's partners, marriage and the children that can be seen", async () => {
    const card = (await fetchArticleCard("tok", "family", "F1"))!;
    expect(cardTitle(card)).toMatch(/Karl.* & .*Anna/);
    expect(cardLines(card)).toEqual(["Marriage: 1875", "Children: 2"]);
  });

  it("is null for a record that's gone", async () => {
    expect(await fetchArticleCard("tok", "person", "GONE")).toBeNull();
    expect(await fetchArticleCard("tok", "family", "GONE")).toBeNull();
  });
});

describe("publicCard", () => {
  it("drops what is private, and the card itself when nobody is left", async () => {
    const family = publicCard((await fetchArticleCard("tok", "family", "F1"))!)!;
    expect(cardTitle(family)).not.toContain("Karl");
    expect(cardLines(family)).toEqual(["Marriage: 1875", "Children: 1"]);
    expect(cardLines(publicCard((await fetchArticleCard("tok", "person", "I1"))!)!)).toEqual(["Birth: 1853", "Burial: 1920"]);
    expect(publicCard((await fetchArticleCard("tok", "person", "I2"))!)).toBeNull();
  });
});

describe("pictures for the Stories and Articles cards", () => {
  const link = (handle: string, start: number, end = start + 1) => ({ name: "link", value: `gramps://Media/handle/${handle}`, ranges: [[start, end]] });

  it("takes a story's first image, skipping other files and hidden photos", async () => {
    const story = (handle: string, points: unknown) => ({ handle, text: { string: JSON.stringify({ title: "T", points }), tags: [] } });
    records.notes = [
      story("S1", [{ text: "opening" }, { mediaRef: "HIDDEN", moreMediaRefs: ["DOC", "PIC"] }]),
      story("S2", [{ eventRef: "E" }]),
      { handle: "S3", text: { string: "not a story" } },
    ];
    const pictures = await fetchStoryPictures("tok", ["S1", "S2", "S3"]);
    expect(pictures.get("S1")?.photo?.handle).toBe("PIC");
    expect(pictures.get("S2")?.photo).toBeNull();
    expect(pictures.get("S3")?.photo).toBeNull();
    expect(asked).toEqual(["notes", "media"]);
  });

  it("takes an article's lead image, else the first picture in its text", async () => {
    records.media.push({ handle: "PIC2", mime: "image/png" });
    records.sources = [
      { handle: "A1", media_list: [{ ref: "PIC", rect: [1, 2, 3, 4] }], note_list: ["N1"] },
      { handle: "A2", media_list: [], note_list: ["N1"] },
      { handle: "A3", media_list: [] },
    ];
    // A link to a photo comes first, then an emoji, then two pictures.
    records.notes = [{ handle: "N1", text: { string: "see \u{1F600} \uFFFC \uFFFC", tags: [link("PIC", 8), link("PIC2", 6), link("PIC", 0, 3)] } }];
    const pictures = await fetchArticlePictures("tok", ["A1", "A2", "A3"]);
    expect(pictures.get("A1")?.photo).toMatchObject({ handle: "PIC", rect: [1, 2, 3, 4] });
    expect(pictures.get("A2")?.photo?.handle).toBe("PIC2");
    expect(pictures.get("A3")?.photo).toBeNull();
  });
});
