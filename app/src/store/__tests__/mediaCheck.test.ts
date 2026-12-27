import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../apiFetch", () => ({ apiFetch: vi.fn(), setTokenRenewer: vi.fn() }));
vi.mock("../board/records", () => ({ loadRecords: vi.fn() }));
vi.mock("../transactionsApi", () => ({ postTransaction: vi.fn() }));
vi.mock("../../pyodidePoc/grampletCommit", () => ({ canChangeData: vi.fn() }));
vi.mock("../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: vi.fn(async () => "token") }));

import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { apiFetch } from "../apiFetch";
import { loadRecords, type GrampsRecord } from "../board/records";
import { commonFolderPrefix, duplicateGroups, isFullPath, planPathChange, uploadMissingFile, WrongFileError, type MediaCheckRow } from "../mediaCheck";
import { postTransaction } from "../transactionsApi";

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

describe("uploadMissingFile", () => {
  const file = new File(["x"], "dinner.jpg", { type: "image/jpeg" });
  const record: GrampsRecord = { _class: "Media", handle: "m1", gramps_id: "O0176", desc: "Family dinner" };
  const reply = (status: number, message = "") =>
    vi.mocked(apiFetch).mockResolvedValue(new Response(status === 200 ? null : JSON.stringify({ error: { message } }), { status }));

  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    vi.mocked(canChangeData).mockReturnValue(true);
    vi.mocked(loadRecords).mockReset().mockResolvedValue({ m1: record });
    vi.mocked(postTransaction).mockReset().mockResolvedValue([]);
  });

  const savedAgain = [
    [{ type: "update", _class: "Media", handle: "m1", old: record, new: record }],
    { message: "Put back the missing file of Family dinner" },
  ];

  it("saves the record again, so the server stops listing the file as missing", async () => {
    reply(200);
    await uploadMissingFile("m1", file);
    expect(vi.mocked(postTransaction).mock.calls).toEqual([savedAgain]);
  });
  it("does so too when the file was already back", async () => {
    reply(409, "Uploaded file has the same checksum as the existing media object");
    await uploadMissingFile("m1", file);
    expect(vi.mocked(postTransaction).mock.calls).toEqual([savedAgain]);
  });
  it("leaves the record alone when the file wasn't stored", async () => {
    reply(409, "Uploaded file has the wrong checksum");
    await expect(uploadMissingFile("m1", file)).rejects.toThrow(WrongFileError);
    reply(403, "File access not allowed");
    await expect(uploadMissingFile("m1", file)).rejects.toThrow("File access not allowed");
    expect(postTransaction).not.toHaveBeenCalled();
  });
  it("still succeeds when saving the record again fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    reply(200);
    vi.mocked(postTransaction).mockRejectedValue(new Error("offline"));
    await expect(uploadMissingFile("m1", file)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
