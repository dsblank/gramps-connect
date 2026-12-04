import { describe, expect, it } from "vitest";
import { blank, type GrampsRecord, type Records } from "../board/records";
import { LEGACY_TEMPLATE, linesToText, STARTER_TEMPLATES } from "../citationTemplateSyntax";
import { fitTemplate, pathTarget, readCitation, SITE_TEMPLATES } from "../citationPaste";
import { templateLines } from "../templateLocal";

const FIND_A_GRAVE_SAMPLE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

const attrs = (record: GrampsRecord) =>
  Object.fromEntries(
    (record.attribute_list as { type: { string: string }; value: string }[]).map((a) => [a.type.string, a.value]),
  );

const starter = (name: string) => {
  const s = STARTER_TEMPLATES.find((tpl) => tpl.name === name)!;
  return { name: s.name, source: s.source, citation: s.citation };
};

describe("pathTarget", () => {
  it("knows where plain paths write", () => {
    expect(pathTarget("title", "source")).toEqual({ record: "source", field: "title" });
    expect(pathTarget("source.title", "citation")).toEqual({ record: "source", field: "title" });
    expect(pathTarget("attribute_list['URL'].value", "citation")).toEqual({ record: "citation", attribute: "URL" });
    expect(pathTarget("source.attribute_list['Original'].value", "citation")).toEqual({ record: "source", attribute: "Original" });
    expect(pathTarget("repositories[0].name", "source")).toEqual({ record: "repository", field: "name" });
    expect(pathTarget("page", "citation")).toEqual({ record: "citation", field: "page" });
  });
  it("refuses what can't be read back", () => {
    expect(pathTarget("page", "source")).toBeNull();
    expect(pathTarget("len(notes)", "citation")).toBeNull();
  });
  it("reads confidence by its label", () => {
    expect(pathTarget("confidence", "citation")).toEqual({ record: "citation", field: "confidence" });
  });
  it("skips a template with an unreadable slot", () => {
    expect(fitTemplate({ source: "`title`", citation: "`len(notes)`" }, "anything")).toBeNull();
  });
});

describe("Find a Grave", () => {
  const readings = readCitation(FIND_A_GRAVE_SAMPLE, [...SITE_TEMPLATES, ...STARTER_TEMPLATES]);

  it("reads the sample one best way, and renders it back the same", () => {
    const best = readings[0];
    expect(best.template.name).toBe("Find a Grave");
    expect(best.roundTrip).toBe(true);
    // Other fits leave an optional part out and let the slot before it
    // take its text; they match fewer of the template's own words.
    expect(best.ties).toBe(1);
    expect(best.coverage).toBeGreaterThan(0.2);
  });

  it("puts each part in its field", () => {
    const { source, citation, repository } = readings[0].candidate;
    expect(source.title).toBe("Find a Grave");
    expect(attrs(source)).toEqual({ Medium: "database and images" });
    expect(citation.page).toBe("229749789");
    expect(attrs(citation)).toEqual({
      URL: "https://www.findagrave.com/memorial/229749789/samuel-etter",
      Accessed: "26 Nov 2026",
      Item: "Samuel Etter (2 Jan 1758–15 Jan 1840)",
      Original: "Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA",
      Contributor: "Mosslady (contributor 48895586)",
    });
    expect(repository).toBeNull();
  });

  it("a generic starter that fits recognises far less of it", () => {
    const others = readings.filter((r) => r.template.name !== "Find a Grave");
    for (const r of others) expect(r.anchored).toBeLessThan(readings[0].anchored / 3);
  });
});

/** A citation rendered from records with `template`, as pasted text. */
function rendered(template: { source: string; citation: string }, records: Records, s: string, c: string): string {
  return linesToText(templateLines(template, { source: s, citation: c }, (h) => records[h])!).replace(/\n/g, " ");
}

const attr = (name: string, value: string) => blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });

