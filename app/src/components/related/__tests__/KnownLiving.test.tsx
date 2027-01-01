// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true, getTreeId: () => null, getCurrentUsername: () => null }));
const date = (year: number, modifier = 0) => ({ modifier, quality: 0, calendar: 0, dateval: [0, 0, year, false], text: "", sortval: 2415021 + Math.round((year - 1900) * 365.2425), newyear: 0 });
vi.mock("../../../store/objectsByHandle", () => ({
  fetchObjectsByHandle: async (_token: string, _type: string, handles: string[]) => {
    const child = (handle: string, birth: string) => ({ handle, primary_name: { first_name: "Tom", surname_list: [] }, event_ref_list: [{ ref: birth }], birth_ref_index: 0, death_ref_index: -1 });
    const all: Record<string, object> = {
      C: { handle: "C", page: "p. 4", date: date(1923), source_handle: "S" },
      D: { handle: "D", page: "p. 9", date: date(1920), source_handle: "S" },
      S: { handle: "S", title: "The Gazette" },
      tom: child("tom", "b"), b: { handle: "b", type: "Birth", date: date(1900) },
      vague: child("vague", "b2"), b2: { handle: "b2", type: "Birth", date: date(1900, 3) },
    };
    return new Map(handles.filter((h) => all[h]).map((h) => [h, all[h]]));
  },
}));

import { withEstimates } from "../../../store/lifeEstimate/attributes";
import type { ObjectDetail } from "../../../store/objectDetail";
import { KnownLiving, knownLiving, LivingConflict, livingConflict } from "../sections/KnownLiving";

const row = (handle: string, type: string, when: unknown) => ({ ref: { ref: handle }, target: { handle, type, date: when } });
function living(why: string, day = 2415021, rows: ReturnType<typeof row>[] = [], death = -1) {
  const detail = { handle: "p", attribute_list: withEstimates([], [{ name: "death_est_min", value: String(day), hidden: false, why }]), event_ref_list: rows.map((r) => r.ref), birth_ref_index: -1, death_ref_index: death };
  return knownLiving(detail as unknown as ObjectDetail, rows);
}
const show = (why: string, day?: number) => renderWithProviders(<div data-testid="line"><KnownLiving living={living(why, day)!} onNavigate={vi.fn()} /></div>);
const settle = () => new Promise((done) => setTimeout(done, 20));

describe("LivingConflict", () => {
  const conflict = (living: string, rows: ReturnType<typeof row>[] = []) =>
    livingConflict({ attribute_list: withEstimates([], [{ name: "death_est_conflict", value: `deceased; Citation D | ${living}`, hidden: false }]), event_ref_list: rows.map((r) => r.ref), death_ref_index: rows.length ? 0 : -1 } as unknown as ObjectDetail, rows);
  it("names both sides", async () => {
    renderWithProviders(<div data-testid="line"><LivingConflict conflict={conflict("alive; Citation C")!} onNavigate={vi.fn()} /></div>);
    await screen.findByRole("button", { name: "The Gazette, p. 9" });
    expect(screen.getByTestId("line").textContent).toBe("Sources disagree: deceased by 1920 (The Gazette, p. 9), but living 1923 (The Gazette, p. 4)");
  });
  it("is left out when one can't be seen, or their death is dated", async () => {
    renderWithProviders(<div data-testid="line"><LivingConflict conflict={conflict("alive; Citation gone")!} onNavigate={vi.fn()} /></div>);
    await settle();
    expect(screen.getByTestId("line").textContent).toBe("");
    expect(conflict("alive; Citation C", [row("d", "Death", date(1950))])).toBeNull();
  });
});

describe("KnownLiving", () => {
  it("names the citation and its date", async () => {
    show("alive; Citation C");
    await screen.findByRole("button", { name: "The Gazette, p. 4" });
    expect(screen.getByTestId("line").textContent).toBe("Known to be living: 1923 (The Gazette, p. 4)");
  });
  it("goes by a child's recorded birth, but not an uncertain one", async () => {
    // A father: nine months before.
    show("child's birth; Person tom", 2415021 - 280);
    await screen.findByRole("button", { name: /Tom/ });
    expect(screen.getByTestId("line").textContent).toMatch(/^Known to be living: 1899 \(birth of .*Tom\)$/);
  });
  it("leaves out an uncertain birth", async () => {
    show("child's birth; Person vague");
    await settle();
    expect(screen.getByTestId("line").textContent).toBe("");
  });
  it("is only for someone without a dated death or burial", () => {
    const why = "alive; Citation C";
    expect(living(why, 2415021, [row("d", "Death", date(1950))], 0)).toBeNull();
    expect(living(why, 2415021, [row("u", "Burial", date(1950))])).toBeNull();
    expect(living(why, 2415021, [row("m", "Marriage", date(1910)), row("d", "Death", null)], 1)).toMatchObject({ index: 1 });
    expect(living(why, 2415021, [row("m", "Marriage", date(1910))])).toMatchObject({ index: 1 });
  });
  it("leaves out what's only worked out, and their own events", () => {
    expect(living("lifespan")).toBeNull();
    expect(living("event; Event e")).toBeNull();
  });
});
