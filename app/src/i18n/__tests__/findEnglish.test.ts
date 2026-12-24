import { describe, expect, it } from "vitest";
import { findEnglish, placeholdersIn } from "../findEnglish";

const texts = (o: Record<string, string>) => Object.entries(o).map(([key, shown]) => ({ key, shown }));

describe("findEnglish", () => {
  const all = texts({
    "Written with the tree's template ({name}).": "Written with the tree's template ({name}).",
    "Written with the {name} template, set for this source.": "Skrevet med skabelonen {name}, valgt for denne kilde.",
    "{a}: {b}": "{a}: {b}",
    "Upload photo": "Upload photo",
    Title: "Titel",
    "{count} notes": "{count} noter",
    "Next": "Næste",
    "Forward": "Næste",
  });

  it("matches what is shown exactly, every text that reads so", () => {
    expect(findEnglish("Næste", all)).toEqual(["Next", "Forward"]);
  });

  it("finds a text whose {name} the app filled in, translated or not", () => {
    expect(findEnglish("Written with the tree's template (Forbedret).", all)).toEqual(["Written with the tree's template ({name})."]);
    expect(findEnglish("Skrevet med skabelonen Min (egen), valgt for denne kilde.", all))
      .toEqual(["Written with the {name} template, set for this source."]);
    expect(findEnglish("12 noter", all)).toEqual(["{count} notes"]);
  });

  it("finds a text whose %s the app filled in, translated or not", () => {
    const old = texts({
      "…and %s more in these 7 days": "…i jeszcze %s w tych 7 dniach",
      "%s and %d others": "%s and %d others",
      "%s of %s": "%s of %s",
    });
    expect(findEnglish("…i jeszcze 114 w tych 7 dniach", old)).toEqual(["…and %s more in these 7 days"]);
    expect(findEnglish("Anna and 3 others", old)).toEqual(["%s and %d others"]);
    expect(findEnglish("3 of 10", old)).toEqual([]);
    expect(placeholdersIn("%s and %d others, {name}")).toEqual(["%d", "%s", "{name}"]);
  });

  it("sees past a leading plus, a colon and a count", () => {
    expect(findEnglish("+ Upload photo", all)).toEqual(["Upload photo"]);
    expect(findEnglish("Titel:", all)).toEqual(["Title"]);
    expect(findEnglish("Titel ( 0 )", all)).toEqual(["Title"]);
  });

  it("finds nothing for text that isn't the app's, however short a pattern is", () => {
    expect(findEnglish("Fødsel: 27 jul 1929", all)).toEqual([]);
    expect(findEnglish("Mogens", all)).toEqual([]);
    expect(findEnglish("+", all)).toEqual([]);
  });

  it("takes the closest fit", () => {
    const two = texts({ "{x} is here": "{x} is here", "{x} photo is here": "{x} photo is here" });
    expect(findEnglish("A photo is here", two)).toEqual(["{x} photo is here"]);
  });
});
