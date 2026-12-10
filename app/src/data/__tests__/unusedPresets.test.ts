import { describe, expect, it } from "vitest";
import { APP_MEDIA_TAGS, APP_SOURCE_TAGS, STANDALONE_NOTE_TYPES, gqlFilterPresets } from "../gqlFilterPresets";
import { GRAMPLET_TAG_NAME } from "../../pyodidePoc/grampletMedia";
import { SAVED_FILTER_TAG_NAME } from "../../store/savedFilterMedia";
import { CUSTOM_RULE_TAG_NAME } from "../../store/customRuleMedia";
import { TREE_COLUMN_TAG_NAME } from "../../store/treeColumnMedia";
import { OVERLAY_TAG_NAME } from "../../store/mapOverlays";
import { TOPIC_MESSAGE_TYPE, TOPIC_TYPE } from "../../store/topicsApi";
import { STORY_TYPE } from "../../store/storyApi";
import { CASE_FILE_NOTE_TYPE } from "../../store/board/caseFile";
import { WRITE_UP_NOTE_TYPE } from "../../store/board/writeUp";
import { BLOG_VIEW, GENERATED_VIEW, NOTE_VIEW } from "../../store/views";

// gqlFilterPresets.ts can't import these (it must stay import-free for
// export-gql-presets.mjs), so it copies them: this keeps the copies honest.
describe("Unused filters leave out the app's own records", () => {
  it("skips every tag the app puts on its own Media", () => {
    for (const tag of [GRAMPLET_TAG_NAME, SAVED_FILTER_TAG_NAME, CUSTOM_RULE_TAG_NAME, TREE_COLUMN_TAG_NAME, OVERLAY_TAG_NAME]) {
      expect(APP_MEDIA_TAGS).toContain(tag);
    }
    // Generated reports and exports: the tags the Generated list shows.
    for (const tag of APP_MEDIA_TAGS.filter((t) => t === "report" || t === "export")) {
      expect(GENERATED_VIEW.baseFilter).toContain(`'${tag}'`);
    }
    expect(APP_MEDIA_TAGS).toEqual(expect.arrayContaining(["report", "export"]));
  });

  it("skips blog posts among Sources", () => {
    for (const tag of APP_SOURCE_TAGS) expect(BLOG_VIEW.baseFilter).toContain(`'${tag}'`);
  });

  it("skips every note type the app keeps for itself, including those the Notes list hides", () => {
    for (const type of [TOPIC_TYPE, TOPIC_MESSAGE_TYPE, STORY_TYPE, CASE_FILE_NOTE_TYPE, WRITE_UP_NOTE_TYPE]) {
      expect(STANDALONE_NOTE_TYPES).toContain(type);
    }
    for (const type of NOTE_VIEW.baseFilter!.match(/'([^']+)'/g)!.map((q) => q.slice(1, -1))) {
      expect(STANDALONE_NOTE_TYPES).toContain(type);
    }
  });

  it("offers one similarly named filter on every list", () => {
    const unused = gqlFilterPresets.filter((p) => p.id.endsWith("-unused"));
    expect(unused.map((p) => p.label)).toEqual([
      "Unused people", "Unused families", "Unused events", "Unused places", "Unused repositories",
      "Unused sources", "Unused citations", "Unused media", "Unused notes",
    ]);
    expect(new Set(unused.map((p) => p.namespace)).size).toBe(9);
  });
});
