// Spanish dates as people write them, which Gramps' own parser leaves as
// text (DateLocale.typedForms).
import { before, test } from "node:test";
import assert from "node:assert/strict";

import { loadLocale } from "../locale.js";
import { parseDate } from "../parse.js";
import { Calendar, Modifier, Quality } from "../types.js";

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

test("other languages are unaffected", () => {
  assert.equal(parseDate("12 de enero de 1850", { locale: "en" }).modifier, Modifier.TEXTONLY);
});
