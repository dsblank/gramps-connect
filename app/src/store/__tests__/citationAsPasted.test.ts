import { describe, expect, it, vi } from "vitest";
import type { Records } from "../board/records";

const stored = vi.hoisted(() => ({ records: {} as Record<string, Record<string, unknown>> }));
vi.mock("../board/records", async (orig) => ({
  ...(await orig<object>()),
  loadRecords: vi.fn(async (_cls: string, handles: string[]) =>
    Object.fromEntries(handles.filter((h) => stored.records[h]).map((h) => [h, stored.records[h]])),
  ),
}));
const postTransaction = vi.hoisted(() => vi.fn(async (items: unknown[]) => items));
vi.mock("../transactionsApi", async (orig) => ({ ...(await orig<object>()), postTransaction }));

import { formatsWritingAsPasted, useFormatForSource, writesAsPasted } from "../citationAsPasted";
import { guessMarks, partsOfMarks } from "../citationMarks";
import { recordsFromParts, SITE_TEMPLATES } from "../citationPaste";
import { STARTER_TEMPLATES } from "../citationTemplateSyntax";

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";

/** A citation and source saved from the pasted Find a Grave citation. */
function saved(): { records: Records; citation: string; source: string } {
  const { citation, source } = recordsFromParts(partsOfMarks(FIND_A_GRAVE, guessMarks(FIND_A_GRAVE, [...SITE_TEMPLATES])!.marks));
  return { records: { [citation.handle]: citation, [source.handle]: source }, citation: citation.handle, source: source.handle };
}

describe("writesAsPasted", () => {
  it("finds the format that writes the pasted text back", () => {
    const { records, citation, source } = saved();
    expect(writesAsPasted(SITE_TEMPLATES[0], FIND_A_GRAVE, citation, source, records)).toBe(true);
    for (const starter of STARTER_TEMPLATES) expect(writesAsPasted(starter, FIND_A_GRAVE, citation, source, records)).toBe(false);
  });
  it("not once a field has been edited", () => {
    const { records, citation, source } = saved();
    records[citation] = { ...records[citation], page: "229749790" };
    expect(writesAsPasted(SITE_TEMPLATES[0], FIND_A_GRAVE, citation, source, records)).toBe(false);
  });
  it("loads the records it reads", async () => {
    const { records, citation, source } = saved();
    stored.records = records;
    const found = await formatsWritingAsPasted([...STARTER_TEMPLATES, ...SITE_TEMPLATES], FIND_A_GRAVE, citation, source);
    expect(found.map((tpl) => tpl.name)).toEqual(["Find a Grave"]);
  });
});

describe("useFormatForSource", () => {
  it("sets the source's format and makes the citation follow it, in one transaction", async () => {
    const { records, citation, source } = saved();
    stored.records = records;
    await useFormatForSource(citation, source, "Find a Grave", "Use Find a Grave");
    expect(postTransaction).toHaveBeenCalledTimes(1);
    const [items, options] = postTransaction.mock.calls[0] as unknown as [{ _class: string; old: unknown; new: { attribute_list: { type: { string: string }; value: string }[] } }[], { message: string }];
    expect(options.message).toBe("Use Find a Grave");
    const format = (i: number) => items[i].new.attribute_list.filter((a) => a.type.string === "Citation template").map((a) => a.value);
    expect(items.map((i) => i._class)).toEqual(["Source", "Citation"]);
    expect(format(0)).toEqual(["Find a Grave"]);
    expect(format(1)).toEqual(["Same as its source"]);
    expect(items[0].old).toBe(records[source]);
  });
});
