// @vitest-environment jsdom
import { describe, expect, it, vi, beforeAll } from "vitest";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import { FamilyGraphView, type FamilyGraphViewProps } from "../FamilyGraphView";
import { buildDescendantTree, buildFamilyClusterTree, type TreePersonRaw } from "../../../store/treeData";

beforeAll(() => {
  // jsdom has neither; the graph only uses them to measure connector lines.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

const family = { handle: "F1", father_handle: "P", mother_handle: "M", child_ref_list: [{ ref: "C", frel: "Birth", mrel: "Birth" }] };
const father: TreePersonRaw = {
  handle: "P", gramps_id: "I1", gender: 1,
  profile: { name_given: "Paul", name_surname: "Smith" },
  extended: { families: [family] },
};
const mother: TreePersonRaw = {
  handle: "M", gramps_id: "I2", gender: 0,
  profile: { name_given: "Jane", name_surname: "Brown" },
  extended: { families: [family] },
};
const child: TreePersonRaw = {
  handle: "C", gramps_id: "I3", gender: 1,
  profile: { name_given: "Carl", name_surname: "Smith" },
  extended: { primary_parent_family: { father_handle: "P", mother_handle: "M" }, parent_families: [family] },
};

function props(data: TreePersonRaw[], overrides: Partial<FamilyGraphViewProps> = {}): FamilyGraphViewProps {
  return {
    ancestorCluster: buildFamilyClusterTree(data, "P", new Set()),
    descendantTree: buildDescendantTree(data, "P", 1, new Set(), new Set(), "note"),
    rootHandle: "P",
    token: null,
    selectedHandle: null,
    onSelectPerson: () => {},
    onExpandUp: () => {},
    onExpandDown: () => {},
    expandedUpKeys: new Set(),
    expandingUpKeys: new Set(),
    expandingDownKeys: new Set(),
    expandedDownKeys: new Set(),
    onCollapseUp: () => {},
    onCollapseDown: () => {},
    spouseClustersByHandle: new Map(),
    getPerson: (h) => data.find((p) => p.handle === h),
    compact: true,
    personColoring: null,
    ...overrides,
  };
}

describe("FamilyGraphView", () => {
  it("names the children's other parent on their box when that parent has no card", () => {
    renderWithProviders(<FamilyGraphView {...props([father, mother, child])} />);
    expect(screen.getByText("with")).toBeTruthy();
    expect(screen.getByText("Jane Brown")).toBeTruthy();
  });

  it("fades cards and the other parent's name by who was alive", () => {
    const looks = new Map([["P", "alive"], ["M", "maybe"], ["C", "not"]] as const);
    const { container } = renderWithProviders(<FamilyGraphView {...props([father, mother, child], { aliveLooks: looks })} />);
    const veil = (handle: string) =>
      [...container.querySelectorAll<HTMLElement>(`[data-person-handle="${handle}"] > div`)].find((el) => el.style.opacity)?.style.opacity;
    expect(veil("P")).toBeUndefined();
    expect(Number(veil("C"))).toBeGreaterThan(0.5);
    expect(screen.getByText("with").parentElement!.style.opacity).toBe("0.5");
  });

  it("shows no caption while the other parent isn't loaded", () => {
    renderWithProviders(<FamilyGraphView {...props([father, child])} />);
    expect(screen.queryByText("with")).toBeNull();
  });

  it("reports a selected person who isn't drawn, and not one who is", () => {
    const data = [father, mother, child];
    const hidden = vi.fn();
    const { unmount } = renderWithProviders(
      <FamilyGraphView {...props(data, { selectedHandle: "C", onSelectedHidden: hidden })} />,
    );
    expect(hidden).not.toHaveBeenCalled();
    unmount();
    renderWithProviders(<FamilyGraphView {...props(data, { selectedHandle: "SOMEONE-ELSE", onSelectedHidden: hidden })} />);
    expect(hidden).toHaveBeenCalled();
  });

  it("notes a child listed in a second family of the same parent instead of drawing them twice", () => {
    const f2 = { handle: "F2", father_handle: "P", mother_handle: "W2", child_ref_list: [{ ref: "C", frel: "Birth", mrel: "Stepchild" }] };
    const p2: TreePersonRaw = { ...father, extended: { families: [family, f2] } };
    const w2: TreePersonRaw = { handle: "W2", gramps_id: "I4", gender: 0, profile: { name_given: "Ann", name_surname: "Gray" }, extended: { families: [f2] } };
    renderWithProviders(<FamilyGraphView {...props([p2, mother, w2, child])} />);
    expect(screen.getAllByText("Carl Smith")).toHaveLength(2); // one card, one note
    expect(screen.getByText(/Also listed here \(Stepchild\):/)).toBeTruthy();
    expect(document.querySelectorAll('[data-person-handle="C"]')).toHaveLength(1);
  });

  it("doesn't add a second card for a spouse who is already on the chart", () => {
    // Rooted on the child, parents expanded: both P and M have cards.
    // "Show spouses" on P would add M again.
    const data = [father, mother, child];
    const expandedUp = new Set(["fc:P:M"]);
    const spouseCluster = buildFamilyClusterTree(data, "M", expandedUp, "spouse:P:M")!;
    renderWithProviders(<FamilyGraphView {...props(data, {
      ancestorCluster: buildFamilyClusterTree(data, "C", expandedUp),
      descendantTree: null,
      rootHandle: "C",
      spouseClustersByHandle: new Map([["P", [spouseCluster]]]),
    })} />);
    expect(document.querySelectorAll('[data-person-handle="M"]')).toHaveLength(1);
  });
});
