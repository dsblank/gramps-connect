import { readFileSync } from "node:fs";
import { loadLocale, parseDate } from "@gramps-connect/gramps-date";
import { expect, it } from "vitest";
import { ageRange, parseAge } from "../ageText";

it("reads ages in the forms dates have", () => {
  expect(parseAge("35")).toEqual({ min: 35, max: 35 });
  expect(parseAge(" about 35 ")).toEqual({ min: 30, max: 40 });
  expect(parseAge("about 3")).toEqual({ min: 2, max: 4 });
  expect(parseAge("before 40")).toEqual({ min: 0, max: 40 });
  expect(parseAge("after 60")).toEqual({ min: 60, max: 110 });
  expect(parseAge("between 30 and 45")).toEqual({ min: 30, max: 45 });
  expect(parseAge("from 30 to 45")).toEqual({ min: 30, max: 45 });
});

it("is null for anything else", () => {
  for (const text of ["", "child", "40s", "1921", "Jan 35", "between 30 and 1945"]) expect(parseAge(text), text).toBeNull();
});

// The help and the placeholder show ages to type: in every language, each
// has to be one that's read.
for (const lang of ["en", "de", "fr", "es", "pl", "it", "nl", "pt_BR", "da"]) {
  it(`reads the examples shown in ${lang}`, async () => {
    if (lang !== "en") await loadLocale(lang);
    const catalog = JSON.parse(readFileSync(`public/lang/app/${lang}.json`, "utf8")) as Record<string, string>;
    const helps = Object.keys(catalog).filter((k) => /^(An age in years|One side only: `before 40`|A range: `between 30)/.test(k));
    expect(helps).toHaveLength(3);
    const examples = helps.flatMap((k) => catalog[k].split("`").filter((_, i) => i % 2));
    expect(examples).toHaveLength(7);
    const shown = catalog["35, about 40, before 12, between 30 and 45"].split(", ");
    for (const text of [...examples, ...shown]) expect(ageRange(parseDate(text, { locale: lang })), text).not.toBeNull();
  });
}
