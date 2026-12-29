// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({ getToken: async () => "tok" }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../apiFetch", () => ({ apiFetch }));

import { fetchImageDetails, readImageDetails, readMoment, summarizeTags } from "../imageDetails";

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;

/** 40 x 30, turned on its side, with EXIF, a position, keywords and two named faces. */
const PHOTO = bytes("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");
/** The same size with nothing saved in it. */
const PLAIN = bytes("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDACgcHiMeGSgjISMtKygwPGRBPDc3PHtYXUlkkYCZlo+AjIqgtObDoKrarYqMyP/L2u71////m8H////6/+b9//j/2wBDASstLTw1PHZBQXb4pYyl+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj4+Pj/wAARCAAeACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDZooooAKKKKACiiigAooooAKKKKACiiigD/9k=");
const PNG = bytes("iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAAGklEQVR4nO3BMQEAAADCoPVP7W8GoAAAAOANDi4AAWSBPj4AAAAASUVORK5CYII=");

beforeEach(() => apiFetch.mockReset());

describe("readImageDetails", () => {
  it("reads what a camera and a photo program saved", async () => {
    const d = await readImageDetails(PHOTO, 1234);
    expect(d).toMatchObject({
      width: 30,
      height: 40,
      fileSize: 1234,
      format: "JPEG",
      descriptions: ["Picnic at the lake"],
      people: ["Zoë Müller", "Karl Müller"],
      keywords: ["lake", "summer"],
      camera: "NIKON D90",
      exposure: ["1/125 s", "f/4.0", "ISO 400", "28 mm"],
      software: "Ver.1.00",
    });
    expect(d.taken?.date.dateval).toEqual([13, 11, 2010, false]);
    expect(d.taken?.time).toBe("16:49");
    expect(d.position?.lat).toBeCloseTo(39.81783, 4);
    expect(d.position?.long).toBeCloseTo(-86.17, 4);
    expect(d.all).toContainEqual({ name: "EXIF Model", value: "NIKON D90" });
    expect(d.all.some(({ name }) => /Pointer|_raw/.test(name))).toBe(false);
  });

  it("gives the size of images with nothing saved in them", async () => {
    for (const [file, format] of [[PLAIN, "JPEG"], [PNG, "PNG"]] as const) {
      expect(await readImageDetails(file, 10)).toMatchObject({ width: 40, height: 30, format, taken: null, position: null, camera: null, all: [] });
    }
  });

  it("still answers for a file it can't read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await readImageDetails(new TextEncoder().encode("not an image at all").buffer as ArrayBuffer, 19)).toMatchObject({ width: null, fileSize: 19, all: [] });
  });
});

describe("summarizeTags", () => {
  it("lists a keyword once, however many ways the file has it", () => {
    const tags = { xmp: { subject: { value: "Hats; Gloves", description: "Hats; Gloves" } }, iptc: { Keywords: [{ description: "Hats" }, { description: "Gloves" }] } };
    expect(summarizeTags(tags as never, null).keywords).toEqual(["Hats", "Gloves"]);
  });

  it("doesn't take a missing position for one at 0, 0", () => {
    expect(summarizeTags({ gps: { Latitude: 0, Longitude: 0 } }, null).position).toBeNull();
    expect(summarizeTags({ gps: { Latitude: 0, Longitude: 32.5 } }, null).position).toEqual({ lat: 0, long: 32.5 });
  });
});

describe("readMoment", () => {
  it("reads partial dates, and nothing from a clock never set", () => {
    expect(readMoment("1923")?.date.dateval).toEqual([0, 0, 1923, false]);
    expect(readMoment("1923-05")).toMatchObject({ time: null, date: { dateval: [0, 5, 1923, false] } });
    expect(readMoment("2006-06-26T07:33:33Z")?.time).toBe("07:33");
    for (const none of ["0000:00:00 00:00:00", "2010:13:01", "    :  :  ", "", null]) expect(readMoment(none)).toBeNull();
  });
});

describe("fetchImageDetails", () => {
  it("asks for only the start of a JPEG, and reports the whole file's size", async () => {
    const start = new Uint8Array(512 * 1024);
    start.set(new Uint8Array(PHOTO));
    apiFetch.mockResolvedValue(new Response(start, { status: 206, headers: { "Content-Range": "bytes 0-524287/4097176" } }));
    expect((await fetchImageDetails("M1", "image/jpeg")).fileSize).toBe(4097176);
    expect(apiFetch.mock.calls[0][0]).toMatch(/\/api\/media\/M1\/file$/);
    expect(apiFetch.mock.calls[0][1].headers.Range).toBe("bytes=0-524287");
  });

  it("knows a small file's size without the header", async () => {
    apiFetch.mockResolvedValue(new Response(PHOTO, { status: 206 }));
    expect((await fetchImageDetails("M1", "image/jpeg")).fileSize).toBe(PHOTO.byteLength);
  });

  it("asks for all of any other format", async () => {
    apiFetch.mockResolvedValue(new Response(PNG));
    expect((await fetchImageDetails("M1", "image/png")).fileSize).toBe(PNG.byteLength);
    expect(apiFetch.mock.calls[0][1].headers.Range).toBeUndefined();
  });

  it("fails when the file can't be had", async () => {
    apiFetch.mockResolvedValue(new Response("{}", { status: 404 }));
    await expect(fetchImageDetails("M1", "image/jpeg")).rejects.toThrow();
  });
});
