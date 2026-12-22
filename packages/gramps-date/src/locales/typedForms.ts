// How people write dates in each language, where Gramps' parser for it
// doesn't read them: "12 de enero de 1850" (Spanish), "12. januar 1850"
// (Danish), "12 января 1850 г." (Russian), "44 av. J.-C." (French). The
// standard written forms are checked for every language, against the
// platform's own date formatting, by __tests__/typedForms.test.ts.
//
// Only used for text the language's Gramps parser can't read at all
// (parse.ts), so nothing here changes how other dates are read. The common
// shapes (a dot after the day or an abbreviated month, a comma before the
// year, year first) need no entry: they're tried in every language.

import type { TypedForms } from "../locale.js";
import { Modifier } from "../types.js";

const PORTUGUESE: TypedForms = {
  dayLink: String.raw`de\s+`,
  yearLink: String.raw`de\s+`,
  article: String.raw`(?:o|em|a)\s+`,
  modifierWords: { "antes do": Modifier.BEFORE, "depois do": Modifier.AFTER },
  bceWords: ["a. C.", "antes de Cristo", "a. E. C."],
};

const NORWEGIAN: TypedForms = { article: String.raw`den\s+`, bceWords: ["f. Kr.", "før Kristus", "fvt."] };

const CHINESE: TypedForms = { bceWords: ["公元前", "西元前"] };

export const TYPED_FORMS: Readonly<Record<string, TypedForms>> = {
  ar: {
    // The names used in Egypt and the Gulf; Gramps has the Levantine ones.
    months: [
      ["يناير"], ["فبراير"], ["مارس"], ["أبريل", "إبريل"], ["مايو"], ["يونيو", "يونيه"],
      ["يوليو", "يوليه"], ["أغسطس"], ["سبتمبر"], ["أكتوبر"], ["نوفمبر"], ["ديسمبر"],
    ],
    bceWords: ["ق. م.", "قبل الميلاد"],
  },
  ba: { yearSuffix: String.raw`й(?:\.|ыл)?`, bceWords: ["б. э. т.", "беҙҙең эраға тиклем"] },
  bg: { yearSuffix: String.raw`г(?:\.|одина)?`, bceWords: ["пр. Хр.", "преди Христа", "пр. н. е."] },
  ca: {
    dayLink: String.raw`(?:de\s+|d['’]\s*)`,
    yearLink: String.raw`del?\s+`,
    article: String.raw`(?:el\s+|l['’]\s*)`,
    modifierWords: { "abans del": Modifier.BEFORE, "després del": Modifier.AFTER },
    spanTemplates: ["{quality}del {start} al {stop}{calendar}"],
    bceWords: ["a. C.", "abans de Crist"],
  },
  da: { article: String.raw`den\s+`, bceWords: ["f. Kr.", "før Kristus", "f. v. t."] },
  de: { article: String.raw`(?:am|dem|den|zum)\s+` },
  el: {
    // The genitive, always used with a day ("12 Ιανουαρίου").
    months: [
      ["Ιανουαρίου"], ["Φεβρουαρίου"], ["Μαρτίου"], ["Απριλίου"], ["Μαΐου", "Μαΐ"], ["Ιουνίου"],
      ["Ιουλίου"], ["Αυγούστου", "Αυγ"], ["Σεπτεμβρίου"], ["Οκτωβρίου"], ["Νοεμβρίου"], ["Δεκεμβρίου"],
    ],
    article: String.raw`(?:στις|τις|την)\s+`,
    bceWords: ["π. Χ.", "προ Χριστού"],
  },
  en: {
    ordinal: "st|nd|rd|th",
    dayLink: String.raw`of\s+`,
    article: String.raw`(?:on\s+)?(?:the\s+)?`,
    bceWords: ["before Christ"],
  },
  eo: { ordinal: "-a", dayLink: String.raw`de\s+`, article: String.raw`la\s+`, bceWords: ["a. n. e.", "antaŭ nia erao", "a. K."] },
  es: {
    dayLink: String.raw`de\s+`,
    yearLink: String.raw`del?\s+`,
    article: String.raw`el\s+`,
    modifierWords: { "antes del": Modifier.BEFORE, "después del": Modifier.AFTER },
    spanTemplates: ["{quality}del {start} al {stop}{calendar}"],
    bceWords: ["a. C.", "a. de C.", "antes de Cristo"],
  },
  fi: { bceWords: ["eKr.", "eaa.", "ennen Kristuksen syntymää"] },
  fr: {
    ordinal: "er",
    article: String.raw`le\s+`,
    spanTemplates: ["{quality}du {start} au {stop}{calendar}"],
    bceWords: ["av. J.-C.", "avant J.-C.", "avant Jésus-Christ"],
  },
  ga: {
    months: [[], [], [], [], [], [], [], [], ["MFómh"], ["DFómh"], [], []],
    bceWords: ["RC", "Roimh Chríost"],
  },
  he: { dayLink: "ב", bceWords: ["לפנה״ס", "לפנה\"ס", "לפני הספירה"] },
  hr: { months: [[], [], [], [], [], [], [], [], [], [], ["studenoga"], []], yearSuffix: String.raw`\.`, bceWords: ["pr. Kr.", "p. n. e."] },
  is: { bceWords: ["f. Kr.", "fyrir Krist"] },
  it: { article: String.raw`(?:il\s+|l['’]\s*)`, bceWords: ["a. C.", "avanti Cristo"] },
  ja: { bceWords: ["紀元前"] },
  ko: { bceWords: ["기원전"] },
  lt: { yearSuffix: String.raw`m\.`, bceWords: ["pr. Kr.", "prieš Kristų", "pr. m. e."] },
  nb: NORWEGIAN,
  nl: { article: String.raw`op\s+`, bceWords: ["v. Chr.", "voor Christus"] },
  nn: NORWEGIAN,
  pt: PORTUGUESE,
  ru: { yearSuffix: String.raw`г(?:\.|ода?)?`, bceWords: ["до н. э.", "до Рождества Христова", "до Р. Х."] },
  sk: {
    // The genitive, always used with a day ("12. januára").
    months: [
      ["januára"], ["februára"], ["marca"], ["apríla"], ["mája"], ["júna"],
      ["júla"], ["augusta"], ["septembra"], ["októbra"], ["novembra"], ["decembra"],
    ],
    bceWords: ["pred Kr.", "pred Kristom", "pred n. l."],
  },
  sq: { bceWords: ["p. K.", "p. e. s.", "para Krishtit"] },
  sr: { yearSuffix: String.raw`\.`, bceWords: ["п. н. е.", "пре нове ере", "p. n. e.", "pre nove ere"] },
  sv: { article: String.raw`den\s+`, bceWords: ["f. Kr.", "före Kristus", "f. v. t."] },
  ta: { bceWords: ["கி. மு.", "கிறிஸ்துவுக்கு முன்"] },
  tr: { bceWords: ["MÖ", "M. Ö.", "Milattan Önce"] },
  uk: { yearSuffix: String.raw`р(?:\.|оку|ік)?`, bceWords: ["до н. е.", "до Р. Х."] },
  vi: {
    // Months are numbered: "ngày 12 tháng 1 năm 1850".
    datePatterns: [String.raw`(?:ngày\s+)?(?:(?<day>\d{1,2})\s+)?(?:tháng|thg)\s+(?<month>\d{1,2})(?:\s*,|\s+năm)?\s+(?<year>\d+)`],
    bceWords: ["TCN", "Trước Công nguyên", "Trước Chúa Giáng Sinh"],
  },
  zh: CHINESE,
};
