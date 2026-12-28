import { beforeEach, describe, expect, it, vi } from "vitest";

const { records, plain, createObjects, updateObject, postTransaction, canChangeData } = vi.hoisted(() => ({
  records: {} as Record<string, any>,
  plain: {} as Record<string, any>,
  createObjects: vi.fn(async (..._args: any[]) => []),
  updateObject: vi.fn(async (..._args: any[]) => []),
  postTransaction: vi.fn(async (..._args: any[]) => []),
  canChangeData: vi.fn(() => true),
}));
vi.mock("../objectsApi", () => ({
  createHandle: () => "NEW", createObjects, updateObject, fetchPlainObject: async (_t: string, _v: unknown, h: string) => plain[h],
}));
vi.mock("../jobsApi", () => ({ getOrCreateTagHandle: async (_t: string, tag: { name: string } | string) => `tag:${typeof tag === "string" ? tag : tag.name}` }));
vi.mock("../registry", () => ({ getViewStore: () => ({ requeryDebounced: () => {} }) }));
vi.mock("../transactionsApi", () => ({ postTransaction }));
vi.mock("../../pyodidePoc/grampletCommit", () => ({ canChangeData }));
vi.mock("../board/records", async (original) => ({
  ...(await original<typeof import("../board/records")>()),
  loadRecords: async (_cls: string, handles: string[]) => Object.fromEntries(handles.filter((h) => records[h]).map((h) => [h, records[h]])),
}));

import { blank, type GrampsRecord } from "../board/records";
import { isMarkdownArticle } from "../articleMarkdown";
import { createBlogPost, updateBlogPost } from "../blogApi";

beforeEach(() => {
  vi.clearAllMocks();
  canChangeData.mockReturnValue(true);
  records.S = blank<GrampsRecord>("Source", { handle: "S", gramps_id: "S1", title: "Old", note_list: ["N"], media_list: [blank("MediaRef", { ref: "M1", private: true })] });
  records.N = blank<GrampsRecord>("Note", { handle: "N", gramps_id: "N1", text: { _class: "StyledText", string: "old", tags: [] } });
});

const content = { string: "# Hi", tags: [{ name: "bold", value: null, ranges: [[2, 4] as [number, number]] }] };

describe("saving an article", () => {
  it("marks a new one as Markdown", async () => {
    await createBlogPost("tok", "T", "", content);
    expect(isMarkdownArticle(createObjects.mock.calls[0][1][0])).toBe(true);
  });

  it("saves the text and the source as one change", async () => {
    await updateBlogPost("tok", "S", "New", "Ann", content, ["M1", "M2"], true);
    expect(updateObject).not.toHaveBeenCalled();
    const [items, options] = postTransaction.mock.calls[0];
    expect(options.message).toBe("Edit article New");
    expect(items.map((i: any) => i._class)).toEqual(["Note", "Source"]);
    expect(items[0].old).toBe(records.N);
    expect(items[0].new.text.tags[0].name).toEqual({ _class: "StyledTextTagType", value: 0, string: "" });
    expect(isMarkdownArticle(items[1].new)).toBe(true);
    expect(items[1].new.media_list.map((m: any) => [m.ref, m.private])).toEqual([["M1", true], ["M2", false]]);
  });

  it("saves them one after the other without the right to do that", async () => {
    canChangeData.mockReturnValue(false);
    plain.S = { title: "Old", note_list: ["N"], attribute_list: [] };
    plain.N = { text: { string: "old", tags: [] } };
    await updateBlogPost("tok", "S", "New", "", content, [], false);
    expect(postTransaction).not.toHaveBeenCalled();
    expect(updateObject.mock.calls.map((c) => c[2])).toEqual(["N", "S"]);
    expect(isMarkdownArticle(updateObject.mock.calls[1][3])).toBe(true);
  });
});
