import { describe, expect, it } from "vitest";
import { withEstimates } from "../../../store/lifeEstimate/attributes";
import type { ObjectDetail } from "../../../store/objectDetail";
import { placeEstimates } from "../sections/EstimatedDate";

const DATE = { modifier: 0, quality: 0, calendar: 0, dateval: [1, 1, 1900, false], text: "", sortval: 2415021, newyear: 0 };
const row = (handle: string, type: string, date: unknown = DATE) => ({ ref: { ref: handle }, target: { handle, type, date } });
const four = (["birth_est_min", "birth_est_max", "death_est_min", "death_est_max"] as const).map((name, i) => ({ name, value: String(2405000 + i * 10000), hidden: i === 3 }));

function placed(rows: ReturnType<typeof row>[], birth: number, death: number) {
  const detail = { handle: "p", attribute_list: withEstimates([], four), event_ref_list: rows.map((r) => r.ref), birth_ref_index: birth, death_ref_index: death };
  return placeEstimates(detail as unknown as ObjectDetail, rows as never).map((e) => [e.what, e.index, e.hidden]);
}

describe("placeEstimates", () => {
  it("puts a missing birth first and a missing death last", () => {
    expect(placed([], -1, -1)).toEqual([["birth", 0, false], ["death", 0, true]]);
    expect(placed([row("m", "Marriage")], -1, -1)).toEqual([["birth", 0, false], ["death", 1, true]]);
  });
  it("puts a death before a burial", () => {
    expect(placed([row("m", "Marriage"), row("u", "Burial")], -1, -1)[1]).toEqual(["death", 1, true]);
  });
  it("goes under an event that has no date", () => {
    expect(placed([row("b", "Birth", null), row("d", "Death", null), row("m", "Marriage")], 0, 1)).toEqual([["birth", 1, false], ["death", 2, true]]);
  });
  it("leaves out what's recorded", () => {
    expect(placed([row("b", "Birth"), row("d", "Death")], 0, 1)).toEqual([]);
  });
});
