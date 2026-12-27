import { expect, it } from "vitest";
import type { Match, Span } from "../match";
import { ageReason } from "../useLikelyPeople";

const reason = (birth: Span | null) => ageReason({ person: { birth } } as Match, { year: 1921, width: 1 });

it("says an age only for a recorded birth, and that an estimate is one", () => {
  expect(reason({ min: 1887, max: 1888 })).toBe("about 34 in 1921");
  expect(reason({ min: 1880.5, max: 1910.2, estimated: true })).toBe("probably born 1880–1910");
  expect(reason({ min: 1860, max: 1900, estimated: true, open: true })).toBe("");
  expect(reason({ min: 1895, max: 1970, estimated: true })).toBe("");
  expect(reason(null)).toBe("");
});
