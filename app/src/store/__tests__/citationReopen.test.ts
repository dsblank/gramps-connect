import { describe, expect, it, vi } from "vitest";
import { blank, type GrampsRecord, type Records } from "../board/records";

const stored = vi.hoisted(() => ({ records: {} as Record<string, Record<string, unknown>> }));
vi.mock("../board/records", async (orig) => ({
  ...(await orig<object>()),
  loadRecords: vi.fn(async (_cls: string, handles: string[]) =>
    Object.fromEntries(handles.filter((h) => stored.records[h]).map((h) => [h, stored.records[h]])),
  ),
}));
const postTransaction = vi.hoisted(() => vi.fn(async (items: unknown[]) => items));
vi.mock("../transactionsApi", async (orig) => ({ ...(await orig<object>()), postTransaction }));
vi.mock("../grampsIds", () => ({
  assignGrampsIds: vi.fn(async (_t: string, objects: Record<string, unknown>[]) => ({
    objects: objects.map((o, i) => ({ ...o, gramps_id: `X${i}` })),
    assigned: objects.length,
  })),
}));
vi.mock("../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true }));

import { reopenFrom, saveReopened, updatedCitation } from "../citationReopen";
import { guessMarks, partsOfMarks } from "../citationMarks";
import { recordsFromParts, SITE_TEMPLATES } from "../citationPaste";

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

const attr = (name: string, value: string) => blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });
const attrs = (r: GrampsRecord) =>
  Object.fromEntries((r.attribute_list as { type: { string: string }; value: string }[]).map((a) => [a.type.string, a.value]));

/** A citation saved from the pasted Find a Grave text, as stored. */
function saved(): { records: Records; citation: string; source: string } {
  const marks = guessMarks(FIND_A_GRAVE, SITE_TEMPLATES)!.marks;
  const { citation, source } = recordsFromParts(partsOfMarks(FIND_A_GRAVE, marks));
  citation.attribute_list = [...(citation.attribute_list as unknown[]), attr("Citation text", FIND_A_GRAVE)];
  return { records: { [citation.handle]: citation, [source.handle]: source }, citation: citation.handle, source: source.handle };
}

describe("reopenFrom", () => {
  it("marks the saved parts in the pasted text again", () => {
    const { records, citation, source } = saved();
    const r = reopenFrom(records, citation);
    expect(r.text).toBe(FIND_A_GRAVE);
    expect(r.marks).toEqual(guessMarks(FIND_A_GRAVE, SITE_TEMPLATES)!.marks);
    expect(r.sourceHandle).toBe(source);
  });
  it("leaves out a field edited since: it's no longer in the text", () => {
    const { records, citation } = saved();
    records[citation] = { ...records[citation], page: "edited" };
    expect(reopenFrom(records, citation).found).not.toContain("citation:page");
  });
});

describe("updatedCitation", () => {
  const { records, citation } = saved();
  const old = records[citation];
  const found = reopenFrom(records, citation).found;
  it("writes the marked parts, clears an unmarked one, and keeps fields the text never had", () => {
    const withOther = { ...old, attribute_list: [...(old.attribute_list as unknown[]), attr("Note to self", "keep")] };
    const parts = new Map([["citation:page", "229749789"], ["citation:attr:Item", "Samuel Etter"]]);
    const next = updatedCitation(withOther, FIND_A_GRAVE, parts, found, null);
    expect(next.page).toBe("229749789");
    const a = attrs(next);
    expect(a.Item).toBe("Samuel Etter");
    expect(a.Contributor).toBeUndefined(); // was found, isn't marked now
    expect(a["Note to self"]).toBe("keep");
    expect(a["Citation text"]).toBe(FIND_A_GRAVE);
    expect(next.source_handle).toBe(old.source_handle);
  });
  it("keeps a chosen format when the text stays", () => {
    const formatted = { ...old, attribute_list: [...(old.attribute_list as unknown[]), attr("Citation template", "Find a Grave")] };
    expect(attrs(updatedCitation(formatted, FIND_A_GRAVE + " ", new Map(), found, null))["Citation template"]).toBe("Find a Grave");
  });
});

describe("saveReopened", () => {
  it("keeps its source, in one transaction", async () => {
    const { records, citation, source } = saved();
    stored.records = records;
    postTransaction.mockClear();
    const { found } = reopenFrom(records, citation);
    await saveReopened(citation, FIND_A_GRAVE, new Map([["source:title", "Find a Grave"]]), found, { handle: source, grampsId: "S1", title: "Find a Grave" }, "msg");
    const [items] = postTransaction.mock.calls[0] as unknown as [{ type: string; _class: string; new: GrampsRecord }[]];
    expect(items.map((i) => `${i.type} ${i._class}`)).toEqual(["update Citation"]);
    expect(items[0].new.source_handle).toBe(source);
  });
  it("links a new source to a repository already in the tree", async () => {
    const { records, citation } = saved();
    stored.records = records;
    postTransaction.mockClear();
    const parts = new Map([["source:title", "Find a Grave memorials"], ["repo:name", "Find a Grave"]]);
    await saveReopened(citation, FIND_A_GRAVE, parts, [], null, "msg", { handle: "R9", grampsId: "R0009", name: "Find a Grave" });
    const [items] = postTransaction.mock.calls[0] as unknown as [{ type: string; _class: string; new: GrampsRecord }[]];
    expect(items.map((i) => `${i.type} ${i._class}`)).toEqual(["add Source", "update Citation"]);
    expect((items[0].new.reporef_list as { ref: string }[])[0].ref).toBe("R9");
  });
  it("moves it to a new source, made in the same transaction", async () => {
    const { records, citation } = saved();
    stored.records = records;
    postTransaction.mockClear();
    const parts = new Map([["source:title", "Find a Grave memorials"], ["repo:name", "Find a Grave"]]);
    await saveReopened(citation, FIND_A_GRAVE, parts, [], null, "msg");
    const [items] = postTransaction.mock.calls[0] as unknown as [{ type: string; _class: string; handle: string; new: GrampsRecord }[]];
    expect(items.map((i) => `${i.type} ${i._class}`)).toEqual(["add Repository", "add Source", "update Citation"]);
    const [repo, src, cit] = items;
    expect(src.new.title).toBe("Find a Grave memorials");
    expect(src.new.gramps_id).toBeTruthy();
    expect((src.new.reporef_list as { ref: string }[])[0].ref).toBe(repo.handle);
    expect(cit.new.source_handle).toBe(src.handle);
  });
});
