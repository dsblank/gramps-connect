import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../apiFetch", () => ({ apiFetch: vi.fn(), setTokenRenewer: vi.fn() }));
vi.mock("../desktopTrees", () => ({ fetchDesktopStatus: vi.fn() }));
vi.mock("../../pyodidePoc/grampletCommit", () => ({ canChangeData: vi.fn() }));

import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { apiFetch } from "../apiFetch";
import { fetchDesktopStatus } from "../desktopTrees";
import { forgetGrampsTree, mediaPathFor, safeName, uploadIntoGrampsTree } from "../grampsTreeUpload";

// A stand-in server: files on disk by path, records by handle, answering
// as gramps-web-api does (resources/file.py's uploadmissing PUT).
let disk: Record<string, string>;
let records: Record<string, Record<string, unknown>>;
let refuse: number | null;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function server(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? "GET";
  if (url.includes("/api/objects/")) {
    const [obj] = JSON.parse(init.body as string);
    records[obj.handle] = obj;
    return json([{ type: "add", handle: obj.handle }], 201);
  }
  const [, handle, file] = /\/api\/media\/([^/?]+)(\/file)?/.exec(url) ?? [];
  const record = records[handle];
  if (!record) return json([], 200); // e.g. the Gramps ID templates' lookups
  const path = record.path as string;
  if (file && method === "PUT") {
    if (refuse) return json({ error: { message: "no" } }, refuse);
    if (path in disk) return json({ error: { message: "Uploaded file has the same checksum as the existing media object" } }, 409);
    disk[path] = await (init.body as File).text();
    return new Response(null, { status: 200 });
  }
  if (file) return new Response(disk[path]);
  if (method === "PUT") records[handle] = JSON.parse(init.body as string);
  if (method === "DELETE") delete records[handle];
  return json(method === "GET" ? record : []);
}

const photo = (text = "x", name = "cutting.jpg") => new File([text], name, { type: "image/jpeg" });

describe("uploadIntoGrampsTree", () => {
  beforeEach(() => {
    disk = {};
    records = {};
    refuse = null;
    forgetGrampsTree();
    vi.mocked(apiFetch).mockReset().mockImplementation((url, init) => server(String(url), init));
    vi.mocked(canChangeData).mockReturnValue(true);
    vi.mocked(fetchDesktopStatus).mockReset().mockResolvedValue({ linked: true });
  });

  it("stores the file under its own name in its folder", async () => {
    const handle = await uploadIntoGrampsTree("tok", photo(), "newspapers/some_paper");
    expect(disk).toEqual({ "newspapers/some_paper/cutting.jpg": "x" });
    expect(records[handle!]).toMatchObject({
      path: "newspapers/some_paper/cutting.jpg",
      desc: "cutting.jpg",
      mime: "image/jpeg",
      checksum: "9dd4e461268c8034f5c8564e155c67a6", // md5("x")
      attribute_list: [{ type: "File name", value: "cutting.jpg" }],
    });
  });

  it("points at the file already there when it's the same one", async () => {
    disk["a/cutting.jpg"] = "x";
    const handle = await uploadIntoGrampsTree("tok", photo(), "a");
    expect(records[handle!].path).toBe("a/cutting.jpg");
    expect(Object.keys(disk)).toEqual(["a/cutting.jpg"]);
  });

  it("takes the next free name rather than replace a different file", async () => {
    disk = { "cutting.jpg": "one", "cutting (2).jpg": "two" };
    const handle = await uploadIntoGrampsTree("tok", photo(), "");
    expect(records[handle!].path).toBe("cutting (3).jpg");
    expect(disk).toEqual({ "cutting.jpg": "one", "cutting (2).jpg": "two", "cutting (3).jpg": "x" });
  });

  it("keeps the folder as an attribute when its name can't be used on disk", async () => {
    const handle = await uploadIntoGrampsTree("tok", photo(), "Who?");
    expect(records[handle!].path).toBe("Who_/cutting.jpg");
    expect(records[handle!].attribute_list).toContainEqual({ _class: "Attribute", type: "Folder", value: "Who?" });
  });

  it("leaves no record behind when the file can't be stored", async () => {
    refuse = 500;
    await expect(uploadIntoGrampsTree("tok", photo(), "")).rejects.toThrow();
    expect(records).toEqual({});
  });

  it("leaves it to an ordinary upload when the folder leads elsewhere", async () => {
    refuse = 403;
    expect(await uploadIntoGrampsTree("tok", photo(), "link")).toBeNull();
    expect(records).toEqual({});
  });

  it.each([
    ["any other server", () => vi.mocked(fetchDesktopStatus).mockResolvedValue(null)],
    ["the desktop app's own tree", () => vi.mocked(fetchDesktopStatus).mockResolvedValue({ linked: false })],
    ["someone who may not edit", () => vi.mocked(canChangeData).mockReturnValue(false)],
  ])("does nothing for %s", async (_who, setUp) => {
    setUp();
    expect(await uploadIntoGrampsTree("tok", photo(), "a")).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("asks what kind of tree it is only once", async () => {
    await uploadIntoGrampsTree("tok", photo("a", "a.jpg"), "");
    await uploadIntoGrampsTree("tok", photo("b", "b.jpg"), "");
    expect(fetchDesktopStatus).toHaveBeenCalledTimes(1);
  });
});

describe("names on disk", () => {
  it("replaces what Windows refuses", () => {
    expect(safeName('a:b?"c".jpg')).toBe("a_b__c_.jpg");
    expect(safeName("notes. ")).toBe("notes");
    expect(safeName("con.jpg")).toBe("_con.jpg");
    expect(safeName("...")).toBe("_");
  });

  it("numbers before the extension, and never leaves the folder", () => {
    expect(mediaPathFor("a/b", "x.tar.gz", 2)).toBe("a/b/x.tar (2).gz");
    expect(mediaPathFor("../..", "../x.jpg")).toBe(".._x.jpg");
    expect(mediaPathFor("", "README", 2)).toBe("README (2)");
  });
});
