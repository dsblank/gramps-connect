import { describe, expect, it } from "vitest";
import { resizeGeometry } from "../FloatingWindow";

const start = { left: 400, top: 300, width: 500, height: 400 };

describe("resizeGeometry", () => {
  it("grows from the right and bottom without moving", () => {
    expect(resizeGeometry(start, { right: true, bottom: true }, 50, 30)).toEqual({ ...start, width: 550, height: 430 });
  });

  it("grows from the left and top, keeping the opposite edges put", () => {
    const g = resizeGeometry(start, { left: true, top: true }, -50, -30);
    expect(g).toEqual({ left: 350, top: 270, width: 550, height: 430 });
    expect(g.left + g.width).toBe(start.left + start.width);
    expect(g.top + g.height).toBe(start.top + start.height);
  });

  it("stops at the minimum size without sliding the window", () => {
    const g = resizeGeometry(start, { left: true }, 1000, 0);
    expect(g.width).toBe(320);
    expect(g.left + g.width).toBe(start.left + start.width);
  });

  it("never pulls the title bar above the top of the screen", () => {
    const g = resizeGeometry(start, { top: true }, 0, -1000);
    expect(g.top).toBe(8);
    expect(g.top + g.height).toBe(start.top + start.height);
  });
});
