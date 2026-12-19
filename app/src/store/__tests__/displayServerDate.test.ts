import { describe, expect, it, vi } from "vitest";

vi.mock("../registry", () => ({ getViewStore: () => ({}) }));
vi.mock("../placeIndex", async () => {
  const { formatDate, parseDate } = await import("@gramps-connect/gramps-date");
  return {
    // The tree's display format, here Gramps' "Day Mon Year" default.
    formatDisplayDate: (date: any) => (date ? formatDate(date, { locale: "en" }) : ""),
    parseDisplayDate: (text: string) => parseDate(text, { locale: "en" }),
    displayPlaceTitle: () => null,
  };
});

const { displayServerDate } = await import("../lifeEventDates");

describe("displayServerDate", () => {
  it("shows the server's ISO dates in the display format", () => {
    expect(displayServerDate("1855-06-21")).toBe("21 Jun 1855");
    expect(displayServerDate("about 1784-09")).toBe("about Sep 1784");
    expect(displayServerDate("1826/7-04-24 (Julian)")).toBe("24 Apr 1826/7 (Julian)");
  });

  it("keeps text it can't read, and empty stays empty", () => {
    expect(displayServerDate("sometime in spring")).toBe("sometime in spring");
    expect(displayServerDate("")).toBe("");
  });
});
