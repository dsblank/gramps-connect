import { Badge, Group, Loader, SegmentedControl, Text, Tooltip } from "@mantine/core";
import { formatHash, type VisualKey } from "../../hash";
import type { ResolvedScope } from "../../store/visualScope";
import { t } from "../../i18n/i18n";

/** Filter down to the subject's own records, or draw the whole tree with
 * them picked out. Which one a visual opens in depends on the subject type
 * -- see each view's DEFAULT_MODE -- because for some pairings a filtered
 * plot is a single mark, which says nothing without its surroundings. */
export type ScopeMode = "only" | "context";

interface ScopeChipProps {
  visual: VisualKey;
  scope: ResolvedScope | null;
  loading: boolean;
  /** Set when a subject is routed but couldn't be resolved -- a stale link,
   * or a cache that hasn't filled far enough to hold that record yet. */
  unresolved: boolean;
  mode: ScopeMode;
  onModeChange: (mode: ScopeMode) => void;
  /** How many of the plotted rows the scope actually matched, for the
   * count on the chip -- the visual knows this, the scope doesn't (a scope
   * names events that may be undated, or places without coordinates). */
  matched: number;
  /** What `matched` counts, singular: "event", "place". */
  noun: string;
  /** MapView only: whether the subject's own marker is the one currently
   * selected (detail card open, overlay drawn). Omitted by every other
   * visual, where the chip's label is inert text -- a scope there doesn't
   * correspond to one drawn mark that can be toggled on and off. */
  active?: boolean;
  /** MapView only: clicking the label (not the ✕, not the mode toggle)
   * re-selects the subject's own marker, or deselects it if already
   * selected. Answers "I clicked empty map and lost the overlay" without
   * a dedicated new control -- the chip already names the record, so it's
   * also where getting back to it belongs. */
  onToggleActive?: () => void;
}

/** The "showing one record's slice of the tree" indicator, in the visual's
 * header next to its title.
 *
 * Dismissing it navigates rather than clearing local state -- the scope
 * lives in the route (see hash.ts's VisualSubject), so ✕ is a link back to
 * the unscoped page and Back returns to the scoped one, which is what the
 * browser's own controls already led the user to expect. The mode toggle,
 * by contrast, is deliberately *not* routed: it's a way of looking at the
 * scope rather than part of what's being looked at, the same call the
 * search and category filters here already make. */
export function ScopeChip({
  visual, scope, loading, unresolved, mode, onModeChange, matched, noun, active, onToggleActive,
}: ScopeChipProps) {
  if (loading) {
    return (
      <Group gap={6} wrap="nowrap">
        <Loader size="xs" />
        <Text size="xs" c="dimmed">{t("Loading this record…")}</Text>
      </Group>
    );
  }

  if (unresolved) {
    return (
      <Tooltip
        label={t("This record isn't in this device's cache — it may have been deleted, or the cache is still filling.")}
        withArrow
        multiline
        w={260}
      >
        <Badge size="sm" variant="light" color="yellow" style={{ textTransform: "none" }}>
          {t("Record not found — showing the whole tree")}
        </Badge>
      </Tooltip>
    );
  }

  if (!scope) return null;

  const empty = matched === 0;
  return (
    <Group gap="xs" wrap="nowrap">
      <Badge
        size="sm"
        variant={active ? "filled" : "light"}
        color={empty ? "yellow" : "blue"}
        style={{ textTransform: "none", maxWidth: 320 }}
        rightSection={
          <Tooltip label={t("Show the whole tree")} withArrow>
            {/* An anchor, not a button: this is a navigation, and making it
                a real link means middle-click and copy-link behave. */}
            <a
              href={formatHash({ viewKey: visual })}
              aria-label={t("Show the whole tree")}
              style={{ color: "inherit", textDecoration: "none", paddingLeft: 4 }}
            >
              ✕
            </a>
          </Tooltip>
        }
      >
        {onToggleActive ? (
          <Tooltip
            label={active ? t("Hide this place's details and overlays") : t("Show this place's details and overlays")}
            withArrow
          >
            <button
              type="button"
              onClick={onToggleActive}
              style={{
                all: "unset", cursor: "pointer", font: "inherit", color: "inherit",
              }}
            >
              {scope.label}
            </button>
          </Tooltip>
        ) : scope.label}
      </Badge>
      {/* Shown even when the scope matched nothing. The empty scope used to
          drop this control and fall back to the whole tree, which left the
          user looking at a plot they hadn't asked for and no way back to the
          one they had -- the count on the chip was the only sign anything had
          happened. Now "only" means only, empty or not; the plot says so (see
          NoMatches), and this stays put so switching to context and the ✕ are
          both still one click away. */}
      <SegmentedControl
        size="xs"
        value={mode}
        onChange={(value) => onModeChange(value as ScopeMode)}
        data={[
          { value: "only", label: empty ? t("Only these") : t("Only these {count}").replace("{count}", matched.toLocaleString()) },
          { value: "context", label: t("In context") },
        ]}
        aria-label={noun === "place" ? t("Show only this record's places, or highlight them in the whole tree") : t("Show only this record's events, or highlight them in the whole tree")}
      />
      {/* Context mode plots the whole tree by design, so nothing on screen
          would otherwise say the scope came up empty. In "only" mode the
          plot itself says it, at more length than would fit here. */}
      {empty && mode === "context" && (
        <Text size="xs" c="dimmed">
          {noun === "place" ? t("no places here for this record") : t("no events here for this record")}
        </Text>
      )}
    </Group>
  );
}
