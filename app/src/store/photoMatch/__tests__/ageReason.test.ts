import { expect, it } from "vitest";
import type { Match, Span } from "../match";
import { ageReason, markedAge } from "../useLikelyPeople";

const reason = (birth: Span | null) => ageReason({ person: { birth } } as Match, { year: 1921, width: 1 });

it("says an age only for a recorded birth, and that an estimate is one", () => {
  expect(reason({ min: 1887, max: 1888 })).toBe("about 34 in 1921");
  expect(reason({ min: 1880.5, max: 1910.2, estimated: true })).toBe("probably born 1880–1910");
  expect(reason({ min: 1860, max: 1900, estimated: true, open: true })).toBe("");
  expect(reason({ min: 1895, max: 1970, estimated: true })).toBe("");
  expect(reason(null)).toBe("");
});

it("says about how old someone marked was, as a range by an estimated birth", () => {
  const in1921 = { year: 1921, width: 1 };
  const est = (min: number, max: number, open = false): Span => ({ min, max, estimated: true, open });
  expect(markedAge({ min: 1887, max: 1888 }, in1921, 110)).toBe("about 34");
  expect(markedAge({ min: 1887, max: 1888 }, { year: 1921, width: 6 }, 110)).toBe("about 34 around 1921");
  expect(markedAge({ min: 1887, max: 1888 }, { year: 1921, width: 30 }, 110)).toBe("");
  expect(markedAge({ min: 1930, max: 1931 }, in1921, 110)).toBe("born 1930");
  expect(markedAge(est(1893.2, 1908.7), in1921, 110)).toBe("probably 13–28");
  // No one is younger than nothing, or older than Preferences allow.
  expect(markedAge(est(1910, 1935), in1921, 110)).toBe("probably 0–11");
  expect(markedAge(est(1800, 1830), in1921, 110)).toBe("probably 91–110");
  // Nothing to say: too wide, open-ended, or all after the image.
  expect(markedAge(est(1840, 1910), in1921, 110)).toBe("");
  expect(markedAge(est(1870, 1910, true), in1921, 110)).toBe("");
  expect(markedAge(est(1925, 1935), in1921, 110)).toBe("");
  expect(markedAge(null, in1921, 110)).toBe("");
});
