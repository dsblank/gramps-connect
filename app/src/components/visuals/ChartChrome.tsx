// The parts every chart under Graphs shares, so a new chart gets the same
// arrangement as the others without copying it by hand:
//  - ChartStatus: the bar under the chart. How to use it on the left, in
//    grey; the chart's own settings on the right, ending with Export image.
//  - ChartDetailsCard: what a click on a box, wedge or card shows. A card
//    in the chart's bottom-left corner with the record's name and a close
//    button; the chart fills in the rest (secondary buttons that change the
//    chart, then one filled button that leaves it).
import type { ReactNode } from "react";
import { CloseButton, Group, Paper, ScrollArea, Stack, Text } from "@mantine/core";

export function ChartStatus({ hint, above, children }: {
  /** How to use the chart: "drag to pan · scroll to zoom · …". */
  hint: ReactNode;
  /** Shown over the bar: a color legend, a filter's note. */
  above?: ReactNode;
  /** The chart's settings, ending with its DownloadImageButton. */
  children?: ReactNode;
}) {
  const bar = (
    <Group justify="space-between" wrap="wrap" gap="xs">
      <Text size="xs" c="dimmed">{hint}</Text>
      {children && <Group gap="sm" wrap="nowrap">{children}</Group>}
    </Group>
  );
  return above ? <Stack gap={6}>{above}{bar}</Stack> : bar;
}

export function ChartDetailsCard({ title, closeLabel, onClose, children }: {
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Paper
      withBorder
      shadow="md"
      p="sm"
      // Bottom-left, clear of the status bar and of anything a pointer
      // might reach for at the right; scrolls when it holds a lot.
      style={{ position: "absolute", left: 12, bottom: 42, width: 280, zIndex: 3, maxHeight: "calc(100% - 54px)", display: "flex", flexDirection: "column" }}
    >
      <Group justify="space-between" wrap="nowrap" gap="xs" mb={4} align="flex-start">
        <Text size="sm" fw={600} lineClamp={2}>{title}</Text>
        <CloseButton size="sm" onClick={onClose} aria-label={closeLabel} />
      </Group>
      <ScrollArea.Autosize style={{ minHeight: 0 }} type="auto" offsetScrollbars>
        {children}
      </ScrollArea.Autosize>
    </Paper>
  );
}
