// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { makeDate } from "@gramps-connect/gramps-date";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";

const PARTNER = { handle: "W", gender: 0, primary_name: { first_name: "Susanna", surname_list: [{ surname: "Coffman", primary: true }] }, event_ref_list: [] };
const fetchObjects = vi.hoisted(() => vi.fn());
const fetchTranslations = vi.hoisted(() => vi.fn());
vi.mock("../../../auth/auth", async (original) => ({ ...(await original<object>()), getToken: async () => "token" }));
vi.mock("../../../store/objectsByHandle", () => ({ fetchObjectsByHandle: fetchObjects }));
vi.mock("../../../store/translationsApi", () => ({ fetchTranslations }));

import { setLanguage } from "../../../i18n/i18n";
import type { ObjectDetail } from "../../../store/objectDetail";
import { hebrewPrefixed, LifeInBrief } from "../LifeInBrief";

const DETAIL = {
  handle: "P", gender: 1, birth_ref_index: 0, death_ref_index: -1,
  primary_name: { first_name: "Frederick", surname_list: [{ surname: "Scott", primary: true }] },
  event_ref_list: [{ ref: "b", role: "Primary" }],
  extended: {
    events: [{ handle: "b", type: "Birth", date: makeDate({ start: [27, 5, 1811] }), place: "PL" }],
    families: [{ handle: "F", type: "Married", father_handle: "P", mother_handle: "W", event_ref_list: [], child_ref_list: [{ ref: "a" }, { ref: "c" }] }],
    parent_families: [],
  },
  profile: { events: [{ place: "Butler, Pennsylvania, United States", place_name: "Butler" }] },
} as unknown as ObjectDetail;

describe("LifeInBrief", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    fetchObjects.mockImplementation(async (_token: string, type: string) => new Map(type === "person" ? [["W", PARTNER]] : []));
    fetchTranslations.mockResolvedValue({});
  });

  it("reads as a paragraph whose people, places, dates and children are links", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const { container } = renderWithProviders(<LifeInBrief detail={DETAIL} onNavigate={onNavigate} />);
    expect(await screen.findByText("About Frederick")).toBeInTheDocument();
    expect(container).toHaveTextContent(/Frederick Scott was born on .*1811.* in Butler\. He married Susanna Coffman\. 2 children are recorded\./);
    expect(screen.getByRole("button", { name: "Butler" })).toHaveAttribute("title", "Butler, Pennsylvania, United States");
    for (const name of [/1811/, "Butler", "Susanna Coffman", "2 children are recorded."]) await user.click(screen.getByRole("button", { name }));
    expect(onNavigate.mock.calls).toEqual([["event", "b"], ["place", "PL"], ["person", "W"], ["family", "F"]]);
  });

  it("lists homes with the years they were recorded", async () => {
    const events = [
      { handle: "d", type: "Death" },
      { handle: "r1", type: "Residence", date: makeDate({ start: [0, 0, 1860] }), place: "A" },
      { handle: "r2", type: "Census", date: makeDate({ start: [1, 6, 1870] }), place: "A" },
      { handle: "r3", type: "Residence", place: "B" },
    ];
    const detail = {
      ...DETAIL, birth_ref_index: -1, death_ref_index: 0,
      event_ref_list: events.map((e) => ({ ref: e.handle, role: "Primary" })),
      extended: { events, families: [], parent_families: [] },
      profile: { events: [{}, { place_name: "Johnson Township" }, { place_name: "Johnson Township" }, { place_name: "Clinton" }] },
    } as unknown as ObjectDetail;
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const { container } = renderWithProviders(<LifeInBrief detail={detail} onNavigate={onNavigate} />);
    await waitFor(() => expect(container).toHaveTextContent("He lived in Johnson Township (1860, 1870) and Clinton."));
    await user.click(screen.getByRole("button", { name: "1870" }));
    expect(onNavigate).toHaveBeenCalledWith("event", "r2");
  });

  it("holds its place while it loads, and gives it up if it can't", async () => {
    let refuse = (_: Error) => {};
    fetchObjects.mockImplementation(() => new Promise((_, reject) => { refuse = reject; }));
    const { container } = renderWithProviders(<LifeInBrief detail={DETAIL} onNavigate={vi.fn()} />);
    expect(container.querySelector("[aria-busy]")).not.toBeNull();
    await waitFor(() => expect(fetchObjects).toHaveBeenCalled());
    refuse(new Error("no"));
    await waitFor(() => expect(screen.queryByText("About Frederick")).toBeNull());
  });

  it("holds no place for someone with nothing to tell", () => {
    renderWithProviders(<LifeInBrief detail={{ ...DETAIL, extended: {} }} onNavigate={vi.fn()} />);
    expect(screen.queryByText("About Frederick")).toBeNull();
  });

  it("goes by the translation's word order, and leaves out what has none", async () => {
    fetchTranslations.mockImplementation(async (strings: string[]) =>
      strings.includes("He married %(spouse)s%(endnotes)s.") ? { "He married %(spouse)s%(endnotes)s.": "Er heiratete %(spouse)s%(endnotes)s." } : {});
    await setLanguage("de");
    try {
      const { container } = renderWithProviders(<LifeInBrief detail={DETAIL} onNavigate={vi.fn()} />);
      await waitFor(() => expect(container).toHaveTextContent("Er heiratete Susanna Coffman."));
      expect(container).not.toHaveTextContent(/was born|recorded/);
    } finally {
      await setLanguage("en");
    }
  });

  it("writes Hebrew dates and places as Gramps does after a prefix", () => {
    expect(hebrewPrefixed("1811")).toBe("־1811");
    expect(hebrewPrefixed("הרצליה")).toBe("רצליה");
  });
});
