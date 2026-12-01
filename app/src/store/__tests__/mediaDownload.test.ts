import { describe, expect, it } from "vitest";
import { mediaDownloadName } from "../mediaDownload";
import { FILE_NAME_ATTRIBUTE } from "../jobsApi";

describe("mediaDownloadName", () => {
  it("prefers a generated item's recorded file name", () => {
    expect(
      mediaDownloadName({
        handle: "H1",
        path: "abc123.ged",
        attribute_list: [{ type: "Other" , value: "x" }, { type: FILE_NAME_ATTRIBUTE, value: "Smith family.ged" }],
      })
    ).toBe("Smith family.ged");
  });

  it("falls back to the last segment of the stored path", () => {
    expect(mediaDownloadName({ handle: "H1", path: "photos/1890/wedding.jpg" })).toBe("wedding.jpg");
    expect(mediaDownloadName({ handle: "H1", path: "C:\\scans\\deed.pdf" })).toBe("deed.pdf");
    expect(mediaDownloadName({ handle: "H1", path: "letter.txt", attribute_list: [] })).toBe("letter.txt");
  });

  it("falls back to the handle when there's no usable name", () => {
    expect(mediaDownloadName({ handle: "H1" })).toBe("H1");
    expect(mediaDownloadName({ handle: "H1", path: "dir/" , attribute_list: [{ type: FILE_NAME_ATTRIBUTE, value: "  " }] })).toBe("dir");
    expect(mediaDownloadName({ handle: "H1", path: "" })).toBe("H1");
  });

  it("uses the title for a file the server named by its checksum", () => {
    const path = "3f2a9c0b1d4e5f60718293a4b5c6d7e8.jpg";
    expect(mediaDownloadName({ handle: "H1", path, desc: "Grandma 1923" })).toBe("Grandma 1923.jpg");
    expect(mediaDownloadName({ handle: "H1", path, desc: "grandma.JPG" })).toBe("grandma.JPG");
    expect(mediaDownloadName({ handle: "H1", path, desc: "Census: 1900/sheet 4?" })).toBe("Census- 1900-sheet 4-.jpg");
    // No title: the stored name is all there is.
    expect(mediaDownloadName({ handle: "H1", path, desc: "  " })).toBe(path);
    // A recorded file name still comes first; a desktop file keeps its own name.
    expect(mediaDownloadName({ handle: "H1", path, desc: "Grandma", attribute_list: [{ type: FILE_NAME_ATTRIBUTE, value: "scan01.jpg" }] })).toBe("scan01.jpg");
    expect(mediaDownloadName({ handle: "H1", path: "photos/wedding.jpg", desc: "The wedding" })).toBe("wedding.jpg");
  });
});
