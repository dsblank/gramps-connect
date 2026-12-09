// @vitest-environment jsdom
import { useMemo } from "react";
import { describe, expect, it, vi } from "vitest";
import { Tree, useTree, type TreeNodeData } from "@mantine/core";
import { act, renderWithProviders, screen } from "../../testUtils/renderWithProviders";
import { useExpandedValues } from "../browse/useExpandedValues";

// Past this many renders the Tree is dropped, so a render loop ends (and
// the test fails) instead of hanging the run.
const CAP = 200;
let renders = 0;
let controller: ReturnType<typeof useTree> | null = null;

/** As PlacesTree: only open rows have their children built. */
function OpenRowsTree() {
  renders++;
  const tree = useTree({ initialExpandedState: { "/": true } });
  controller = tree;
  const expanded = useExpandedValues(tree);
  const data = useMemo((): TreeNodeData[] => {
    const open = new Set(expanded);
    return [{
      value: "/",
      label: "Places",
      children: open.has("/")
        ? [{ value: "/a", label: "A", children: open.has("/a") ? [{ value: "/a/b", label: "B" }] : undefined }]
        : undefined,
    }];
  }, [expanded]);
  return renders > CAP ? null : <Tree data={data} tree={tree} />;
}

describe("useExpandedValues", () => {
  it("lets a Tree build only open rows without a render loop", () => {
    renders = 0;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithProviders(<OpenRowsTree />);
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.queryByText("B")).toBeNull();

    act(() => controller!.expand("/a"));
    expect(screen.getByText("B")).toBeTruthy();

    expect(renders).toBeLessThan(20);
    expect(errors.mock.calls.filter((c) => String(c[0]).includes("Maximum update"))).toEqual([]);
    errors.mockRestore();
  });
});
