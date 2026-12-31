// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { makeDate } from "@gramps-connect/gramps-date";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";

const fetchObjects = vi.hoisted(() => vi.fn());
vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "token" }));
vi.mock("../../../store/objectsByHandle", () => ({ fetchObjectsByHandle: fetchObjects }));

import type { ObjectDetail } from "../../../store/objectDetail";
import { FamilyInBrief } from "../LifeInBrief";

const day = (y: number, m = 0, d = 0) => makeDate({ start: [d, m, y] });
const someone = (handle: string, first: string, surname: string, gender: number, own: string[]) => ({
  handle, gender, primary_name: { first_name: first, surname_list: [{ surname, primary: true }] },
  event_ref_list: own.map((ref) => ({ ref, role: "Primary" })), birth_ref_index: 0, death_ref_index: own.length > 1 ? 1 : -1,
});
const STORED: Record<string, Record<string, { handle: string }>> = {
  person: { FA: someone("FA", "Frederick", "Scott", 1, ["fb", "fd"]), MO: someone("MO", "Susanna", "Coffman", 0, ["mb", "md"]) },
  event: Object.fromEntries([
    { handle: "fb", type: "Birth", date: day(1811, 5, 27) }, { handle: "fd", type: "Death", date: day(1877, 8, 29) },
    { handle: "mb", type: "Birth", date: day(1818, 12, 1) }, { handle: "md", type: "Death", date: day(1890) },
    { handle: "cb", type: "Birth", date: day(1847, 3, 4) },
  ].map((e) => [e.handle, e])),
};
const DETAIL = {
  handle: "F", type: "Married", father_handle: "FA", mother_handle: "MO",
  event_ref_list: [{ ref: "w" }], child_ref_list: [{ ref: "c" }],
  extended: {
    events: [{ handle: "w", type: "Marriage", date: day(1846, 2, 26), place: "PL" }],
    children: [someone("c", "Anna", "Scott", 0, ["cb"])],
  },
  profile: { events: [{ place: "Clinton, Ohio, United States", place_name: "Clinton" }] },
} as unknown as ObjectDetail;

describe("FamilyInBrief", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    fetchObjects.mockReset().mockImplementation(async (_token: string, type: string, handles: string[]) =>
      new Map(handles.flatMap((h) => (STORED[type][h] ? [[h, STORED[type][h]]] : []))));
  });

  it("reads as a paragraph whose people, dates and places are links", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const { container } = renderWithProviders(<FamilyInBrief detail={DETAIL} onNavigate={onNavigate} />);
    expect(await screen.findByText("About Frederick and Susanna")).toBeInTheDocument();
    expect(container).toHaveTextContent(/Frederick Scott and Susanna Coffman were married on .*1846.* in Clinton\. He was 34 and she was 27\. One child is recorded: Anna \(1847\)\. They were married for 31 years, until his death in 1877\./);
    for (const name of ["Susanna Coffman", "Clinton", "Anna", "1847", "1877"]) await user.click(screen.getByRole("button", { name }));
    expect(onNavigate.mock.calls).toEqual([["person", "MO"], ["place", "PL"], ["person", "c"], ["event", "cb"], ["event", "fd"]]);
  });

  it("holds its place while it loads, and gives it up when a parent can't be seen", async () => {
    fetchObjects.mockImplementation(async (_token: string, type: string) => new Map(type === "person" ? [["FA", STORED.person.FA]] : []));
    const { container } = renderWithProviders(<FamilyInBrief detail={DETAIL} onNavigate={vi.fn()} />);
    expect(container.querySelector("[aria-busy]")).not.toBeNull();
    await waitFor(() => expect(container.querySelector("[aria-busy]")).toBeNull());
    expect(container).not.toHaveTextContent(/About|married/);
  });

  it("asks for nothing with only one parent recorded", async () => {
    const { container } = renderWithProviders(<FamilyInBrief detail={{ ...DETAIL, mother_handle: null }} onNavigate={vi.fn()} />);
    expect(container.querySelector("[aria-busy]")).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchObjects).not.toHaveBeenCalled();
  });
});
