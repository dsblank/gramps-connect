// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderGrampletReadme } from "../grampletReadme";
import { readmeFor } from "../GrampletInfoDialog";

describe("renderGrampletReadme", () => {
  it("opens web links in a new tab and app links in place", () => {
    const html = renderGrampletReadme("[forum](https://example.org/t/1) and [Ann](#/person/I0001)");
    expect(html).toContain('<a href="https://example.org/t/1" target="_blank" rel="noreferrer noopener">forum</a>');
    expect(html).toContain('<a href="#/person/I0001">Ann</a>');
  });

  it("keeps a relative link's text but not the link", () => {
    const html = renderGrampletReadme("See [the code](gramplet.py).");
    expect(html).not.toContain("<a");
    expect(html).toContain("the code");
  });

  it("removes scripts and event handlers", () => {
    const html = renderGrampletReadme('<script>alert(1)</script><img src="https://x/y.png" onerror="alert(1)">\n\n**bold**');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).toContain("<strong>bold</strong>");
  });

  it("drops a javascript: link", () => {
    expect(renderGrampletReadme("[x](javascript:alert(1))")).not.toContain("javascript:");
  });
});

describe("readmeFor", () => {
  const g = { readme: "English", readmeTranslations: { de: "Deutsch", zh_CN: "中文" } };
  it("picks the locale, then its base language, then English", () => {
    expect(readmeFor(g, "zh_CN")).toBe("中文");
    expect(readmeFor(g, "de_AT")).toBe("Deutsch");
    expect(readmeFor(g, "fr")).toBe("English");
    expect(readmeFor({ readme: undefined }, "de")).toBeUndefined();
  });
});
