import { describe, expect, it } from "vitest";
import { commonFolderPrefix, duplicateGroups, isFullPath, planPathChange, type MediaCheckRow } from "../mediaCheck";

const row = (handle: string, path: string, checksum = ""): MediaCheckRow => ({ handle, grampsId: handle, desc: "", path, checksum });

describe("isFullPath", () => {
  it("spots drives, shares and paths from the root", () => {
    expect(isFullPath("C:\\Users\\M\\a.jpg")).toBe(true);
    expect(isFullPath("d:/scans/a.jpg")).toBe(true);
    expect(isFullPath("\\\\server\\share\\a.jpg")).toBe(true);
    expect(isFullPath("/home/me/a.jpg")).toBe(true);
  });
  it("leaves paths inside the media folder alone", () => {
    expect(isFullPath("photos/a.jpg")).toBe(false);
    expect(isFullPath("a3f9.jpg")).toBe(false);
    expect(isFullPath("")).toBe(false);
  });
});

describe("commonFolderPrefix", () => {
  it("is the folder the paths share, separator included", () => {
    expect(commonFolderPrefix(["C:\\Users\\M\\Gen\\a.pdf", "C:\\Users\\M\\Gen\\b\\c.jpg"])).toBe("C:\\Users\\M\\Gen\\");
    expect(commonFolderPrefix(["/home/me/pics/a.jpg"])).toBe("/home/me/pics/");
    expect(commonFolderPrefix(["C:\\a.jpg", "D:\\b.jpg"])).toBe("");
    expect(commonFolderPrefix([])).toBe("");
  });
  it("doesn't stop part-way through a folder name", () => {
    expect(commonFolderPrefix(["/pics/smith/a.jpg", "/pics/smyth/b.jpg"])).toBe("/pics/");
  });
});

describe("duplicateGroups", () => {
  it("groups records with the same checksum, ignoring empty ones", () => {
    const groups = duplicateGroups([row("a", "1.jpg", "x"), row("b", "2.jpg", "y"), row("c", "3.jpg", "x"), row("d", "4.jpg"), row("e", "5.jpg")]);
    expect(groups.map((g) => g.map((r) => r.handle))).toEqual([["a", "c"]]);
  });
});

describe("planPathChange", () => {
  const rows = [row("a", "C:\\Users\\M\\Gen\\census.pdf"), row("b", "C:/Users/M/Gen/x/y.jpg"), row("c", "photos/z.jpg")];
  it("replaces the start, treating / and \\ alike", () => {
    expect(planPathChange(rows, "C:\\Users\\M\\Gen\\", "documents/")).toEqual([
      { handle: "a", from: "C:\\Users\\M\\Gen\\census.pdf", to: "documents/census.pdf" },
      { handle: "b", from: "C:/Users/M/Gen/x/y.jpg", to: "documents/x/y.jpg" },
    ]);
  });
  it("can move files to the top of the media folder", () => {
    expect(planPathChange(rows, "photos/", "")).toEqual([{ handle: "c", from: "photos/z.jpg", to: "z.jpg" }]);
  });
  it("matches nothing for an empty start or an unchanged path", () => {
    expect(planPathChange(rows, "", "x/")).toEqual([]);
    expect(planPathChange(rows, "photos/", "photos/")).toEqual([]);
  });
});
