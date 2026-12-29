import { useSyncExternalStore } from "react";
import { Divider, ScrollArea, Stack, Text, Tooltip, UnstyledButton, Image } from "@mantine/core";
import { HOME_KEY } from "../hash";
import { VIEWS, type ViewConfig } from "../store/views";
import { isGuest } from "../auth/auth";
import { inViewMode, useViewMode, viewLabel } from "../store/viewMode";
import { isDefaultOrder, loadSidebarLayout, orderedKeys, subscribeSidebarLayout, type SidebarLayout } from "../store/sidebarLayout";
import iconHome from "../assets/icons/gramps-home.svg";
import classes from "./Sidebar.module.css";
import { t } from "../i18n/i18n";

interface SidebarProps {
  activeKey: string;
  onSelect: (key: string) => void;
}

/** The views the rail can show this user, in the order they've chosen
 * (Preferences > General > Sidebar), hidden ones included. Guests can't be
 * messaged and can't message anyone (see auth.ts's isGuest() and
 * knownUsers.ts), so Discussions isn't offered to them at all. */
export function sidebarViews(layout: SidebarLayout): ViewConfig[] {
  const available = inViewMode(isGuest() ? VIEWS.filter((view) => view.key !== "topics") : VIEWS);
  const byKey = new Map(available.map((v) => [v.key, v]));
  return orderedKeys(available.map((v) => v.key), layout).map((k) => byKey.get(k)!);
}

function RailButton({ label, icon, active, onClick }: { label: string; icon: string; active: boolean; onClick: () => void }) {
  // Viewer mode's few icons have their names under them.
  const named = useViewMode() === "simple";
  return (
    <Tooltip label={label} position="right" withArrow openDelay={300} disabled={named}>
      <UnstyledButton
        className={classes.item}
        style={named ? { width: 76, height: 64 } : undefined}
        data-active={active || undefined}
        onClick={onClick}
        aria-label={label}
        aria-current={active}
      >
        <Stack gap={2} align="center">
          <Image src={icon} alt="" w={32} h={32} />
          {named && <Text size="xs" lh={1.1}>{label}</Text>}
        </Stack>
      </UnstyledButton>
    </Tooltip>
  );
}

/** Icon-only rail, one gramps-*.svg per object type -- modeled on the
 * category rail down the left edge of the Gramps desktop client. Each user
 * can reorder and hide its icons (store/sidebarLayout.ts).
 *
 * Home stays put above the rest; the others scroll within themselves
 * rather than running off the bottom of the window: AppShell.Navbar is a
 * fixed-height flex column (viewport minus the header and, when docked,
 * the footer), so `flex: 1` + `minHeight: 0` sizes the ScrollArea to
 * exactly the space left, and the icons that don't fit on a short window
 * become scrollable instead of hidden underneath the status bar. Overlay
 * scrollbar (Mantine's own, not a native one), so it costs the 68px rail
 * no width. */
export function Sidebar({ activeKey, onSelect }: SidebarProps) {
  useViewMode();
  const layout = useSyncExternalStore(subscribeSidebarLayout, loadSidebarLayout);
  const all = sidebarViews(layout);
  const views = all.filter((v) => !layout.hidden.includes(v.key));
  // The app's own group dividers (before Output) only mean something in the
  // app's own order.
  const dividers = isDefaultOrder(all.map((v) => v.key), layout);
  return (
    <>
      {/* Set off by its own divider: a dashboard overview isn't another
          data type alongside People/Events/..., it's the page this whole
          rail returns to -- so it doesn't scroll away with them either. */}
      <Stack gap={2} align="center" pt="sm">
        <RailButton label={t("Home")} icon={iconHome} active={activeKey === HOME_KEY} onClick={() => onSelect(HOME_KEY)} />
        <Divider my="xs" />
      </Stack>
      <ScrollArea type="auto" scrollbarSize={6} style={{ flex: 1, minHeight: 0 }}>
        <Stack gap={2} align="center" pb="sm">
          {views.map((view) => (
            <div key={view.key}>
              {dividers && view.sidebarSeparatorBefore && <Divider my="xs" />}
              <RailButton
                label={t(viewLabel(view))}
                icon={view.icon}
                active={view.key === activeKey}
                onClick={() => onSelect(view.key)}
              />
            </div>
          ))}
        </Stack>
      </ScrollArea>
    </>
  );
}
