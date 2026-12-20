// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("../jobsApi", () => ({ uploadMediaFile: vi.fn() }));
const requeryDebounced = vi.fn();
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced }) }));
vi.mock("@mantine/notifications", () => ({ notifications: { show: vi.fn() } }));
vi.mock("../recentPicks", () => ({ recordPick: vi.fn() }));

import { notifications } from "@mantine/notifications";
import { uploadMediaFile } from "../jobsApi";
import { addMediaFiles, openFilePicker, pickAndAddMedia, uploadMediaFiles } from "../addMedia";
import { setMediaUploadFolder } from "../mediaListMode";
import { recordPick } from "../recentPicks";

function pickerInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input in the document");
  return input;
}

function choose(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, "files", { value: files });
  input.dispatchEvent(new Event("change"));
}

describe("pickAndAddMedia", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.mocked(uploadMediaFile).mockReset();
    vi.mocked(notifications.show).mockReset();
    requeryDebounced.mockReset();
  });

  it("opens a multi-file picker and uploads what's chosen as new Media", async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    vi.mocked(uploadMediaFile).mockResolvedValueOnce("m1").mockResolvedValueOnce("m2");
    pickAndAddMedia();
    const input = pickerInput();
    expect(input.multiple).toBe(true);
    expect(click).toHaveBeenCalled();

    const files = [new File(["a"], "a.gpx"), new File(["b"], "b.jpg")];
    choose(input, files);
    await vi.waitFor(() => expect(requeryDebounced).toHaveBeenCalled());
    expect(vi.mocked(uploadMediaFile).mock.calls.map(([, f]) => f)).toEqual(files);
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: "green", title: "2 files added" }));
    // The input is gone once the picker has been answered.
    expect(document.querySelector('input[type="file"]')).toBeNull();
    click.mockRestore();
  });

  it("removes the input when the picker is cancelled, uploading nothing", () => {
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    pickAndAddMedia();
    pickerInput().dispatchEvent(new Event("cancel"));
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(uploadMediaFile).not.toHaveBeenCalled();
    click.mockRestore();
  });
});

describe("uploadMediaFiles", () => {
  it("keeps going past a failed file, toasting it", async () => {
    vi.mocked(uploadMediaFile).mockReset()
      .mockRejectedValueOnce(new Error("quota exceeded"))
      .mockResolvedValueOnce("m2");
    vi.mocked(notifications.show).mockReset();
    vi.mocked(recordPick).mockClear();
    expect(await uploadMediaFiles([new File(["a"], "a.jpg"), new File(["b"], "b.jpg")])).toEqual(["m2"]);
    // Each new Media is offered under a Media picker's "Recent".
    expect(vi.mocked(recordPick).mock.calls).toEqual([["media", "m2"]]);
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: "red", message: "quota exceeded" }));
  });
});

describe("openFilePicker", () => {
  it("sets accept on the input", () => {
    document.body.innerHTML = "";
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    openFilePicker(() => {}, ".kml,.geojson,.gpx");
    expect(pickerInput().accept).toBe(".kml,.geojson,.gpx");
    click.mockRestore();
  });
});

describe("uploads into the open folder", () => {
  beforeEach(() => {
    vi.mocked(uploadMediaFile).mockReset().mockResolvedValue("m1");
    vi.mocked(notifications.show).mockReset();
    setMediaUploadFolder(null);
  });

  it("files new media in the folders view's open folder", async () => {
    setMediaUploadFolder("Photos/Smith family");
    await addMediaFiles([new File(["a"], "a.jpg")]);
    expect(vi.mocked(uploadMediaFile).mock.calls[0][2]).toEqual({ folder: "Photos/Smith family" });
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: "Added to the folder Photos / Smith family" }));
  });

  it("uses the top when the folders view isn't showing", async () => {
    await addMediaFiles([new File(["a"], "a.jpg")]);
    expect(vi.mocked(uploadMediaFile).mock.calls[0][2]).toEqual({ folder: "" });
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: "Added to the Media list" }));
  });
});
