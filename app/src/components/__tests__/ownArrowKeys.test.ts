// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ownsArrowKeys } from "../ownArrowKeys";

describe("ownsArrowKeys", () => {
  it("is true inside a marked area or a dialog, false elsewhere", () => {
    document.body.innerHTML = `
      <div id="list"><span id="row"></span></div>
      <div data-own-arrow-keys><svg><g id="drawing"></g></svg></div>
      <div role="dialog"><p id="window"></p></div>`;
    expect(ownsArrowKeys(document.getElementById("row"))).toBe(false);
    expect(ownsArrowKeys(document.getElementById("drawing"))).toBe(true);
    expect(ownsArrowKeys(document.getElementById("window"))).toBe(true);
    expect(ownsArrowKeys(document.body)).toBe(false);
    expect(ownsArrowKeys(null)).toBe(false);
  });
});
