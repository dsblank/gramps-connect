import { describe, expect, it } from "vitest";
import { withArticles } from "../sections/BacklinksSection";

describe("withArticles", () => {
  it("lists an article's note as the article, and leaves other notes", () => {
    const article = { handle: "S1", gramps_id: "S0001", title: "Anna's story", note_list: ["N1"] };
    const out = withArticles({ note: [{ handle: "N1" }, { handle: "N2" }], person: [{ handle: "I1" }] }, new Map([["N1", article]]));
    expect(out).toEqual({ note: [{ handle: "N2" }], blog: [article], person: [{ handle: "I1" }] });
  });
});
