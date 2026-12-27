import { expect, it } from "vitest";
import { parseAge } from "../ageText";

it("reads ages as people write them", () => {
  expect(parseAge("35")).toEqual({ min: 35, max: 35 });
  expect(parseAge(" 45 – 30 ")).toEqual({ min: 30, max: 45 });
  expect(parseAge("40s")).toEqual({ min: 40, max: 49 });
  expect(parseAge("60+")).toEqual({ min: 60, max: 110 });
  expect(parseAge("Child")).toEqual({ min: 2, max: 12 });
});

it("is null for anything else", () => {
  for (const text of ["", "old man", "3x", "45s"]) expect(parseAge(text), text).toBeNull();
});
