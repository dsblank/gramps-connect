import { describe, expect, it } from "vitest";
import { afterClick, selectedKeys, selectionOf, stickyKey, type BoardSelection } from "../selection";

const people = new Set(["ann", "tom", "ruth"]);
const isPerson = (key: string) => people.has(key);
const card = (id: string): BoardSelection => ({ kind: "card", id });

describe("selectionOf", () => {
  it("is nothing, one card, or one note", () => {
    expect(selectionOf([], isPerson)).toBeNull();
    expect(selectionOf(["ann"], isPerson)).toEqual(card("ann"));
    expect(selectionOf([stickyKey("s1")], isPerson)).toEqual({ kind: "sticky", id: "s1" });
  });

  it("makes two people a pair, to see how they're related", () => {
    expect(selectionOf(["ann", "tom"], isPerson)).toEqual({ kind: "pair", ids: ["ann", "tom"] });
  });

  it("makes anything else several a group, without repeats", () => {
    expect(selectionOf(["ann", "census"], isPerson)).toEqual({ kind: "group", ids: ["ann", "census"] });
    expect(selectionOf(["ann", "tom", "ruth", "tom"], isPerson)).toEqual({ kind: "group", ids: ["ann", "tom", "ruth"] });
    expect(selectionOf(["ann", stickyKey("s1")], isPerson)).toEqual({ kind: "group", ids: ["ann", "sticky:s1"] });
  });
});

describe("afterClick", () => {
  it("selects just the clicked card without a modifier key", () => {
    expect(afterClick({ kind: "group", ids: ["ann", "census", "tom"] }, card("ruth"), false, isPerson)).toEqual(card("ruth"));
  });

  it("adds a card with a modifier key, and takes it out when clicked again", () => {
    const two = afterClick(card("census"), card("ann"), true, isPerson);
    expect(two).toEqual({ kind: "group", ids: ["census", "ann"] });
    const three = afterClick(two, card("tom"), true, isPerson);
    expect(three).toEqual({ kind: "group", ids: ["census", "ann", "tom"] });
    // Taking the census out leaves two people: how they're related.
    expect(afterClick(three, card("census"), true, isPerson)).toEqual({ kind: "pair", ids: ["ann", "tom"] });
    expect(afterClick(card("ann"), card("ann"), true, isPerson)).toBeNull();
  });

  it("keeps Ctrl+click on a second person meaning how they're related", () => {
    expect(afterClick(card("ann"), card("tom"), true, isPerson)).toEqual({ kind: "pair", ids: ["ann", "tom"] });
  });

  it("adds sticky notes too, and leaves yarn clicks alone", () => {
    expect(afterClick(card("ann"), { kind: "sticky", id: "s1" }, true, isPerson)).toEqual({ kind: "group", ids: ["ann", "sticky:s1"] });
    expect(afterClick(card("ann"), { kind: "yarn", id: "y1" }, true, isPerson)).toEqual({ kind: "yarn", id: "y1" });
  });
});

describe("selectedKeys", () => {
  it("lists the position keys of any selection", () => {
    expect(selectedKeys(null)).toEqual([]);
    expect(selectedKeys({ kind: "yarn", id: "y" })).toEqual([]);
    expect(selectedKeys({ kind: "sticky", id: "s1" })).toEqual(["sticky:s1"]);
    expect(selectedKeys({ kind: "pair", ids: ["ann", "tom"] })).toEqual(["ann", "tom"]);
  });
});
