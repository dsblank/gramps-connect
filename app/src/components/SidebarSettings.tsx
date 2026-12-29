// Preferences > General's "Sidebar": drag the left-hand rail's icons into
// the order you want and untick the ones you don't use. Saved in this
// browser as you go (store/sidebarLayout.ts), for every tree; Home always
// stays first.
import { useSyncExternalStore } from "react";
import { Button, Checkbox, Group, Image, Paper, Stack, Text } from "@mantine/core";
import { SortableList } from "./SortableList";
import { sidebarViews } from "./Sidebar";
import {
  DEFAULT_SIDEBAR_LAYOUT,
  isDefaultOrder,
  loadSidebarLayout,
  saveSidebarLayout,
  subscribeSidebarLayout,
} from "../store/sidebarLayout";
import { useViewMode, viewLabel } from "../store/viewMode";
import { t } from "../i18n/i18n";

export function SidebarSettings() {
  useViewMode();
  const layout = useSyncExternalStore(subscribeSidebarLayout, loadSidebarLayout);
  const views = sidebarViews(layout);
  const keys = views.map((v) => v.key);
  const changed = layout.hidden.length > 0 || !isDefaultOrder(sidebarViews(DEFAULT_SIDEBAR_LAYOUT).map((v) => v.key), layout);

  function move(from: number, to: number) {
    const next = [...keys];
    const [key] = next.splice(from, 1);
    next.splice(to, 0, key);
    saveSidebarLayout({ ...layout, order: next });
  }

  function setShown(key: string, shown: boolean) {
    const hidden = layout.hidden.filter((k) => k !== key);
    if (!shown) hidden.push(key);
    saveSidebarLayout({ ...layout, hidden });
  }

  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>{t("Sidebar")}</Text>
      <Text size="xs" c="dimmed">
        {t("Drag the icons down the left side into the order you want, and untick the ones you don't use. Home always stays at the top.")}
      </Text>
      <Paper withBorder p={4} maw={360} mt={4}>
        <SortableList
          keys={keys}
          onMove={move}
          renderItem={(i, grip) => {
            const view = views[i];
            const shown = !layout.hidden.includes(view.key);
            return (
              <Group gap="xs" wrap="nowrap" px={4}>
                {grip}
                <Checkbox
                  size="xs"
                  checked={shown}
                  onChange={(e) => setShown(view.key, e.currentTarget.checked)}
                  aria-label={t("Show {name}").replace("{name}", t(viewLabel(view)))}
                />
                <Image src={view.icon} alt="" w={20} h={20} style={{ opacity: shown ? 1 : 0.4 }} />
                <Text size="sm" c={shown ? undefined : "dimmed"}>{t(viewLabel(view))}</Text>
              </Group>
            );
          }}
        />
      </Paper>
      {changed && (
        <Group mt={4}>
          <Button variant="default" size="xs" onClick={() => saveSidebarLayout(DEFAULT_SIDEBAR_LAYOUT)}>
            {t("Reset sidebar")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}
