import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchServerFeatures } from "../serverFeatures";

describe("fetchServerFeatures", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (response: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(response));

  it("believes only a clear yes", async () => {
    answer(async () => Response.json({ email: true }));
    expect(await fetchServerFeatures()).toEqual({ email: true });
    for (const body of [{ email: false }, {}, { email: "false" }, null]) {
      answer(async () => Response.json(body));
      expect(await fetchServerFeatures()).toEqual({ email: false });
    }
  });

  it("is off without the file", async () => {
    answer(async () => Response.json({ email: true }, { status: 404 }));
    expect(await fetchServerFeatures()).toEqual({ email: false });
    answer(async () => new Response("<!doctype html>"));
    expect(await fetchServerFeatures()).toEqual({ email: false });
    answer(async () => { throw new TypeError("offline"); });
    expect(await fetchServerFeatures()).toEqual({ email: false });
  });
});
