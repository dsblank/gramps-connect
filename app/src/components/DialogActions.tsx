import type { ReactNode } from "react";
import { Group } from "@mantine/core";

/** An editor dialog's Cancel/Save row. It stays at the bottom of the dialog
 * while a long form (a Person's Details, say) scrolls under it, so Save is
 * always in view. */
export function DialogActions({ children }: { children: ReactNode }) {
  return (
    <Group
      justify="flex-end"
      py="xs"
      style={{
        position: "sticky",
        bottom: 0,
        zIndex: 1,
        background: "var(--mantine-color-body)",
        borderTop: "1px solid var(--mantine-color-default-border)",
      }}
    >
      {children}
    </Group>
  );
}
