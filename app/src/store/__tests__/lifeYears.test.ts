import { describe, expect, it } from "vitest";
import { lifeYears, shortYear } from "../lifeYears";

const date = (dateval: number[], modifier = 0, quality = 0) => ({ dateval, modifier, quality, calendar: 0, text: "", newyear: 0 });

describe("shortYear", () => {
  it("gives the year, with a sign for about, before and after", () => {
    expect(shortYear(date([3, 11, 1850, false as unknown as number]))).toBe("1850");
    expect(shortYear(date([0, 0, 1850, 0], 3))).toBe("~1850");
    expect(shortYear(date([0, 0, 1850, 0], 0, 1))).toBe("~1850");
    expect(shortYear(date([0, 0, 1850, 0], 1))).toBe("<1850");
    expect(shortYear(date([0, 0, 1850, 0], 2))).toBe(">1850");
  });

  it("shows a range as both years, or one year when they're the same", () => {
    expect(shortYear(date([0, 0, 1870, 0, 0, 0, 1871, 0], 4))).toBe("1870/1871");
    expect(shortYear(date([3, 2, 1870, 0, 5, 4, 1870, 0], 4))).toBe("1870");
  });

  it("is empty for no date, text-only dates, and dates without a year", () => {
    expect(shortYear(null)).toBe("");
    expect(shortYear("")).toBe("");
    expect(shortYear({ ...date([0, 0, 0, 0], 6), text: "spring" })).toBe("");
    expect(shortYear(date([5, 6, 0, 0]))).toBe("");
  });

  it("reads a date given as JSON text", () => {
    expect(shortYear(JSON.stringify(date([0, 0, 1850, 0])))).toBe("1850");
  });
});

describe("lifeYears", () => {
  it("marks the unknown end with ?", () => {
    expect(lifeYears(null, date([0, 0, 1870, 0]))).toBe("(? – 1870)");
    expect(lifeYears(date([0, 0, 1820, 0]), date([0, 0, 1870, 0], 1))).toBe("(1820 – <1870)");
    expect(lifeYears(null, null)).toBe("");
  });
});
