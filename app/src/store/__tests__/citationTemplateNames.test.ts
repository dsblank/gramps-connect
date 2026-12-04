import { describe, expect, it } from "vitest";
import { DEFAULT_CITATION_ELEMENTS } from "../displaySettings";
import { LEGACY_TEMPLATE, SITE_TEMPLATES, STARTER_TEMPLATES } from "../citationTemplateSyntax";
import { lineFromNames, lineToNames, namesForLine, templateFromNames, templateToNames } from "../citationTemplateNames";

const parts = DEFAULT_CITATION_ELEMENTS;

describe("citation templates written with part names", () => {
  it("shows paths a part names by its name, and keeps the rest", () => {
    expect(lineToNames("`title`, `attribute_list['Medium'].value`[ (`len(notes)`)]", "source", parts)).toBe(
      "`Title`, `Kind of record`[ (`len(notes)`)]",
    );
    expect(lineToNames("`attribute_list[\"URL\"].value`; `source.title`", "citation", parts)).toBe("`Web address`; `Title`");
  });

  it("writes names back as paths, ignoring case, and leaves anything else", () => {
    expect(lineFromNames("`web address` [`Page or number`] `page` `unknown thing`", "citation", parts)).toBe(
      "`attribute_list['URL'].value` [`page`] `page` `unknown thing`",
    );
    expect(lineFromNames("`Kind of record`", "citation", parts)).toBe("`source.attribute_list['Medium'].value`");
  });

  it("names both Originals by default: the citation's is \"Original record\"", () => {
    expect(lineToNames("`attribute_list['Original'].value`", "citation", parts)).toBe("`Original record`");
    expect(lineToNames("`source.attribute_list['Original'].value`", "citation", parts)).toBe("`Where the original is`");
    expect(lineToNames("`attribute_list['Original'].value`", "source", parts)).toBe("`Where the original is`");
  });

  it("a name used on both sides means the citation's on the citation line; the source's stays a path", () => {
    const clash = [
      { key: "source:attr:Original", name: "Original" },
      { key: "citation:attr:Original", name: "Original" },
    ];
    expect(lineToNames("`attribute_list['Original'].value`", "citation", clash)).toBe("`Original`");
    expect(lineToNames("`source.attribute_list['Original'].value`", "citation", clash)).toBe("`source.attribute_list['Original'].value`");
    expect(lineToNames("`attribute_list['Original'].value`", "source", clash)).toBe("`Original`");
  });

  it("round-trips every built-in template", () => {
    for (const tpl of [LEGACY_TEMPLATE, ...SITE_TEMPLATES, ...STARTER_TEMPLATES]) {
      expect(templateFromNames(templateToNames(tpl, parts), parts)).toEqual(tpl);
    }
  });

  it("keeps escapes and unclosed backticks", () => {
    expect(lineToNames("\\`title\\` `title` `page", "source", parts)).toBe("\\`title\\` `Title` `page");
  });

  it("lists the names a line can use", () => {
    const source = namesForLine("source", parts).map((n) => n.name);
    expect(source).toContain("Title");
    expect(source).not.toContain("Web address");
    const citation = namesForLine("citation", parts);
    expect(citation).toContainEqual({ name: "Web address", path: "attribute_list['URL'].value" });
    expect(citation).toContainEqual({ name: "Title", path: "source.title" });
  });
});
