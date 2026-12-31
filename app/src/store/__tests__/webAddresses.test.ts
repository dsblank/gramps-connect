import { describe, expect, it } from "vitest";
import { findWebAddresses, linkWebAddresses } from "../webAddresses";

const hrefs = (text: string) => findWebAddresses(text).map((a) => a.href);
const link = (href: string) => ({ type: "link", attrs: { href } });

describe("findWebAddresses", () => {
  it.each([
    ["See https://a.org/x, then http://b.org.", ["https://a.org/x", "http://b.org"]],
    ["(https://a.org/x)", ["https://a.org/x"]],
    ["https://en.wikipedia.org/wiki/Lincoln_(film).", ["https://en.wikipedia.org/wiki/Lincoln_(film)"]],
    ['<a href="https://a.org/?q=1&r=2#s">', ["https://a.org/?q=1&r=2#s"]],
    ["HTTPS://A.org", ["HTTPS://A.org"]],
    ["https:// and https://... and ftp://a.org", []],
  ])("%s", (text, expected) => expect(hrefs(text)).toEqual(expected));
});

describe("linkWebAddresses", () => {
  it("splits the text around an address", () => {
    expect(linkWebAddresses([{ type: "text", text: "See https://a.org now" }])).toEqual([
      { type: "text", text: "See " },
      { type: "text", text: "https://a.org", marks: [link("https://a.org")] },
      { type: "text", text: " now" },
    ]);
  });

  it("gives each part of a partly bold address the whole address", () => {
    const bold = { type: "bold" };
    expect(linkWebAddresses([{ type: "text", text: "https://a" }, { type: "text", text: ".org/x", marks: [bold] }])).toEqual([
      { type: "text", text: "https://a", marks: [link("https://a.org/x")] },
      { type: "text", text: ".org/x", marks: [bold, link("https://a.org/x")] },
    ]);
  });

  it("leaves existing links and code alone", () => {
    for (const mark of [link("https://b.org"), { type: "code" }]) {
      const nodes = [{ type: "text", text: "https://a.org", marks: [mark] }];
      expect(linkWebAddresses(nodes)).toEqual(nodes);
    }
  });
});
