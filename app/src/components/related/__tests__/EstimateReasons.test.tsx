// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true, getTreeId: () => null, getCurrentUsername: () => null }));
const date = (year: number) => ({ modifier: 0, quality: 0, calendar: 0, dateval: [1, 1, year, false], text: "", sortval: 2400000, newyear: 0 });
vi.mock("../../../store/objectsByHandle", () => ({
  fetchObjectsByHandle: async (_token: string, _type: string, handles: string[]) => {
    const all: Record<string, object> = {
      anna: { handle: "anna", primary_name: { first_name: "Anna", surname_list: [] }, event_ref_list: [{ ref: "b" }, { ref: "d" }], birth_ref_index: 0, death_ref_index: 1 },
      b: { handle: "b", type: "Birth", date: date(1866) },
      d: { handle: "d", type: "Death", date: date(1899) },
    };
    return new Map(handles.filter((h) => all[h]).map((h) => [h, all[h]]));
  },
}));

import { withEstimates, type StoredEstimate } from "../../../store/lifeEstimate/attributes";
import type { ObjectDetail } from "../../../store/objectDetail";
import { EstimatedDate, placeEstimates } from "../sections/EstimatedDate";

const onNavigate = vi.fn();
function show(minWhy?: string, maxWhy?: string) {
  const list: StoredEstimate[] = [
    { name: "birth_est_min", value: "2409543", hidden: false, why: minWhy },
    { name: "birth_est_max", value: "2415020", hidden: false, why: maxWhy },
  ];
  const detail = { handle: "p", attribute_list: withEstimates([], list), event_ref_list: [], birth_ref_index: -1, death_ref_index: -1 } as unknown as ObjectDetail;
  renderWithProviders(<EstimatedDate {...placeEstimates(detail, [])[0]} onNavigate={onNavigate} />);
}

describe("EstimatedDate", () => {
  it("says what each year rests on, with the relative's own year for each", async () => {
    const user = userEvent.setup();
    show("mother's age; Person anna", "mother's death; Person anna");
    await user.click(screen.getByRole("button", { name: /Estimated birth/ }));
    const links = await screen.findAllByRole("button", { name: /Anna/, hidden: true });
    const lines = screen.getAllByRole("listitem", { hidden: true }).map((l) => l.textContent);
    expect(lines[0]).toMatch(/^Not before 1885: their mother's age \(.*Anna.*, born 1866\)$/);
    expect(lines[1]).toMatch(/^Not after 1899: when their mother died \(.*Anna.*, died 1899\)$/);
    await user.click(links[0]);
    expect(onNavigate).toHaveBeenCalledWith("person", "anna");
  });
  it("gives the reason without a name for a record that can't be seen", async () => {
    const user = userEvent.setup();
    show("sibling; Person gone", "lifespan");
    await user.click(screen.getByRole("button", { name: /Estimated birth/ }));
    expect(await screen.findByText(/the age of a brother or sister \(not available\)/)).toBeInTheDocument();
  });
  it("is plain text when no reasons were stored", () => {
    show();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/Estimated birth/)).toBeInTheDocument();
  });
});
