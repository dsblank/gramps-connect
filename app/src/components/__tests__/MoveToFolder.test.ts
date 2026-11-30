import { describe, expect, it } from "vitest";
import { folderLabel, folderTitle, isSystemFolder, systemPlace } from "../MoveToFolder";

describe("System folders", () => {
  it("places app records by their type", () => {
    expect(systemPlace("Gramplet", 0)).toEqual({ folder: "System/Gramplets", kind: "gramplet" });
    expect(systemPlace("Saved Filter", 0)).toEqual({ folder: "System/Saved filters", kind: "filter" });
    expect(systemPlace("Map overlay", 0)).toEqual({ folder: "System/Map overlays", kind: "overlay" });
  });
  it("puts reports and exports together, whatever their type", () => {
    expect(systemPlace("Document", 1)).toEqual({ folder: "System/Reports and exports", kind: "output" });
  });
  it("leaves ordinary media alone, map files included", () => {
    expect(systemPlace("Image", 0)).toBeNull();
    expect(systemPlace("Map file", 0)).toBeNull();
    expect(systemPlace(null, null)).toBeNull();
  });
  it("knows what's inside System", () => {
    expect(isSystemFolder("System")).toBe(true);
    expect(isSystemFolder("System/Gramplets")).toBe(true);
    expect(isSystemFolder("Systems")).toBe(false);
    expect(isSystemFolder("")).toBe(false);
  });
  it("labels folders for people", () => {
    expect(folderTitle("")).toBe("Media");
    expect(folderTitle("System")).toBe("System");
    expect(folderLabel("Photos/Smith family")).toBe("Photos / Smith family");
    expect(folderLabel("")).toBe("Media");
  });
});
