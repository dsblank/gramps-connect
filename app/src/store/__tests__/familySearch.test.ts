import { describe, expect, it } from "vitest";
import { profileIdIn, profileIdOf, profileUrl } from "../familySearch";

const attr = (type: unknown, value: string) => ({ _class: "Attribute", type, value, private: false });

describe("profileIdIn", () => {
  it.each([
    "KWCX-1AB",
    "  kwcx-1ab ",
    "https://www.familysearch.org/en/tree/person/details/KWCX-1AB",
    "https://www.familysearch.org/en/tree/person/KWCX-1AB?lang=en",
    "www.familysearch.org/en/tree/pedigree/portrait/KWCX-1AB",
    "https://www.familysearch.org/ark:/61903/4:1:KWCX-1AB?lang=en",
    "https://ancestors.familysearch.org/en/KWCX-1AB/jane-example-1811-1877",
    "https://api.familysearch.org/platform/tree/persons/KWCX-1AB",
  ])("reads the person's ID from %s", (text) => {
    expect(profileIdIn(text)).toBe("KWCX-1AB");
  });

  it.each([
    "",
    "Jane Example",
    // A record's ID looks the same, but isn't a person's.
    "https://www.familysearch.org/ark:/61903/1:1:MABC-1XY?lang=en",
    "https://www.familysearch.org/en/search/record/results?q.surname=Example",
    "https://www.familysearch.org/%E0%A4%A",
    "https://example.com/tree/person/details/KWCX-1AB",
    "https://notfamilysearch.org/tree/person/details/KWCX-1AB",
  ])("finds none in %s", (text) => {
    expect(profileIdIn(text)).toBeNull();
  });

  it("reads back the addresses it makes", () => {
    for (const page of ["details", "sources", "tree"] as const) {
      expect(profileIdIn(profileUrl("KWCX-1AB", page))).toBe("KWCX-1AB");
    }
  });
});

describe("profileIdOf", () => {
  it("finds the attribute in either form of its type, under the names Gramps uses", () => {
    expect(profileIdOf([attr("Caste", "x"), attr("_FSFTID", "KWCX-1AB")])).toBe("KWCX-1AB");
    expect(profileIdOf([attr({ _class: "AttributeType", value: 0, string: "_FSFTID" }, "KWCX-1AB")])).toBe("KWCX-1AB");
    expect(profileIdOf([attr("FamilySearch ID", "AAAA-AAA"), attr("_FSFTID", "KWCX-1AB")])).toBe("KWCX-1AB");
    expect(profileIdOf([attr("_FSFTID", "not an id")])).toBeNull();
    expect(profileIdOf([attr("Caste", "KWCX-1AB")])).toBeNull();
    expect(profileIdOf(undefined)).toBeNull();
  });
});
