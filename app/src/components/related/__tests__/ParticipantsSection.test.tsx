// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { EVENT_VIEW } from "../../../store/views";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => false }));

import { ParticipantsSection } from "../sections/ParticipantsSection";

type Attr = [type: string, value: string, isPrivate?: boolean];
interface Part { handle: string; role?: string; attrs?: Attr[] }

const ref = (event: string, { role = "Primary", attrs = [] }: Omit<Part, "handle">) => ({
  ref: event, role, attribute_list: attrs.map(([type, value, isPrivate]) => ({ type, value, private: !!isPrivate })),
});

/** An event as the server sends it: names and roles in the profile, whole
 * records among the backlinks. */
function census(people: Part[], families: Part[] = []): ObjectDetail {
  const records = new Map<string, { handle: string; event_ref_list: unknown[] }>();
  for (const p of people) {
    // Another event first, whose attributes aren't this one's.
    const record = records.get(p.handle) ?? { handle: p.handle, event_ref_list: [ref("OTHER", { attrs: [["Age", "99"]] })] };
    record.event_ref_list.push(ref("E1", p));
    records.set(p.handle, record);
  }
  return {
    handle: "E1",
    extended: {
      backlinks: { person: [...records.values()], family: families.map((f) => ({ handle: f.handle, event_ref_list: [ref("E1", f)] })) },
    },
    profile: {
      participants: {
        people: people.map((p) => ({ role: p.role ?? "Primary", person: { handle: p.handle, name_display: p.handle } })),
        families: families.map((f) => ({ role: f.role ?? "Family", family: { handle: f.handle, father: { name_display: "Tom" }, mother: { name_display: "Ann" } } })),
      },
    },
  } as unknown as ObjectDetail;
}

function show(detail: ObjectDetail) {
  return renderWithProviders(<ParticipantsSection type="event" view={EVENT_VIEW} detail={detail} onNavigate={vi.fn()} />);
}

// Without the section's own toggle.
const names = () => screen.getAllByRole("button").filter((b) => !b.hasAttribute("aria-expanded")).map((b) => b.textContent);

describe("ParticipantsSection", () => {
  it("shows each participant's attributes for this event, and nothing for one without", () => {
    show(census([{ handle: "Mary", attrs: [["Age", "34"], ["Occupation", "Dressmaker"], ["Notes", " "]] }, { handle: "John" }]));
    expect(screen.getByText("Age: 34 · Occupation: Dressmaker")).toBeInTheDocument();
    expect(screen.getAllByText(/Age/)).toHaveLength(1);
  });

  it("marks a private attribute", () => {
    show(census([{ handle: "Mary", attrs: [["Age", "34", true], ["Occupation", "Dressmaker"]] }]));
    expect(screen.getByText("Age: 34 🔒 · Occupation: Dressmaker")).toBeInTheDocument();
  });

  it("shows a family's attributes", () => {
    show(census([], [{ handle: "F1", attrs: [["Groom Age", "25"]] }]));
    expect(screen.getByText("Groom Age: 25")).toBeInTheDocument();
  });

  it("lists people in the form's order, by number, without showing it", () => {
    show(census([
      { handle: "Tenth", attrs: [["Order", "10", true]] },
      { handle: "Added" },
      { handle: "Second", attrs: [["Reihenfolge", "2", true]] },
      { handle: "First", attrs: [["Order", "1", true], ["Age", "40"]] },
    ]));
    expect(names()).toEqual(["First", "Second", "Tenth", "Added"]);
    expect(screen.queryByText(/Order|Reihenfolge/)).toBeNull();
    expect(screen.getByText("Age: 40")).toBeInTheDocument();
  });

  it("keeps each role together, since a form numbers them separately", () => {
    show(census([
      { handle: "B", attrs: [["Order", "2"]] },
      { handle: "Witness 1", role: "Witness", attrs: [["Order", "1"]] },
      { handle: "A", attrs: [["Order", "1"]] },
    ]));
    expect(names()).toEqual(["A", "B", "Witness 1"]);
  });

  it("leaves the order alone without a form, and shows an Order that isn't a number", () => {
    show(census([{ handle: "Zoe", attrs: [["Order", "Benedictine"]] }, { handle: "Witness", role: "Witness" }, { handle: "Adam" }]));
    expect(names()).toEqual(["Zoe", "Witness", "Adam"]);
    expect(screen.getByText("Order: Benedictine")).toBeInTheDocument();
  });

  it("leaves off the usual role when the server has translated it", () => {
    const detail = census([{ handle: "Mary" }, { handle: "John", role: "Witness" }]);
    const people = (detail.profile as { participants: { people: { role: string }[] } }).participants.people;
    people[0].role = "Primär";
    people[1].role = "Zeuge";
    show(detail);
    expect(screen.queryByText("Primär")).toBeNull();
    expect(screen.getByText("Witness")).toBeInTheDocument();
  });

  it("gives someone in the event twice the attributes of each part", () => {
    show(census([{ handle: "Mary", attrs: [["Age", "34"]] }, { handle: "Mary", role: "Informant", attrs: [["Signature", "Her mark"]] }]));
    const [age, signature] = [screen.getByText("Age: 34"), screen.getByText("Signature: Her mark")];
    expect(age.compareDocumentPosition(signature) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
