// A switch and a slider for choosing some years, as the charts under Graphs
// have them: Places in time and "Show who was alive". ◀ and ▶ go to the
// previous and next year something changes, which the slider marks.
import { useState } from "react";
import { ActionIcon, Box, Group, RangeSlider, Switch, Text, Tooltip } from "@mantine/core";
import { t } from "../../i18n/i18n";

export type YearSpan = [number, number];

export const yearSpanText = ([from, to]: YearSpan) => (from === to ? String(from) : `${from}–${to}`);

export function YearSpanControl({ label, on, onToggle, span, onPick, onDrag, bounds, changes, previousLabel, nextLabel, offText }: {
  label: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  span: YearSpan;
  /** Years were chosen: the slider let go, or ◀ ▶. */
  onPick: (span: YearSpan) => void;
  /** The years under a slider still being dragged. */
  onDrag?: (span: YearSpan) => void;
  bounds: YearSpan;
  /** Years something changes, in order. */
  changes: readonly number[];
  previousLabel: string;
  nextLabel: string;
  /** What to say instead of the years while it's off; without this, only
   * the switch shows then. */
  offText?: string;
}) {
  const [drag, setDrag] = useState<YearSpan | null>(null);
  const shown = drag ?? span;
  const step = (dir: -1 | 1) => {
    const year = dir < 0 ? [...changes].reverse().find((y) => y < span[0]) : changes.find((y) => y > span[1]);
    if (year !== undefined) onPick([year, year]);
  };
  const toggle = <Switch size="xs" label={label} checked={on} onChange={(e) => onToggle(e.currentTarget.checked)} style={{ flex: "none" }} />;
  if (!on && offText === undefined) return toggle;
  return (
    <Group gap="md" wrap="nowrap" style={{ flex: "1 1 420px", minWidth: 0 }}>
      {toggle}
      <Tooltip label={previousLabel} withArrow>
        <ActionIcon variant="default" size="sm" onClick={() => step(-1)} aria-label={previousLabel}>◀</ActionIcon>
      </Tooltip>
      <Box style={{ flex: 1, minWidth: 100, opacity: on ? 1 : 0.5 }}>
        <RangeSlider
          size="xs"
          min={bounds[0]}
          max={bounds[1]}
          minRange={0}
          value={shown}
          onChange={(v) => {
            setDrag(v);
            onDrag?.(v);
          }}
          onChangeEnd={(v) => {
            setDrag(null);
            onPick(v);
          }}
          label={null}
          marks={changes.filter((y) => y >= bounds[0] && y <= bounds[1]).map((value) => ({ value }))}
          aria-label={t("Time span")}
        />
      </Box>
      <Tooltip label={nextLabel} withArrow>
        <ActionIcon variant="default" size="sm" onClick={() => step(1)} aria-label={nextLabel}>▶</ActionIcon>
      </Tooltip>
      <Text size="xs" fw={600} c={on ? undefined : "dimmed"} style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", minWidth: "6.5em" }}>
        {on ? yearSpanText(shown) : offText}
      </Text>
    </Group>
  );
}
