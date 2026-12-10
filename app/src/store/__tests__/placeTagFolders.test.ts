import { describe, expect, it } from "vitest";
import { parseDate } from "@gramps-connect/gramps-date";
import { folderTagName, tagFolderHandle, tagOfFolder, withTagFolders } from "../placeTagFolders";
import { movedRefsAndTags } from "../placeMoves";
import { nodesAsOf, prepareAsOf, yearsSpan } from "../placeAsOf";
import { buildPlaceTree, type PlaceNode } from "../placeTree";
import type { PlaceRecord } from "../placeDisplay";

const node = (handle: string, parents: { ref: string; date?: string }[] = [], tags?: string[]): PlaceNode => ({
  index: 0, handle, label: handle, type: null, coords: null,
  parents: parents.map((p) => ({ ref: p.ref, ...(p.date ? { date: parseDate(p.date) } : {}) })),
  ...(tags ? { tags } : {}),
});

const TAGS = [
  { handle: "T_OCEANS", name: "Places: Oceans" },
  { handle: "T_GONE", name: "Places: No longer exist" },
  { handle: "T_TODO", name: "To do" },
  { handle: "T_EMPTY", name: "Places:   " },
];

describe("tag folders", () => {
  it("makes a folder of each tag named \"Places: …\"", () => {
    expect(folderTagName("Places: Oceans")).toBe("Oceans");
    expect(folderTagName("To do")).toBeNull();
    expect(folderTagName("Places:   ")).toBeNull();
    expect(tagOfFolder(tagFolderHandle("T1"))).toBe("T1");
    expect(tagOfFolder("abc123")).toBeNull();
    expect(tagOfFolder(null)).toBeNull();
  });

  it("puts tagged places in their folders, as well as where they are", () => {
    const nodes = withTagFolders([
      node("atlantic", [], ["T_OCEANS", "T_TODO"]),
      node("pacific", [], ["T_OCEANS"]),
      node("germany"),
      node("prussia", [{ ref: "germany", date: "before 1945" }], ["T_GONE"]),
    ], TAGS);
    const tree = buildPlaceTree(nodes, true);
    const oceans = tagFolderHandle("T_OCEANS");
    const gone = tagFolderHandle("T_GONE");
    expect(tree.byHandle.get(oceans)!.label).toBe("Oceans");
    expect(tree.children.get(oceans)).toEqual(["atlantic", "pacific"]);
    expect(tree.children.get(gone)).toEqual(["prussia"]);
    expect(tree.children.get("germany")).toEqual(["prussia"]);
    expect(tree.top).toContain(oceans);
    expect(tree.top).not.toContain("atlantic");
    expect(tree.byHandle.has(tagFolderHandle("T_TODO"))).toBe(false);
  });

  it("leaves the places alone when no tag is a folder tag", () => {
    const nodes = [node("a", [], ["T_TODO"])];
    expect(withTagFolders(nodes, TAGS.slice(2))).toBe(nodes);
  });

  it("holds at every date, without hiding a hole", () => {
    const nodes = withTagFolders([
      node("germany"),
      node("prussia", [{ ref: "germany", date: "before 1871" }], ["T_GONE"]),
      node("atlantic", [], ["T_OCEANS"]),
    ], TAGS);
    const record = (name: string): PlaceRecord => ({ name: { value: name, lang: "", date: null }, altNames: [], type: -1, parents: [] });
    const records = new Map(["germany", "prussia", "atlantic"].map((h) => [h, record(h)]));
    const { nodes: out, gaps } = nodesAsOf(prepareAsOf(nodes, records, 50), yearsSpan(1900, 1900), "", "Gaps");
    const tree = buildPlaceTree(out, true);
    expect(tree.children.get(tagFolderHandle("T_GONE"))).toEqual(["prussia"]);
    expect(tree.children.get(tagFolderHandle("T_OCEANS"))).toEqual(["atlantic"]);
    // Prussia isn't inside Germany in 1900: still a hole, folder or not.
    expect(gaps.get("prussia")).toEqual({ noName: false, noEnclosing: true });
    expect(gaps.has("atlantic")).toBe(false);
  });
});

describe("moving into and out of tag folders", () => {
  const refs = [{ _class: "PlaceRef", ref: "germany" }];
  const oceans = tagFolderHandle("T_OCEANS");
  const gone = tagFolderHandle("T_GONE");

  it("into a folder adds the tag and keeps the place where it is", () => {
    expect(movedRefsAndTags(refs, [], "germany", oceans, "move")).toEqual({ refs: null, tags: ["T_OCEANS"] });
    expect(movedRefsAndTags(refs, ["T_OCEANS"], null, oceans, "move")).toBeNull();
  });

  it("from one folder to another swaps the tags; Ctrl-drag keeps both", () => {
    expect(movedRefsAndTags([], ["T_GONE"], gone, oceans, "move")).toEqual({ refs: null, tags: ["T_OCEANS"] });
    expect(movedRefsAndTags([], ["T_GONE"], gone, oceans, "also")).toEqual({ refs: null, tags: ["T_GONE", "T_OCEANS"] });
  });

  it("out of a folder takes the tag off and puts the place where it's dropped", () => {
    expect(movedRefsAndTags([], ["T_OCEANS", "T_TODO"], oceans, "world", "move")).toEqual({
      refs: [{ _class: "PlaceRef", ref: "world" }], tags: ["T_TODO"],
    });
    expect(movedRefsAndTags([], ["T_OCEANS"], oceans, null, "move")).toEqual({ refs: null, tags: [] });
  });
});
