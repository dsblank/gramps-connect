// @vitest-environment jsdom
// On a page served over plain http from anything but localhost (tiny-host on
// a home network, desktop with --host), browsers don't provide
// crypto.randomUUID or navigator.clipboard. These tests run with both
// removed, so code that relies on them directly fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { newId } from "../newId";
import { copyText } from "../clipboard";
import { createEmptyTree, createRuleRow } from "../store/goqlFilterTree";

describe("without a secure context", () => {
  let savedRandomUUID: typeof crypto.randomUUID;
  let savedClipboard: PropertyDescriptor | undefined;

  beforeEach(() => {
    savedRandomUUID = crypto.randomUUID;
    // @ts-expect-error -- removing it, as an http page has it
    crypto.randomUUID = undefined;
    savedClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  afterEach(() => {
    crypto.randomUUID = savedRandomUUID;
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
  // newId.ts and clipboard.ts are the only places allowed to touch them.
  const allowed = new Set(["newId.ts", "clipboard.ts"]);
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

  it("uses clipboard.ts instead of navigator.clipboard or Mantine's CopyButton", () => {
    const offenders = files.filter((f) => {
      if (allowed.has(f.slice(root.length + 1))) return false;
      const src = readFileSync(f, "utf8");
      return /navigator\.clipboard\b/.test(src) || /<CopyButton\b/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
