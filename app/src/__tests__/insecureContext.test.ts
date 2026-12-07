// @vitest-environment jsdom
// On a page served over plain http from anything but localhost (tiny-host on
// a home network, desktop with --host), browsers don't provide
// crypto.randomUUID, crypto.subtle or navigator.clipboard. These tests run with them
// removed, so code that relies on them directly fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { newId } from "../newId";
import { copyText } from "../clipboard";
import { sha256Hex } from "../sha256";
import { createEmptyTree, createRuleRow } from "../store/goqlFilterTree";

describe("without a secure context", () => {
  let savedRandomUUID: typeof crypto.randomUUID;
  let savedClipboard: PropertyDescriptor | undefined;
  let savedSubtle: PropertyDescriptor | undefined;

  beforeEach(() => {
    savedSubtle = Object.getOwnPropertyDescriptor(crypto, "subtle") ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(crypto), "subtle");
    Object.defineProperty(crypto, "subtle", { value: undefined, configurable: true });
    savedRandomUUID = crypto.randomUUID;
    // @ts-expect-error -- removing it, as an http page has it
    crypto.randomUUID = undefined;
    savedClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  afterEach(() => {
    crypto.randomUUID = savedRandomUUID;
    delete (crypto as { subtle?: unknown }).subtle;
    if (savedSubtle && !("subtle" in crypto)) Object.defineProperty(crypto, "subtle", savedSubtle);
    if (savedClipboard) Object.defineProperty(navigator, "clipboard", savedClipboard);
    else delete (navigator as { clipboard?: unknown }).clipboard;
    vi.restoreAllMocks();
  });

  it("newId() still makes distinct version 4 UUIDs", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it("sha256Hex() still gives the right digests", async () => {
    expect(crypto.subtle).toBeUndefined();
    const enc = (t: string) => new TextEncoder().encode(t);
    expect(await sha256Hex(enc(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(await sha256Hex(enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("the filter tree can still be built (what the People list does first)", () => {
    const tree = createEmptyTree("Person");
    const row = createRuleRow("any-preset");
    expect(tree.root.id).not.toBe(row.id);
  });

  it("copyText() falls back to execCommand('copy')", async () => {
    const exec = vi.fn(() => true);
    (document as { execCommand?: unknown }).execCommand = exec;
    await copyText("hello");
    expect(exec).toHaveBeenCalledWith("copy");
  });

  it("copyText() reports failure when the browser refuses", async () => {
    (document as { execCommand?: unknown }).execCommand = vi.fn(() => false);
    await expect(copyText("hello")).rejects.toThrow();
  });
});

describe("no direct use of secure-context-only APIs", () => {
  // newId.ts, clipboard.ts and sha256.ts are the only places allowed to touch them.
  const allowed = new Set(["newId.ts", "clipboard.ts", "sha256.ts"]);
  const root = join(__dirname, "..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "__tests__" && name !== "testUtils") walk(path);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        files.push(path);
      }
    }
  };
  walk(root);

  it("uses newId() instead of crypto.randomUUID()", () => {
    const offenders = files.filter((f) => !allowed.has(f.slice(root.length + 1)) && /crypto\.randomUUID\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("uses sha256Hex() instead of crypto.subtle", () => {
    const offenders = files.filter((f) => !allowed.has(f.slice(root.length + 1)) && /crypto\.subtle\.\w+\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("uses clipboard.ts instead of navigator.clipboard or Mantine's CopyButton", () => {
    const offenders = files.filter((f) => {
      if (allowed.has(f.slice(root.length + 1))) return false;
      const src = readFileSync(f, "utf8");
      return /navigator\.clipboard\b/.test(src) || /<CopyButton\b/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
