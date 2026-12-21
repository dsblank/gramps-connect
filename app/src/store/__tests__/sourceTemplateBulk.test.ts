import { beforeEach, describe, expect, it, vi } from "vitest";

const stored = vi.hoisted(() => ({ records: {} as Record<string, Record<string, unknown>> }));
vi.mock("../board/records", async (orig) => ({
  ...(await orig<object>()),
  loadRecords: vi.fn(async (_cls: string, handles: string[]) =>
    Object.fromEntries(handles.filter((h) => stored.records[h]).map((h) => [h, stored.records[h]])),
  ),
}));
const postTransaction = vi.hoisted(() => vi.fn(async (items: unknown[]) => items));
vi.mock("../transactionsApi", async (orig) => ({ ...(await orig<object>()), postTransaction }));

import { setSourceTemplates } from "../sourceTemplateBulk";

const templateAttr = (value: string) => ({
  _class: "SrcAttribute",
  private: false,
  citation_list: [],
  note_list: [],
  type: { _class: "SrcAttributeType", value: 0, string: "Citation template" },
  value,
});
const other = { _class: "SrcAttribute", type: { _class: "SrcAttributeType", value: 0, string: "Place" }, value: "Leeds" };
const source = (handle: string, attrs: unknown[]) => ({ _class: "Source", handle, title: handle, attribute_list: attrs });

type Item = { handle: string; old: unknown; new: { attribute_list: { type: { string: string }; value: string }[] } };
const templatesOf = (item: Item) => item.new.attribute_list.filter((a) => a.type.string === "Citation template").map((a) => a.value);

beforeEach(() => {
  postTransaction.mockClear();
  stored.records = {
    S1: source("S1", [other]),
    S2: source("S2", [templateAttr("Book"), other]),
    S3: source("S3", [templateAttr("Newspaper")]),
  };
});

describe("setSourceTemplates", () => {
  it("sets the template on every source that differs, in one transaction", async () => {
    const done = await setSourceTemplates(["S1", "S2", "S3", "gone"], "Newspaper", "Use Newspaper");
    expect(postTransaction).toHaveBeenCalledTimes(1);
    const [items, options] = postTransaction.mock.calls[0] as unknown as [Item[], { message: string }];
    expect(options.message).toBe("Use Newspaper");
    // S3 already had it; "gone" isn't there any more.
    expect(items.map((i) => i.handle)).toEqual(["S1", "S2"]);
    expect(items.map(templatesOf)).toEqual([["Newspaper"], ["Newspaper"]]);
    // Other attributes stay, and `old` is the record as read.
    expect(items[1].new.attribute_list.map((a) => a.type.string)).toEqual(["Place", "Citation template"]);
    expect(items[1].old).toBe(stored.records.S2);
    expect(done.changed).toBe(2);
  });

  it("removes the sources' own choice for no template", async () => {
    await setSourceTemplates(["S1", "S2", "S3"], "", "Remove");
    const [items] = postTransaction.mock.calls[0] as unknown as [Item[]];
    expect(items.map((i) => i.handle)).toEqual(["S2", "S3"]);
    expect(items.map(templatesOf)).toEqual([[], []]);
  });

  it("sends nothing when every source already has it", async () => {
    expect(await setSourceTemplates(["S3"], "Newspaper", "m")).toEqual({ transaction: [], changed: 0 });
    expect(postTransaction).not.toHaveBeenCalled();
  });
});
