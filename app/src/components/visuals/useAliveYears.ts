// The "Show who was alive" choice in Graphs: the years picked, and how that
// makes everyone in the chart look (charts/aliveYears.ts).
import { useMemo, useState } from "react";
import { aliveDuring, aliveLegend, lifeBounds, lifeYears, yearsLived, type AliveLook } from "../../charts/aliveYears";
import type { LegendEntry } from "../../charts/personColors";
import { useDisplaySettings } from "../../store/displaySettings";
import { yesterday } from "../../store/lifeEstimate/facts";
import { useDisplayFormatVersion } from "../../store/placeIndex";
import type { TreePersonRaw } from "../../store/treeData";
import { yearSpanText, type YearSpan } from "./YearSpanControl";

export interface AliveYears {
  on: boolean;
  setOn: (on: boolean) => void;
  span: YearSpan;
  pick: (span: YearSpan) => void;
  bounds: YearSpan;
  /** Years someone in the chart was born or died. */
  changes: number[];
  /** Null while it's off. */
  looks: ReadonlyMap<string, AliveLook> | null;
  legend: LegendEntry[];
}

/** `people` is everyone in the chart. Until years are picked, they're the
 * ones `rootHandle` lived; a new root forgets the years picked. */
export function useAliveYears(people: readonly TreePersonRaw[], rootHandle: string | null): AliveYears {
  const [on, setOn] = useState(false);
  const [picked, pick] = useState<YearSpan | null>(null);
  const [pickedFor, setPickedFor] = useState(rootHandle);
  if (pickedFor !== rootHandle) {
    setPickedFor(rootHandle);
    pick(null);
  }
  const { maxAge } = useDisplaySettings().living;
  // Event dates may still be loading when the chart first shows.
  const datesVersion = useDisplayFormatVersion();
  const thisYear = new Date().getFullYear();

  const lives = useMemo(() => {
    const today = yesterday() + 1;
    return new Map(on ? people.map((p) => [p.handle, lifeBounds(p, maxAge, today)]) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, people, maxAge, datesVersion]);
  const { bounds, changes } = useMemo(() => {
    const firsts = [...lives.values()].flatMap((life) => yearsLived(life, thisYear)?.[0] ?? []);
    return {
      bounds: [firsts.length ? Math.min(...firsts) : thisYear - 200, thisYear] as YearSpan,
      changes: lifeYears(lives.values()),
    };
  }, [lives, thisYear]);

  const root = rootHandle ? lives.get(rootHandle) : undefined;
  const [from, to] = picked ?? (root && yearsLived(root, thisYear)) ?? [1900, 1900];
  const within = (year: number) => Math.max(bounds[0], Math.min(year, bounds[1]));
  const first = within(from);
  const last = within(to);

  const looks = useMemo(
    () => (on ? new Map([...lives].map(([handle, life]) => [handle, aliveDuring(life, first, last)])) : null),
    [on, lives, first, last],
  );
  const legend = useMemo(() => (looks ? aliveLegend(looks, yearSpanText([first, last])) : []), [looks, first, last]);
  return { on, setOn, span: [first, last], pick, bounds, changes, looks, legend };
}
