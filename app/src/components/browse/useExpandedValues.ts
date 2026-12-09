// The open rows of a Mantine Tree (useTree), as a list that only changes
// when which rows are open changes.
//
// Mantine's Tree calls `tree.initialize(data)` whenever its `data` changes,
// and initialize always replaces `tree.expandedState` with a new object,
// even when no row opened or closed. So tree data built from
// `tree.expandedState` itself (as PlacesTree builds only open folders' rows)
// is rebuilt on every render, which runs initialize again: a render loop
// ("Maximum update depth exceeded"). Build from this list instead.
import { useMemo } from "react";
import type { UseTreeReturnType } from "@mantine/core";

export function useExpandedValues(tree: Pick<UseTreeReturnType, "expandedState">): string[] {
  const values = Object.entries(tree.expandedState).filter(([, on]) => on).map(([value]) => value).sort();
  const key = values.join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => values, [key]);
}
