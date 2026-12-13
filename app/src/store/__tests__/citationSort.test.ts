import { describe, expect, it } from "vitest";
import { compareCitationKeys, type CitationSortKey } from "../citationSort";

const key = (id: string, k: Partial<CitationSortKey>): CitationSortKey & { id: string } => ({
  id,
  repository: null,
  sourceHandle: "S",
  sourceTitle: "",
  ...k,
});

describe("compareCitationKeys", () => {
  it("orders by repository, source, date, then page", () => {
    const keys = [
      key("no-source", { sourceHandle: null, sourceTitle: "(no source)" }),
      key("no-repo", { sourceHandle: "S9", sourceTitle: "Aardvark" }),
      key("b-undated", { repository: "Archive", sourceHandle: "S2", sourceTitle: "Beta", page: "p. 1" }),
      key("b-late", { repository: "Archive", sourceHandle: "S2", sourceTitle: "Beta", sortval: 2400000, page: "p. 1" }),
      key("b-early-p10", { repository: "Archive", sourceHandle: "S2", sourceTitle: "Beta", sortval: 2300000, page: "p. 10" }),
      key("b-early-p2", { repository: "Archive", sourceHandle: "S2", sourceTitle: "Beta", sortval: 2300000, page: "p. 2" }),
      key("a", { repository: "archive", sourceHandle: "S1", sourceTitle: "alpha" }),
      key("first-repo", { repository: "Abbey", sourceHandle: "S3", sourceTitle: "Zeta" }),
    ];
    expect(keys.sort(compareCitationKeys).map((k) => k.id)).toEqual([
      "first-repo",
      "a",
      "b-early-p2",
      "b-early-p10",
      "b-late",
      "b-undated",
      "no-repo",
      "no-source",
    ]);
  });

  it("keeps two same-named sources apart", () => {
    const keys = [
      key("x1", { sourceHandle: "X", sourceTitle: "Census", page: "1" }),
      key("y1", { sourceHandle: "Y", sourceTitle: "Census", page: "1" }),
      key("x2", { sourceHandle: "X", sourceTitle: "Census", page: "2" }),
    ];
    expect(keys.sort(compareCitationKeys).map((k) => k.id)).toEqual(["x1", "x2", "y1"]);
  });
});