describe("round trip through a starter", () => {
  it("reads back what the Online record starter wrote", () => {
    const records: Records = {
      R1: blank<GrampsRecord>("Repository", { handle: "R1", name: "FamilySearch" }),
      S1: blank<GrampsRecord>("Source", {
        handle: "S1", title: "England and Wales Census, 1881",
        attribute_list: [attr("Medium", "database with images"), attr("Original", "The National Archives, Kew")],
        reporef_list: [blank("RepoRef", { ref: "R1" })],
      }),
      C1: blank<GrampsRecord>("Citation", {
        handle: "C1", source_handle: "S1", page: "RG11/4321, folio 56, page 7",
        attribute_list: [
          attr("Item", "John Smith household, Leeds, Yorkshire"),
          attr("URL", "https://www.familysearch.org/ark:/61903/1:1:X9Z2-ABC"),
          attr("Accessed", "22 November 2026"),
        ],
      }),
    };
    const template = starter("Online record");
    const text = rendered(template, records, "S1", "C1");
    const readings = readCitation(text, [template]);
    const top = readings.filter((r) => r.anchored === readings[0].anchored);
    // The true split is among the best...
    const truth = top.find(
      (r) => r.candidate.citation.page === "RG11/4321, folio 56, page 7" && attrs(r.candidate.citation).Item === "John Smith household, Leeds, Yorkshire",
    );
    expect(truth).toBeDefined();
    expect(truth!.candidate.source.title).toBe("England and Wales Census, 1881");
    expect(truth!.candidate.repository?.name).toBe("FamilySearch");
    // ...but not alone: "; citing <Original>, <page>" has commas on both
    // sides of the ", ", and the repository runs straight into the Item
    // ("FamilySearch John Smith household"), so every split renders back
    // identically.
    expect(readings[0].ties).toBeGreaterThan(1);
  });
});

describe("text on several lines", () => {
  const legacy = { name: "Legacy", ...LEGACY_TEMPLATE };
  const oneLine = 'Hart, Thomas, "The Hart Family of Sangamon County", Springfield: Privately printed, 1931 p. 47';
  const twoLines = 'Hart, Thomas, "The Hart Family of Sangamon County", Springfield: Privately printed, 1931\np. 47';
  it("takes the line break as where the source and the citation meet", () => {
    const best = readCitation(twoLines, [legacy])[0];
    expect(best.ties).toBe(1);
    expect(Object.fromEntries(best.values)).toEqual({
      "source:author": "Hart, Thomas",
      "source:title": "The Hart Family of Sangamon County",
      "source:pubinfo": "Springfield: Privately printed, 1931",
      "citation:page": "p. 47",
    });
  });
  it("on one line, can't tell", () => {
    expect(readCitation(oneLine, [legacy])[0].ties).toBeGreaterThan(1);
  });
  it("still reads text whose line break isn't between source and citation", () => {
    const wrapped = FIND_A_GRAVE_SAMPLE.replace(", memorial page for", ",\nmemorial page for");
    expect(readCitation(wrapped, SITE_TEMPLATES)[0]?.values.get("citation:page")).toBe("229749789");
  });
});

describe("FamilySearch's Copy Citation", () => {
  const text = '"United States, Social Security Numerical Identification Files (NUMIDENT), 1936-2007", FamilySearch (https://www.familysearch.org/ark:/61903/1:1:6K3G-8D53 : Tue Jul 07 06:10:55 UTC 2026), Frederick E Blank.';
  it("reads one way: \" : \" after the web address, not the \":\" inside it", () => {
    const best = readCitation(text, SITE_TEMPLATES.filter((tpl) => tpl.name === "FamilySearch"))[0];
    expect(best.ties).toBe(1);
    expect(best.values.get("citation:attribute_list['URL'].value")).toBe("https://www.familysearch.org/ark:/61903/1:1:6K3G-8D53");
    expect(best.values.get("citation:attribute_list['Accessed'].value")).toBe("Tue Jul 07 06:10:55 UTC 2026");
    expect(best.values.get("citation:attribute_list['Item'].value")).toBe("Frederick E Blank");
  });
});

