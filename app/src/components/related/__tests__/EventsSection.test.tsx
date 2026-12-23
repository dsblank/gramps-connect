// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { PERSON_VIEW } from "../../../store/views";
import { STORAGE_KEYS } from "../../../store/storageKeys";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => false }));
const displayPlaceTitle = vi.hoisted(() => vi.fn((): string | null => null));
vi.mock("../../../store/placeIndex", async (original) => ({
  ...(await original<typeof import("../../../store/placeIndex")>()),
  displayPlaceTitle,
}));

import { EventsSection } from "../sections/EventsSection";

// Stored out of date order, so a place matched up after sorting would
// land on the wrong event.
const PERSON = {
  handle: "P1",
  event_ref_list: [{ ref: "E1", role: "Primary" }, { ref: "E2", role: "Primary" }, { ref: "E3", role: "Primary" }],
  extended: {
    events: [
      { handle: "E1", type: "Residence", description: "Boarder", place: "PL1", date: { sortval: 300 } },
      { handle: "E2", type: "Census", description: "", place: "PL2", date: { sortval: 200 } },
      { handle: "E3", type: "Birth", description: "", place: "", date: { sortval: 100 } },
    ],
  },
  profile: { events: [{ place: "Rhyl, Wales" }, { place: "Chester, England" }, { place: "" }] },
} as unknown as ObjectDetail;

function show(detail = PERSON) {
  return renderWithProviders(<EventsSection type="person" view={PERSON_VIEW} detail={detail} onNavigate={vi.fn()} />);
}

beforeEach(() => {
  localStorage.clear();
  displayPlaceTitle.mockReset().mockReturnValue(null);
});

describe("EventsSection", () => {
  it("shows each event's description and place under it, in date order", () => {
    show();
    const order = [/^Birth/, /^Census/, "Chester, England", /^Residence/, "Boarder · Rhyl, Wales"].map((text) => screen.getByText(text));
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("titles the place as the display settings say, as of the event's date", () => {
    displayPlaceTitle.mockReturnValue("Rhyl");
    show();
    expect(screen.getByText("Boarder · Rhyl")).toBeInTheDocument();
    expect(displayPlaceTitle).toHaveBeenCalledWith("PL1", { sortval: 300 });
  });

  it("starts open, and remembers being closed", async () => {
    const user = userEvent.setup();
    const { unmount } = show();
    const heading = () => screen.getByRole("button", { name: /Events/ });
    expect(heading()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("· 3")).toBeInTheDocument();

    await user.click(heading());
    expect(screen.queryByText(/^Residence/)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.eventsSectionOpen)).toBe("0");

    unmount();
    show();
    expect(heading()).toHaveAttribute("aria-expanded", "false");
  });
});
