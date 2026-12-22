// Dates as people write them, which the language's Gramps parser leaves as
// text (locales/typedForms.ts).
import { before, test } from "node:test";
import assert from "node:assert/strict";

import { availableLocales, loadLocale } from "../locale.js";
import { TYPED_FORMS } from "../locales/typedForms.js";
import { parseDate } from "../parse.js";
import { Calendar, Modifier, Quality } from "../types.js";

for (const code of availableLocales()) {
  const locale = code.replace("_", "-");
  test(`${code}: reads the language's standard written dates`, async () => {
    assert.ok(Intl.DateTimeFormat.supportedLocalesOf(locale).length, `no ${locale} in this Node`);
    await loadLocale(code);
    const bad: string[] = [];
    const styles: [Intl.DateTimeFormatOptions, number][] = [
      [{ dateStyle: "long" }, 12], [{ dateStyle: "medium" }, 12], [{ month: "long", year: "numeric" }, 0],
    ];
    for (const [options, day] of styles) {
      const format = new Intl.DateTimeFormat(`${locale}-u-ca-gregory-nu-latn`, { ...options, timeZone: "UTC" });
      for (let month = 1; month <= 12; month++) {
        const text = format.format(Date.UTC(1850, month - 1, 12));
        const d = parseDate(text, { locale: code });
        if (d.modifier !== Modifier.NONE || d.dateval.join() !== [day, month, 1850, false].join()) bad.push(`${text} -> ${d.text || d.dateval}`);
      }
    }
    assert.deepEqual(bad, []);
  });
}

test("each language's words for BCE, before or after the year, with and without spaces", async () => {
  for (const code of availableLocales()) {
    await loadLocale(code);
    for (const word of (TYPED_FORMS[code] ?? TYPED_FORMS[code.split("_")[0]])?.bceWords ?? []) {
      for (const text of [`44 ${word}`, `44 ${word.replace(/\. /g, ".")}`, `${word} 44`]) {
        assert.deepEqual(parseDate(text, { locale: code }).dateval, [0, 0, -44, false], `${code}: ${text}`);
      }
    }
  }
});

test("articles, ordinals and the words that go with them", async () => {
  const day = [12, 1, 1850, false], first = [1, 1, 1850, false], both = [...day, 3, 3, 1851, false];
  const cases: [string, string, Modifier, (number | boolean)[]][] = [
    ["en", "January 12th, 1850", Modifier.NONE, day],
    ["en", "1st of January 1850", Modifier.NONE, first],
    ["en", "before the 12th of January 1850", Modifier.BEFORE, day],
    ["fr", "1er janvier 1850", Modifier.NONE, first],
    ["fr", "avant le 12 janvier 1850", Modifier.BEFORE, day],
    ["fr", "entre le 12 janvier 1850 et le 3 mars 1851", Modifier.RANGE, both],
    ["fr", "du 12 janvier 1850 au 3 mars 1851", Modifier.SPAN, both],
    ["it", "1º gennaio 1850", Modifier.NONE, first],
    ["it", "tra il 12 gennaio 1850 e il 3 marzo 1851", Modifier.RANGE, both],
    ["de", "vor dem 12. Januar 1850", Modifier.BEFORE, day],
    ["de", "vom 12. Januar 1850 bis zum 3. März 1851", Modifier.SPAN, both],
    ["ca", "abans del 12 de gener de 1850", Modifier.BEFORE, day],
    ["pt_BR", "antes de 12 de janeiro de 1850", Modifier.BEFORE, day],
    ["pt_PT", "entre 12 de janeiro de 1850 e 3 de março de 1851", Modifier.RANGE, both],
    ["da", "før den 12. januar 1850", Modifier.BEFORE, day],
    ["ru", "12 января 1850 года", Modifier.NONE, day],
    ["vi", "ngày 12 tháng 1 năm 1850", Modifier.NONE, day],
  ];
  for (const [code, text, modifier, dateval] of cases) {
    await loadLocale(code);
    const d = parseDate(text, { locale: code });
    assert.equal(d.modifier, modifier, `${code}: ${text}`);
    assert.deepEqual(d.dateval, dateval, `${code}: ${text}`);
  }
});

test("Croatian lip is June (lipanj), not Polish lipiec", async () => {
  await loadLocale("hr");
  assert.deepEqual(parseDate("12. lip 1850.", { locale: "hr" }).dateval, [12, 6, 1850, false]);
  assert.deepEqual(parseDate("12. lis 1850.", { locale: "hr" }).dateval, [12, 10, 1850, false]);
});

