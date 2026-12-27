import { beforeEach, expect, it, vi } from "vitest";

const saveBoard = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ message: "" })));
const records = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../board/save", () => ({ saveBoard, undoSave: vi.fn() }));
vi.mock("../board/records", async (original) => ({ ...(await original<object>()), loadRecords: async () => records.current }));

import { saveImageDate } from "../imageDate";

const date = (year: number) => ({ modifier: 0, quality: 0, calendar: 0, dateval: [0, 0, year, false], text: "", newyear: 0 }) as never;

beforeEach(() => saveBoard.mockClear());

it("changes only the image's date, as one change, and says what it was", async () => {
  records.current = { photo: { _class: "Media", handle: "photo", desc: "Picnic", date: date(2015) } };
  const { before } = await saveImageDate("photo", date(1921));
  expect(before).toEqual(date(2015));
  const [, changes, message] = saveBoard.mock.calls[0] as unknown as [unknown, { steps: unknown[] }[], string];
  expect(changes.map((c) => c.steps)).toEqual([[{ k: "set", h: "photo", f: "date", v: { ...(date(1921) as object), _class: "Date" } }]]);
  expect(message).toContain("Picnic");
});

it("saves an event's date, as the REST API gives it, in the form records are stored in", async () => {
  records.current = { photo: { _class: "Media", handle: "photo", desc: "Wedding", date: date(0) } };
  await saveImageDate("photo", { ...(date(1962) as object), year: 1962 } as never);
  const [, changes] = saveBoard.mock.calls[0] as unknown as [unknown, { steps: { v: object }[] }[]];
  expect(changes[0].steps[0].v).toEqual({ ...(date(1962) as object), _class: "Date" });
});

it("says so when the image is gone", async () => {
  records.current = {};
  await expect(saveImageDate("photo", date(1921))).rejects.toThrow();
  expect(saveBoard).not.toHaveBeenCalled();
});
