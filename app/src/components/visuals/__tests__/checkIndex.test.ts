import { beforeEach, describe, expect, it, vi } from "vitest";

const metadata = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("../../../auth/auth", () => ({
  getToken: async () => "token",
  hasPermissions: () => true,
}));
vi.mock("../../../store/metadataApi", () => ({
  fetchMetadata: async () => metadata.value,
}));

import { checkIndex, indexNotReady } from "../ObjectResultList";

function serve(indexed: number | undefined, counts: Record<string, number>, building = false) {
  metadata.value = {
    object_counts: counts,
    search: { building, sifts: indexed === undefined ? undefined : { count: indexed } },
  };
}

describe("checkIndex", () => {
  beforeEach(() => serve(0, {}));

  it("is ok for an empty tree", async () => {
    serve(0, { people: 0 });
    expect(await checkIndex()).toBe("ok");
  });

  it("is missing when the index holds nothing", async () => {
    serve(0, { people: 500, notes: 20 });
    expect(await checkIndex()).toBe("missing");
  });

  it("is incomplete when only records saved through the app were indexed (#144)", async () => {
    serve(1, { people: 500, notes: 20 });
    expect(await checkIndex()).toBe("incomplete");
  });

  it("is building while the server builds it", async () => {
    serve(1, { people: 500 }, true);
    expect(await checkIndex()).toBe("building");
  });

  it("is ok when the index holds about every record", async () => {
    serve(510, { people: 500, notes: 20 });
    expect(await checkIndex()).toBe("ok");
  });

  it("leaves tags out of the record count", async () => {
    serve(10, { people: 10, tags: 1000 });
    expect(await checkIndex()).toBe("ok");
  });

  it("is ok for a server that doesn't report a count", async () => {
    serve(undefined, { people: 500 });
    expect(await checkIndex()).toBe("ok");
  });
});

describe("indexNotReady", () => {
  it("covers every state that makes searches unreliable", () => {
    expect(["unknown", "ok", "missing", "incomplete", "building"].filter((s) => indexNotReady(s as never))).toEqual([
      "missing",
      "incomplete",
      "building",
    ]);
  });
});
