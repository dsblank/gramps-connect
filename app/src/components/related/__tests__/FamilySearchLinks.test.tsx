// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";

const server = vi.hoisted(() => ({ person: {} as Record<string, unknown> }));
vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => true }));
vi.mock("../../../store/objectsApi", () => ({ fetchPlainObject: async () => server.person }));

import { FamilySearchLinks } from "../FamilySearchLinks";
import { publishTreeChange } from "../../../store/treeChangeBus";

const link = { _class: "Attribute", type: "_FSFTID", value: "KWCX-1AB", private: false };
const person = (attribute_list: unknown[] = []) =>
  ({ _class: "Person", handle: "P1", attribute_list }) as unknown as ObjectDetail;
const href = (name: RegExp) => (screen.getByRole("link", { name }) as HTMLAnchorElement).href;

describe("FamilySearchLinks", () => {
  it("links to the profile, its sources and the tree", () => {
    renderWithProviders(<FamilySearchLinks detail={person([link])} follow />);
    expect(screen.getByText("FamilySearch profile KWCX-1AB")).toBeTruthy();
    expect(href(/^Profile/)).toBe("https://www.familysearch.org/tree/person/details/KWCX-1AB");
    expect(href(/^Sources/)).toBe("https://www.familysearch.org/tree/person/sources/KWCX-1AB");
    expect(href(/^Family Tree/)).toBe("https://www.familysearch.org/tree/pedigree/portrait/KWCX-1AB");
  });

  it("appears once the attribute is added, and goes when it's removed", async () => {
    const changed = async (next: unknown[]) => {
      server.person = person(next) as unknown as Record<string, unknown>;
      await act(async () => publishTreeChange({ table: "person", op: "UPDATE", handle: "P1", changedBy: null }));
    };
    renderWithProviders(<FamilySearchLinks detail={person()} follow />);
    expect(screen.queryByText(/FamilySearch/)).toBeNull();
    await changed([link]);
    expect(await screen.findByText("FamilySearch profile KWCX-1AB")).toBeTruthy();
    await changed([]);
    expect(screen.queryByText(/FamilySearch/)).toBeNull();
  });
});
