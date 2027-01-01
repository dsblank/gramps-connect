import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchHosts } from "../treeMoves";

afterEach(() => vi.unstubAllGlobals());
const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

describe("the registered hosts", () => {
  it("come from the website, and only safe addresses", async () => {
    answer(JSON.stringify({ hosts: [
      { name: "One", url: "https://one.example", later: 1 }, { name: "Two", url: "http://two.example" }, { name: "Three" }, null,
    ] }));
    expect(await fetchHosts()).toEqual([{ name: "One", url: "https://one.example", later: 1 }]);
  });

  it.each([["a missing page", "nope", 404], ["an empty list", '{"hosts": []}', 200], ["nonsense", "{}", 200]])(
    "are none with %s", async (_, body, status) => {
      answer(body, status);
      expect(await fetchHosts()).toEqual([]);
    });

  it("in the website's file can all be used", async () => {
    const file = readFileSync(new URL("../../../../hosting/hosts.json", import.meta.url), "utf8");
    answer(file);
    expect(await fetchHosts()).toEqual(JSON.parse(file).hosts);
  });
});
