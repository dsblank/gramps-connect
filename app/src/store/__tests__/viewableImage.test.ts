import { beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../apiFetch", async (original) => ({ ...(await original<object>()), apiFetch }));

import { fetchViewableImage } from "../viewableImage";

const reply = (type: string, body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": type } });
const paths = () => apiFetch.mock.calls.map(([url]) => String(url).replace(/^.*\/api\/media\//, ""));

beforeEach(() => apiFetch.mockReset());

describe("fetchViewableImage", () => {
  it("uses the stored file for a type browsers draw", async () => {
    apiFetch.mockResolvedValueOnce(reply("image/jpeg", "jpeg"));
    const image = await fetchViewableImage("h", "token");
    expect(image.converted).toBe(false);
    expect(await image.blob.text()).toBe("jpeg");
    expect(paths()).toEqual(["h/file"]);
  });

  it.each(["image/tiff", "image/jp2", "image/j2c"])("asks the server to convert %s", async (type) => {
    apiFetch.mockResolvedValueOnce(reply(type, "raw")).mockResolvedValueOnce(reply("image/avif", "avif"));
    const image = await fetchViewableImage("h", "token");
    expect(image.converted).toBe(true);
    expect(await image.blob.text()).toBe("avif");
    expect(paths()).toEqual(["h/file", "h/thumbnail/4096"]);
  });

  it("falls back to the stored file when the server can't convert it", async () => {
    apiFetch.mockResolvedValueOnce(reply("image/heic", "raw")).mockResolvedValueOnce(reply("application/json", "{}", 422)).mockResolvedValueOnce(reply("image/heic", "raw"));
    const image = await fetchViewableImage("h", "token");
    expect(image.converted).toBe(false);
    expect(await image.blob.text()).toBe("raw");
  });

  it("throws when the file itself can't be had", async () => {
    apiFetch.mockResolvedValueOnce(reply("application/json", "{}", 404));
    await expect(fetchViewableImage("h", "token")).rejects.toThrow();
  });
});
