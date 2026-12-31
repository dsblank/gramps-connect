import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KNOWN_HOSTS, fetchHosts } from "../treeMoves";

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
    "are the app's own with %s", async (_, body, status) => {
      answer(body, status);
      expect(await fetchHosts()).toBe(KNOWN_HOSTS);
    });

  it("are the same in the app as on the website", () => {
    const file = new URL("../../../../hosting/hosts.json", import.meta.url);
    expect(JSON.parse(readFileSync(file, "utf8")).hosts).toEqual(KNOWN_HOSTS);
  });
});