test("text that isn't a date stays text", async () => {
  const phrases = [
    "spring 1850", "winter of 1850", "Easter 1850", "the 1850s", "early 1850", "late January 1850", "unknown", "in infancy", "12 children in 1850",
    "aged 12 in 1850", "32 January 1850", "12.13.14.1850", "2 weeks before Christmas 1850", "stillborn 1850", "died young", "census of 1850",
  ];
  for (const code of ["en", "da", "ru", "es"]) {
    await loadLocale(code);
    for (const text of phrases) {
      const d = parseDate(text, { locale: code });
      assert.equal(d.modifier, Modifier.TEXTONLY, `${code}: ${text} -> ${d.dateval}`);
      assert.equal(d.text, text);
    }
  }
});

// Spanish in full.

before(async () => { await loadLocale("es"); });
const parse = (text: string) => parseDate(text, { locale: "es" });

const JAN_12: [number, number, number, boolean] = [12, 1, 1850, false];

test("day de month de year", () => {
  for (const text of ["12 de enero de 1850", "12 de Enero de 1850", "12 de enero del 1850", "12 de enero 1850", "12 de ene. de 1850", "el 12 de enero de 1850", "12 enero 1850"]) {
    const d = parse(text);
    assert.equal(d.modifier, Modifier.NONE, text);
    assert.deepEqual(d.dateval, JAN_12, text);
  }
  assert.deepEqual(parse("1º de mayo de 1850").dateval, [1, 5, 1850, false]);
  assert.deepEqual(parse("1.º de mayo de 1850").dateval, [1, 5, 1850, false]);
  assert.deepEqual(parse("enero de 1850").dateval, [0, 1, 1850, false]);
  assert.deepEqual(parse("12 de enero de 1745/6").dateval, [12, 1, 1746, true]);
});

test("modifiers, qualities and calendars around it", () => {
  const cases: [string, Modifier][] = [
    ["antes del 12 de enero de 1850", Modifier.BEFORE],
    ["antes de 12 de enero de 1850", Modifier.BEFORE],
    ["después del 12 de enero de 1850", Modifier.AFTER],
    ["hacia el 12 de enero de 1850", Modifier.ABOUT],
    ["desde el 12 de enero de 1850", Modifier.FROM],
    ["hasta el 12 de enero de 1850", Modifier.TO],
  ];
  for (const [text, modifier] of cases) {
    assert.equal(parse(text).modifier, modifier, text);
    assert.deepEqual(parse(text).dateval, JAN_12, text);
  }
  const estimated = parse("estimado 12 de enero de 1850 (Juliano)");
  assert.equal(estimated.quality, Quality.ESTIMATED);
  assert.equal(estimated.calendar, Calendar.JULIAN);
  assert.deepEqual(estimated.dateval, JAN_12);
  const french = parse("5 de brumario de 8 (Republicano francés)");
  assert.equal(french.calendar, Calendar.FRENCH);
  assert.deepEqual(french.dateval, [5, 2, 8, false]);
});

test("ranges and spans", () => {
  const both = [12, 1, 1850, false, 3, 3, 1851, false];
  for (const text of ["del 12 de enero de 1850 al 3 de marzo de 1851", "de 12 de enero de 1850 a 3 de marzo de 1851"]) {
    assert.equal(parse(text).modifier, Modifier.SPAN, text);
    assert.deepEqual(parse(text).dateval, both, text);
  }
  const range = parse("entre el 12 de enero de 1850 y el 3 de marzo de 1851");
  assert.equal(range.modifier, Modifier.RANGE);
  assert.deepEqual(range.dateval, both);
  assert.deepEqual(parse("de enero de 1850 a marzo de 1851").dateval, [0, 1, 1850, false, 0, 3, 1851, false]);
});

test("BCE as a. C.", () => {
  for (const text of ["44 a.C.", "44 a. C.", "44 a.\u00a0C.", "44 a.C", "44 aC", "44 AC", "44 a. de C.", "44 antes de Cristo", "44 B.C."]) {
    assert.deepEqual(parse(text).dateval, [0, 0, -44, false], text);
  }
  assert.deepEqual(parse("15 de marzo de 44 a. C.").dateval, [15, 3, -44, false]);
  assert.deepEqual(parse("de 100 a. C. a 44 a. C.").dateval, [0, 0, -100, false, 0, 0, -44, false]);
});

test("what isn't a date stays as typed", () => {
  for (const text of ["31 de febrero de 1850", "12 de enero", "doce de enero de 1850", "finales de 1850"]) {
    const d = parse(text);
    assert.equal(d.modifier, Modifier.TEXTONLY, text);
    assert.equal(d.text, text);
  }
});
