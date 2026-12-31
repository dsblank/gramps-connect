import { Anchor, Group, Text, Badge } from "@mantine/core";
import { useViewStore } from "../hooks/useViewStore";
import { getViewStore } from "../store/registry";
import type { ViewSnapshot } from "../store/viewStore";
import { PROJECT_HOME_URL } from "../config";
import { t, N_ } from "../i18n/i18n";
import { HelpTranslateToggle } from "./HelpTranslate";
import { VIEWS, type ViewConfig } from "../store/views";
import type { LiveSyncStatus } from "../hooks/useLiveSync";

interface StatusBarProps {
  /** Null on a page with no ViewStore of its own -- Home (see hash.ts's
   * isStorelessKey) -- where there's no per-view load progress to report,
   * just the live-sync badge. */
  view: ViewConfig | null;
  liveSyncStatus: LiveSyncStatus;
  /** At the end of a narrow window's page, free to take a second line,
   * rather than docked at a fixed height. */
  flow?: boolean;
}

const LIVE_SYNC_COLOR: Record<LiveSyncStatus, string> = {
  connected: "green",
  connecting: "yellow",
  disconnected: "red",
};

/** Whole texts, not "live sync:" plus a word, so each language can order
 * and inflect them its own way. */
const LIVE_SYNC_TEXT: Record<LiveSyncStatus, string> = {
  connected: N_("live sync: connected"),
  connecting: N_("live sync: connecting"),
  disconnected: N_("live sync: disconnected"),
};

/** "loaded x / y" while rows are still arriving; once the whole list is
 * in, "showing x / TOTAL" -- the rows in the (possibly filtered) list out
 * of the tree's whole count (viewStore.wholeTreeTotal; left off only for
 * the moment a list filtered from its first load waits on that count). */
function listCountText(key: ViewConfig["key"], snapshot: ViewSnapshot): string {
  const { loadedCount, totalCount, status } = snapshot;
  if (status === "loading" && totalCount === 0) return t("loading…");
  // A list that loads on demand isn't on its way to all of them.
  if (loadedCount < totalCount && !getViewStore(key).loadsOnDemand()) {
    return t("loaded {loaded} / {total}")
      .replace("{loaded}", loadedCount.toLocaleString())
      .replace("{total}", totalCount.toLocaleString());
  }
  if (status !== "ready") return "";
  const filtered = snapshot.whereExpr !== null || snapshot.pickerExpr !== null;
  if (!filtered && totalCount === 0) return "";
  const treeTotal = getViewStore(key).wholeTreeTotal();
  if (treeTotal === null) return t("showing {count}").replace("{count}", totalCount.toLocaleString());
  return t("showing {count} / {total}")
    .replace("{count}", totalCount.toLocaleString())
    .replace("{total}", treeTotal.toLocaleString());
}

export function StatusBar({ view, liveSyncStatus, flow = false }: StatusBarProps) {
  // The hook can't be called conditionally -- read some view's snapshot
  // unconditionally and simply don't render it below when there's no real
  // `view` to attribute it to.
  const snapshot = useViewStore((view ?? VIEWS[0]).key);
  const countText = view ? listCountText(view.key, snapshot) : "";

  return (
    <Group
      h={flow ? undefined : "100%"}
      px="md"
      py={flow ? 8 : 0}
      gap={flow ? 4 : "md"}
      justify="space-between"
      wrap={flow ? "wrap" : "nowrap"}
    >
      <Group gap="md" wrap="nowrap">
        {view && (
          <Text size="xs" c="dimmed">
            {countText}
          </Text>
        )}
        {view && snapshot.status === "error" && (
          <Text size="xs" c="red">{snapshot.error}</Text>
        )}
      </Group>
      <Group gap={flow ? "4px 16px" : "md"} wrap={flow ? "wrap" : "nowrap"}>
        {/* The product's name, which the top bar leaves to the tree's. */}
        <Anchor href={PROJECT_HOME_URL} target="_blank" rel="noopener" size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
          {t("Gramps Connect")}
        </Anchor>
        {/* No manual "clear cache" escape hatch alongside this: a stale
            OPFS cache is now detected and dropped on load (see
            store/cacheMeta.ts), so there's nothing left for the button to
            fix that a reload doesn't already do. */}
        <HelpTranslateToggle />
        <Badge size="sm" variant="dot" style={{ flex: "none" }} color={LIVE_SYNC_COLOR[liveSyncStatus]}>
          {t(LIVE_SYNC_TEXT[liveSyncStatus])}
        </Badge>
      </Group>
    </Group>
  );
}
