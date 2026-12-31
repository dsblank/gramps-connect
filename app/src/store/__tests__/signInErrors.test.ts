import { afterEach, describe, expect, it, vi } from "vitest";
import { login } from "../api";

const refuse = (status: number, message: string) =>
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { code: status, message } }), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("signing in", () => {
  it.each([
    [503, "This tree is temporarily disabled", /switched off at the moment/],
    [403, "Invalid username or password", /^The username or password isn't right\.$/],
    [403, "Forbidden", /^Forbidden$/],
  ])("says in plain words what went wrong (%s %s)", async (status, message, shown) => {
    refuse(status, message);
    await expect(login("ann", "pw")).rejects.toThrow(shown);
  });
});
