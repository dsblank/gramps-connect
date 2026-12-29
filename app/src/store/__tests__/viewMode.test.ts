// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { getViewMode, inViewMode, setStartingViewMode, setViewMode, simpleSections, viewLabel } from "../viewMode";
import { RELATED_CONFIG } from "../../components/related/config";
import { summaryLine } from "../../components/related/summary";
import { formatDisplayName } from "../nameDisplay";
import { loadSidebarLayout, saveSidebarLayout } from "../sidebarLayout";
import { VIEWS } from "../views";

describe("Viewer and Researcher mode", () => {
  beforeEach(() => {
    localStorage.clear();
    setStartingViewMode(true);
  });

  it("starts by what the role allows, until someone chooses", () => {
    expect(getViewMode()).toBe("full");
    setStartingViewMode(false);
    expect(getViewMode()).toBe("simple");
    setViewMode("full");
    setStartingViewMode(false);
    expect(getViewMode()).toBe("full");
  });

  it("offers fewer lists in Viewer mode, and calls Media Photos", () => {
    const media = VIEWS.find((v) => v.key === "media")!;
    expect(inViewMode(VIEWS)).toEqual(VIEWS);
    expect(viewLabel(media)).toBe(media.label);
    setViewMode("simple");
    expect(inViewMode(VIEWS).map((v) => v.key)).toEqual(["person", "family", "media", "topics", "story", "blog"]);
    expect(viewLabel(media)).toBe("Photos");
  });

  it("keeps a sidebar arrangement for each mode", () => {
    saveSidebarLayout({ order: [], hidden: ["event"] });
    setViewMode("simple");
    expect(loadSidebarLayout().hidden).toEqual([]);
    saveSidebarLayout({ order: [], hidden: ["story"] });
    setViewMode("full");
    expect(loadSidebarLayout().hidden).toEqual(["event"]);
  });

  it("shows only parts a record's page has", () => {
    for (const view of VIEWS) {
      const some = simpleSections(view.key);
      if (some) expect(RELATED_CONFIG[view.key], view.key).toEqual(expect.arrayContaining(some));
    }
  });

  it("leaves out Gramps IDs and the comma of a missing surname in Viewer mode", () => {
    const mary = { gramps_id: "I0001", primary_name: { first_name: "Mary", surname_list: [] } };
    expect(summaryLine("person", mary)).toBe("[I0001] , Mary");
    expect(formatDisplayName(mary.primary_name)).toBe(", Mary");
    setViewMode("simple");
    expect(summaryLine("person", mary)).toBe("Mary");
    expect(formatDisplayName(mary.primary_name)).toBe("Mary");
  });
});
