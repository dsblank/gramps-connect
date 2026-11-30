import { describe, expect, it } from "vitest";
import {
  compareFolders,
  effectiveFolder,
  folderAncestors,
  folderAttribute,
  folderFromPath,
  folderName,
  folderParent,
  isInFolder,
  normalizeFolder,
  withAncestorFolders,
} from "../mediaFolderPath";

describe("normalizeFolder", () => {
  it("uses / separators and trims segments", () => {
    expect(normalizeFolder(" Photos\\ Smith family /")).toBe("Photos/Smith family");
    expect(normalizeFolder("/a//b/")).toBe("a/b");
    expect(normalizeFolder("")).toBe("");
  });
  it("drops . and .. segments", () => {
    expect(normalizeFolder("a/../b/./c")).toBe("a/b/c");
  });
});

describe("folderFromPath", () => {
  it("is the folder part of a path", () => {
    expect(folderFromPath("photos/smith/a.jpg")).toBe("photos/smith");
    expect(folderFromPath("a3f9.jpg")).toBe("");
    expect(folderFromPath("")).toBe("");
  });
  it("reads backslash and absolute paths", () => {
    expect(folderFromPath("photos\\smith\\a.jpg")).toBe("photos/smith");
    expect(folderFromPath("C:\\Scans\\a.jpg")).toBe("C:/Scans");
    expect(folderFromPath("/home/me/pics/a.jpg")).toBe("home/me/pics");
  });
});

describe("folderAttribute / effectiveFolder", () => {
  const folderAttr = (value: string) => ({ type: "Folder", value });
  it("finds the Folder attribute in either type form", () => {
    expect(folderAttribute([{ type: "Other", value: "x" }, folderAttr("Photos/ Weddings")])).toBe("Photos/Weddings");
    expect(folderAttribute([{ type: { _class: "AttributeType", value: 0, string: "Folder" }, value: "Maps" }])).toBe("Maps");
    expect(folderAttribute([])).toBeNull();
    expect(folderAttribute(null)).toBeNull();
  });
  it("prefers the attribute, then the path's folder", () => {
    expect(effectiveFolder([folderAttr("Maps")], "photos/a.jpg")).toBe("Maps");
    expect(effectiveFolder([], "photos/a.jpg")).toBe("photos");
    expect(effectiveFolder(undefined, undefined)).toBe("");
  });
  it("lets an empty attribute put a file at the top", () => {
    expect(effectiveFolder([folderAttr("")], "photos/a.jpg")).toBe("");
  });
});

describe("folder navigation helpers", () => {
  it("splits parents, names and ancestors", () => {
    expect(folderParent("a/b/c")).toBe("a/b");
    expect(folderParent("a")).toBe("");
    expect(folderName("a/b/c")).toBe("c");
    expect(folderAncestors("a/b/c")).toEqual(["", "a", "a/b"]);
    expect(folderAncestors("")).toEqual([]);
  });
  it("tells whether a folder is inside another", () => {
    expect(isInFolder("a/b", "a")).toBe(true);
    expect(isInFolder("ab", "a")).toBe(false);
    expect(isInFolder("anything", "")).toBe(true);
  });
  it("adds missing ancestors and sorts parents before children", () => {
    expect(withAncestorFolders(["b/x", "a", "C"])).toEqual(["", "a", "b", "b/x", "C"]);
  });
  it("compares segment by segment, numbers in order", () => {
    expect(["Photos/Z", "Photos", "Maps"].sort(compareFolders)).toEqual(["Maps", "Photos", "Photos/Z"]);
    expect(["Box 10", "Box 2"].sort(compareFolders)).toEqual(["Box 2", "Box 10"]);
  });
  it("keeps folders that differ only in case apart", () => {
    expect(compareFolders("b", "B")).not.toBe(0);
  });
});
