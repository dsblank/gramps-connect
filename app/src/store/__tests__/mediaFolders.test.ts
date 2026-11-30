import { describe, expect, it } from "vitest";
import { folderChangeTargets, withFolder } from "../mediaFolders";
import { effectiveFolder } from "../mediaFolderPath";
import type { GrampsRecord } from "../board/records";

const media = (path: string, attribute_list: unknown[] = []): GrampsRecord => ({
  _class: "Media", handle: "h1", gramps_id: "O0001", path, attribute_list,
});
const folderAttr = (value: string) => ({
  _class: "Attribute", citation_list: [], note_list: [], private: false,
  type: { _class: "AttributeType", value: 0, string: "Folder" }, value,
});
const other = { _class: "Attribute", citation_list: [], note_list: [], private: false, type: { _class: "AttributeType", value: 0, string: "Source" }, value: "x" };

describe("withFolder", () => {
  it("adds a Folder attribute, keeping other attributes", () => {
    const next = withFolder(media("abc.jpg", [other]), "Photos / Weddings")!;
    expect(next.attribute_list).toEqual([other, folderAttr("Photos/Weddings")]);
    expect(effectiveFolder(next.attribute_list, next.path)).toBe("Photos/Weddings");
    expect(next.path).toBe("abc.jpg");
  });
  it("replaces an existing Folder attribute", () => {
    const next = withFolder(media("abc.jpg", [folderAttr("Maps"), other]), "Photos")!;
    expect(next.attribute_list).toEqual([other, folderAttr("Photos")]);
  });
  it("drops the attribute when moving back to the path's own folder", () => {
    const next = withFolder(media("photos/smith/a.jpg", [folderAttr("Maps")]), "photos/smith")!;
    expect(next.attribute_list).toEqual([]);
  });
  it("can move a file from a path folder to the top folder", () => {
    const next = withFolder(media("photos/a.jpg"), "")!;
    expect(next.attribute_list).toEqual([folderAttr("")]);
    expect(effectiveFolder(next.attribute_list, next.path)).toBe("");
  });
  it("returns null when the file is already there", () => {
    expect(withFolder(media("abc.jpg", [folderAttr("Maps")]), "Maps")).toBeNull();
    expect(withFolder(media("photos/a.jpg"), "photos")).toBeNull();
  });
  it("cleans up duplicate Folder attributes even when the folder stays", () => {
    const next = withFolder(media("abc.jpg", [folderAttr("Maps"), folderAttr("Old")]), "Maps")!;
    expect(next.attribute_list).toEqual([folderAttr("Maps")]);
  });
});

describe("folderChangeTargets", () => {
  const files = [
    { handle: "a", folder: "Photos/Old" },
    { handle: "b", folder: "Photos/Old/1950" },
    { handle: "c", folder: "Photos/Older" },
    { handle: "d", folder: "Photos" },
  ];
  it("renames a folder, keeping what's inside it in place", () => {
    expect(folderChangeTargets(files, "Photos/Old", "Photos/New")).toEqual(new Map([["a", "Photos/New"], ["b", "Photos/New/1950"]]));
  });
  it("removes a folder by moving what's inside up a level", () => {
    expect(folderChangeTargets(files, "Photos/Old", "Photos")).toEqual(new Map([["a", "Photos"], ["b", "Photos/1950"]]));
    expect(folderChangeTargets(files, "Photos", "")).toEqual(new Map([["a", "Old"], ["b", "Old/1950"], ["c", "Older"], ["d", ""]]));
  });
  it("never changes the top folder", () => {
    expect(folderChangeTargets(files, "", "x").size).toBe(0);
  });
});
