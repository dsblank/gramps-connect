// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { FAMILY_VIEW, PERSON_VIEW } from "../../../store/views";

vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true, getTreeId: () => null, getCurrentUsername: () => null }));
const api = vi.hoisted(() => ({ calls: [] as { url: string; method: string; body: any }[] }));
vi.mock("../../../store/apiFetch", () => ({
  apiFetch: async (url: string, init: RequestInit = {}) => {
    api.calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes("/types/default/")) return Response.json({ attribute_types: ["Unknown", "Caste"] });
    // Already used in this tree, under both names.
    if (url.includes("/types/custom/")) return Response.json({ person_attribute_types: ["_FSFTID", "FamilySearch ID"] });
    if (init.method === "PUT") return Response.json([]);
    return Response.json({ handle: "P1", attribute_list: [] });
  },
}));

import { AttributesSection } from "../sections/AttributesSection";

const LINK = { _class: "Attribute", type: "_FSFTID", value: "KWCX-1AB", private: false };
const detail = (attribute_list: unknown[] = []) => ({ handle: "P1", attribute_list }) as unknown as ObjectDetail;

describe("FamilySearch ID, as an attribute type", () => {
  beforeEach(() => { api.calls = []; });

  it("is offered once for a person, and stored as _FSFTID", async () => {
    const user = userEvent.setup();
    const onRefetch = vi.fn();
    renderWithProviders(<AttributesSection type="person" view={PERSON_VIEW} detail={detail()} onNavigate={vi.fn()} onRefetch={onRefetch} />);
    await user.click(screen.getByRole("button", { name: "Add attribute" }));
    const type = await screen.findByRole("textbox", { name: "Type" });
    await user.click(type);
    await screen.findByText("FamilySearch ID");
    expect(screen.getAllByText("FamilySearch ID")).toHaveLength(1);
    expect(screen.queryByText("_FSFTID")).toBeNull();
    await user.click(screen.getByText("FamilySearch ID"));
    expect(type).toHaveValue("FamilySearch ID");

    // Other people's IDs aren't looked up to suggest.
    await user.type(screen.getByRole("textbox", { name: "Value" }), "KWCX-1AB{Enter}");
    await waitFor(() => expect(onRefetch).toHaveBeenCalledOnce());
    expect(api.calls.some((c) => c.url.includes("/query/"))).toBe(false);
    expect(api.calls.find((c) => c.method === "PUT")!.body.attribute_list).toEqual([LINK]);
  });

  it("isn't offered for a family", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AttributesSection type="family" view={FAMILY_VIEW} detail={detail()} onNavigate={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add attribute" }));
    await user.click(await screen.findByRole("textbox", { name: "Type" }));
    await screen.findByText("Caste");
    expect(screen.queryByText("FamilySearch ID")).toBeNull();
  });

  it("is what the person's page calls it", () => {
    renderWithProviders(<AttributesSection type="person" view={PERSON_VIEW} detail={detail([LINK])} onNavigate={vi.fn()} />);
    expect(screen.getByText("FamilySearch ID:")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove FamilySearch ID" })).toBeInTheDocument();
  });

  it("has a button to the profile, in a new tab, only when the value is an ID", () => {
    const other = { ...LINK, type: "Caste", value: "AAAA-AAA" };
    const bad = { ...LINK, value: "not yet found" };
    renderWithProviders(<AttributesSection type="person" view={PERSON_VIEW} detail={detail([LINK, other, bad])} onNavigate={vi.fn()} />);
    const links = screen.getAllByRole("link") as HTMLAnchorElement[];
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Open in FamilySearch");
    expect(screen.getByText("KWCX-1AB")).toBeInTheDocument();
    expect(links[0].href).toBe("https://www.familysearch.org/tree/person/details/KWCX-1AB");
    expect(links[0].target).toBe("_blank");
    expect(screen.getByText("not yet found")).toBeInTheDocument();
  });
});
