import { beforeEach, describe, expect, it, vi } from "vitest";
import initSqlJs from "sql.js";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  fetchPage: vi.fn(),
  fetchByHandle: vi.fn(async (_view: unknown, _token: string, handle: string) => ({ handle })),
}));
vi.mock("../../auth/auth", () => ({
  getToken: async () => "tok", getTreeId: () => null, getCurrentUsername: () => null, hasPermissions: () => true,
}));

import { fetchPage, type QueryItem } from "../api";
import { fetchTopicsByActivity, resetTopicActivity } from "../topicOrder";
import { ViewStore } from "../viewStore";
import { TOPICS_VIEW, type ViewConfig } from "../views";

let topics: QueryItem[];
let messages: QueryItem[];
let messagesFail: boolean;
const messageFilters: string[] = [];

const message = (handle: string, topic: string, change: number) => ({ handle, change, text: `${topic}\ncara: hello` });

beforeEach(() => {
  resetTopicActivity();
  messageFilters.length = 0;
  messagesFail = false;
  topics = [
    { handle: "T3", title: '{"title":"New"}', change: 300 },
    { handle: "T2", title: '{"title":"Middle"}', change: 200 },
    { handle: "T1", title: '{"title":"Old"}', change: 100 },
  ];
  messages = [];
  vi.mocked(fetchPage).mockImplementation(async (view: ViewConfig, _t, _a, _c, where) => {
    if (view.key === "topic-message") {
      if (messagesFail) throw new Error("no");
      messageFilters.push(where ?? "");
    }
    const items = view.key === "topic-message" ? messages : topics;
    return { page: { items, next_after: null }, totalCount: items.length };
  });
});

const order = async (direction?: "asc" | "desc") => (await fetchTopicsByActivity("tok", null, direction)).map((i) => [i.handle, i.change]);

describe("fetchTopicsByActivity", () => {
  it("moves a discussion up to its latest message, whoever posted it", async () => {
    messages = [message("M2", "T1", 400), message("M1", "T1", 150)];
    expect(await order()).toEqual([["T1", 400], ["T3", 300], ["T2", 200]]);
    expect(await order("asc")).toEqual([["T2", 200], ["T3", 300], ["T1", 400]]);
  });

  it("asks only for messages since the last read, and keeps the earlier ones", async () => {
    messages = [message("M1", "T1", 400)];
    await order();
    messages = [message("M2", "T2", 500)];
    expect(await order()).toEqual([["T2", 500], ["T1", 400], ["T3", 300]]);
    expect(messageFilters).toEqual(["type == 'topic-message'", "(type == 'topic-message') and (change >= 400)"]);
  });

  it("still lists the discussions when the messages can't be read", async () => {
    messagesFail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await order()).map(([h]) => h)).toEqual(["T3", "T2", "T1"]);
    warn.mockRestore();
  });
});

describe("the Discussions list", () => {
  it("shows that order, and finds a selected discussion's place in it", async () => {
    messages = [message("M1", "T1", 400)];
    const store = new ViewStore(TOPICS_VIEW, () => initSqlJs());
    await store.runQuery(null, false);
    const handles = () => store.getRows(0, 10).map((row) => row[row.length - 1]);
    expect(handles()).toEqual(["T1", "T3", "T2"]);
    expect(store.getSnapshot().totalCount).toBe(3);

    await store.navigateToHandle("T2");
    expect(store.getSnapshot()).toMatchObject({ selectedHandle: "T2", selectedIndex: 2 });
  });
});
