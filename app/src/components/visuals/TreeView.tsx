import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Checkbox, Group, Loader, SegmentedControl, Select, Stack, Switch, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { getToken } from "../../auth/auth";
import { formatHash, type VisualSubject } from "../../hash";
import { pickerResultLabel } from "../RefPickerField";
import { RecordPicker } from "../RecordPicker";
import type { QueryItem } from "../../store/api";
import {
  buildAncestorTree, buildDescendantTree, buildFamilyClusterTree, computeSpouseHandles, ensureClusterLoaded,
  fetchBatchExpansion, fetchPeopleByHandles, fetchPersonExpansion, fetchTreeData, mergeTreeData,
  parentPairKey, resolveTreeRoot,
  type FamilyClusterNode, type TreeNode, type TreePersonRaw, type TreeRoot,
} from "../../store/treeData";
import { isManualExpandEnabled, setManualExpandEnabled } from "../../store/treeExpandPreference";
import { PERSON_VIEW } from "../../store/views";
import { ChartDetailsCard, ChartStatus } from "./ChartChrome";
import { DownloadImageButton } from "./DownloadImageButton";
import { snapshotHtmlChart } from "../../store/chartExport/htmlToSvg";
import { FamilyGraphView } from "./FamilyGraphView";
import { FanChart, type FanChartHandle } from "./FanChart";
import {
  DEATH_COLORS, GEN_FILLS, trimTreeToDepth, treeMaxDepth, type FanColorScheme, type FanDirection,
} from "../../charts/fanChart";
import { countDescendants, foldRepeatedPeople } from "../../charts/fanDescendants";
import { findPalette, ORIGINAL_PALETTE_ID, palettesFor, type FanPalette, type PaletteScheme } from "../../charts/fanPalettes";
import { TreeChart, type TreeChartHandle } from "./TreeChart";
import { ChartLegend } from "./ChartLegend";
import { useAliveYears } from "./useAliveYears";
import { YearSpanControl } from "./YearSpanControl";
import { ChartGoqlInput } from "./ChartGoqlInput";
import { fetchMatchingHandles, loadChartFilters, type ChartFilter } from "../../store/chartFilters";
import { loadChartColorPreference, saveChartColorPreference } from "../../store/chartColorPreference";
import { attributeTypesIn, buildAttributeColoring, buildFilterColoring, buildTagColoring, type TagInfo } from "../../charts/personColors";
import { fetchAllTags } from "../../store/tagList";
import { VisualFrame } from "./VisualFrame";
import { relationshipChartElement, RelationshipGraph, useRelationshipPair } from "./RelationshipGraph";
import { usePeople } from "../../pyodidePoc/RelationshipChart";
import { t } from "../../i18n/i18n";
import { lifeEventDate } from "../../store/lifeEventDates";
import { useDisplayFormatVersion } from "../../store/placeIndex";

// Small on purpose: auto-expand-on-reveal (TreeChart.tsx's own
// IntersectionObserver) grows the tree to fill whatever's visible anyway, so
// the *initial* fetch should stay cheap rather than front-loading
// generations nobody's looked at yet.
const BASE_ANC = 3;
const BASE_DESC = 2;
// Fan mode's own initial depth -- deliberately its own constant rather than
// reusing BASE_ANC: it has no auto-expand-on-reveal to lean on (there's no
// IntersectionObserver for a fan's curved wedges) and no incremental
// per-node cost the way a box tree's dozens of boxes-with-thumbnails does,
// so it can afford to open deeper up front. "+ Increase depth" (below) is
// still there for whatever a tree runs past this.
const FAN_BASE_ANC = 6;
// The descendants fan opens shallower: large families fill the circle fast.
const FAN_BASE_DESC = 3;
// "Decrease depth" (below) never goes below this -- a lone root disc with
// no parents at all reads as a broken fan rather than a legitimately
// zoomed-out one, so this keeps at least one generation on screen.
const MIN_FAN_DISPLAY_DEPTH = 1;

// Manual is the default and currently the only mode a user can reach --
// this just hides the "Manual expand only" toggle itself (store/
// treeExpandPreference.ts already defaults to manual either way) since
// manual is the preferred mode for now. Flip to re-show it.
const SHOW_MANUAL_EXPAND_TOGGLE = false;

const FAN_COLOR_SCHEMES = ["gen", "death", "tag", "attribute", "filter"] as const;
const TREE_COLOR_SCHEMES = ["gender", "tag", "attribute", "filter"] as const;
const FAMILY_COLOR_SCHEMES = ["none", "tag", "attribute", "filter"] as const;
type TreeColorScheme = (typeof TREE_COLOR_SCHEMES)[number];
type FamilyColorScheme = (typeof FAMILY_COLOR_SCHEMES)[number];

/** `value` if it's one of `allowed`, else `fallback` -- for a remembered
 * choice from an older version, or edited by hand. */
function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}
/** "Color: Filter"'s choice for a typed GOQL query rather than a saved
 * filter. Saved filter ids are generated, so this can't clash. */
const GOQL_FILTER_ID = "__goql__";

/** A palette's colors as a thin strip, so the list can be compared by eye. */
function PaletteStrip({ colors }: { colors: readonly string[] }) {
  return (
    <Group gap={0} wrap="nowrap" style={{ borderRadius: 2, overflow: "hidden", flexShrink: 0 }}>
      {colors.map((c, i) => (
        <div key={i} style={{ width: Math.max(4, Math.round(48 / colors.length)), height: 12, background: c }} />
      ))}
    </Group>
  );
}

/** The fan chart's "Palette:" choice for Color: Generation or Age at death
 * (charts/fanPalettes.ts, issue #63). "Original" shows `originalColors`,
 * the scheme's own colors from fanChart.ts. */
function PaletteSelect({ scheme, value, onChange, originalColors }: {
  scheme: PaletteScheme;
  value: string;
  onChange: (id: string) => void;
  originalColors: readonly string[];
}) {
  const options = palettesFor(scheme);
  const colorsOf = (id: string) => findPalette(id, scheme)?.colors ?? originalColors;
  return (
    <Select
      size="xs"
      w={190}
      allowDeselect={false}
      value={findPalette(value, scheme)?.id ?? ORIGINAL_PALETTE_ID}
      onChange={(v) => v && onChange(v)}
      data={[
        { value: ORIGINAL_PALETTE_ID, label: t("Original") },
        ...options.map((pal) => ({ value: pal.id, label: t(pal.label) })),
      ]}
      leftSection={<PaletteStrip colors={colorsOf(value)} />}
      leftSectionWidth={60}
      renderOption={({ option }) => (
        <Group gap="xs" wrap="nowrap">
          <PaletteStrip colors={colorsOf(option.value)} />
          {option.label}
        </Group>
      )}
      comboboxProps={{ withinPortal: true }}
      aria-label={t("Palette")}
    />
  );
}

/** View > Tree, and the "Tree" button on a Person or Family's own page
 * (RelatedPanel's VisualButtons.tsx). Unlike Map/Timeline this always needs
 * a root to mean anything -- there's no "whole tree" default -- so with no
 * subject it offers a person picker instead, and picking one turns straight
 * into a normal scoped route the same way every other pick-to-navigate flow
 * here works. A family's root is its father, else its mother (see
 * resolveTreeRoot), but it opens on the Generations chart with that
 * parent's spouses already shown, so both parents are there.
 *
 * Clicking a box *selects* it into a PersonCard rather than navigating --
 * the same positional rule Map/Timeline follow (clicking in the plot
 * previews, clicking in the preview commits), and for the same reason: a
 * click is one pixel-precise gesture doing double duty as "tell me about
 * this" for a glance and "take me there" for a commit would make the more
 * common one (skimming the tree) accidentally leave it constantly. */
/** Every node across the whole tree with real further ancestors not yet
 * fetched (TreeNode.hasMore) -- fan mode's own "Increase depth" button
 * fires an expand for all of these at once, rather than a marker per
 * branch. A person can appear more than once (pedigree collapse), so this
 * doesn't dedupe by handle -- each occurrence is its own branch label and
 * needs its own `expandedAncestor` entry to stay expanded. */
function collectBoundaryNodes(node: TreeNode, acc: { label: string; handle: string }[]) {
  if (node.hasMore && node.id && node.person) acc.push({ label: node.id, handle: node.person.handle });
  node.children?.forEach((child) => collectBoundaryNodes(child, acc));
}

export function TreeView({ subject }: { subject: VisualSubject | null }) {
  const [root, setRoot] = useState<TreeRoot | null>(null);
  const [rootLoading, setRootLoading] = useState(false);

  const [data, setData] = useState<TreePersonRaw[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kept for TreeChart's thumbnail URLs (personThumbnailUrl's `jwt` query
  // param) -- the same token the data fetch below already has to resolve,
  // just not thrown away afterward.
  const [token, setToken] = useState<string | null>(null);

  const [selectedHandle, setSelectedHandle] = useState<string | null>(null);

  // Which chart style is showing -- deliberately *not* reset by the
  // subject-change effect below (unlike selection/expansion state), so
  // re-rooting (Make root, or picking a new person) stays in whichever
  // style the user was already looking at. The exception is a family
  // subject, which always opens on "family" (Generations).
  const [chartStyle, setChartStyle] = useState<"box" | "fan" | "family" | "relationship">("box");
  // Relationship mode's two people: the Home person and the root until
  // others are picked (RelationshipGraph.tsx).
  const relationshipPair = useRelationshipPair(root?.handle ?? null);
  const relationshipRef = useRef<HTMLDivElement>(null);
  const relationshipPeople = usePeople(
    chartStyle === "relationship" ? [relationshipPair.first, relationshipPair.second].filter((h): h is string => !!h) : [],
  );
  // Fan mode's own "Show lifespan" toggle -- each wedge's own radius
  // becomes that person's actual birth/death year on a shared calendar
  // axis (fanChart.ts's own nodeRadii) instead of a fixed per-generation
  // width.
  const [sizeByLifespan, setSizeByLifespan] = useState(false);
  // Fan mode's "Flip labels" toggle -- turns text that would read upside
  // down a half-turn (fanChart.ts's own FanChartOptions.flipLabels).
  const [fanFlipLabels, setFanFlipLabels] = useState(true);
  // How many generations of the (possibly much deeper) fetched `fanTree`
  // to actually render -- "+"/"− Increase/Decrease depth" (status bar,
  // below) move this independently of what's been fetched, so decreasing
  // never discards data: a later increase just re-reveals it, no re-fetch,
  // same as box mode's own collapse/expand. Reset to FAN_BASE_ANC alongside
  // every other per-root state below.
  const [fanAncestorDepth, setFanAncestorDepth] = useState(FAN_BASE_ANC);
  const [fanDescendantDepth, setFanDescendantDepth] = useState(FAN_BASE_DESC);
  // Which way the fan runs. Like chartStyle, kept when the root changes.
  const [fanDirection, setFanDirection] = useState<FanDirection>("ancestors");
  const [fanDisplayDepth, setFanDisplayDepth] = fanDirection === "ancestors"
    ? [fanAncestorDepth, setFanAncestorDepth]
    : [fanDescendantDepth, setFanDescendantDepth];
  const fanExpandDirection = fanDirection === "ancestors" ? "ancestor" : "descendant";
  const fanChartRef = useRef<FanChartHandle>(null);
  const treeChartRef = useRef<TreeChartHandle>(null);
  const familyGraphRef = useRef<HTMLDivElement>(null);
  // Fan mode's own wedge-color scheme: generation, age at death, or a
  // person coloring (tag/attribute/filter, charts/personColors.ts).
  // The Color choices below start from what was picked last time
  // (store/chartColorPreference.ts) and are saved whenever they change.
  const [savedColors] = useState(loadChartColorPreference);
  const [colorScheme, setColorScheme] = useState<FanColorScheme>(() =>
    oneOf(savedColors.fan, FAN_COLOR_SCHEMES, "gen"));
  // Tree mode's own color setting: the accent bar on each box shows gender
  // by default, or a tag/attribute color (charts/personColors.ts).
  const [treeColorScheme, setTreeColorScheme] = useState<TreeColorScheme>(() =>
    oneOf(savedColors.tree, TREE_COLOR_SCHEMES, "gender"));
  // Generations mode's own: "none" (its cards have no colored bar by
  // default) or a person coloring shown as a bar on each card's left edge.
  const [familyColorScheme, setFamilyColorScheme] = useState<FamilyColorScheme>(() =>
    oneOf(savedColors.family, FAMILY_COLOR_SCHEMES, "none"));
  // "Color: Filter" (every chart): the tree's saved Person filters, loaded
  // the first time it's picked; which one (or GOQL_FILTER_ID for a typed
  // query); the typed query once applied; and the last answer from the
  // server, kept with the expression it answered so a stale one isn't
  // shown for a different filter.
  const [chartFilters, setChartFilters] = useState<ChartFilter[] | null>(null);
  const [colorFilterId, setColorFilterId] = useState<string | null>(savedColors.filterId);
  const [colorGoql, setColorGoql] = useState(savedColors.goql);
  const [filterMatches, setFilterMatches] = useState<{ expr: string; label: string; matched: Set<string> } | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [filterLoading, setFilterLoading] = useState(false);
  // "Color by attribute"'s chosen type, shared by every chart; null (or a
  // type no longer in the chart) means the most common one present.
  const [colorAttributeType, setColorAttributeType] = useState<string | null>(savedColors.attributeType);
  // Fan mode's "Palette:" for Generation and for Age at death, each its own
  // (charts/fanPalettes.ts); "original" keeps that scheme's usual colors.
  const [genPalette, setGenPalette] = useState(savedColors.genPalette);
  const [deathPalette, setDeathPalette] = useState(savedColors.deathPalette);
  useEffect(() => {
    saveChartColorPreference({
      fan: colorScheme, tree: treeColorScheme, family: familyColorScheme,
      attributeType: colorAttributeType, filterId: colorFilterId, goql: colorGoql,
      genPalette, deathPalette,
    });
  }, [colorScheme, treeColorScheme, familyColorScheme, colorAttributeType, colorFilterId, colorGoql, genPalette, deathPalette]);
  const fanPalette: FanPalette | null =
    colorScheme === "gen" ? findPalette(genPalette, "gen")
    : colorScheme === "death" ? findPalette(deathPalette, "death")
    : null;
  // The tree's tags, fetched the first time "Color by tag" is picked.
  const [tags, setTags] = useState<Map<string, TagInfo> | null>(null);
  // Generations mode's own "Compact" toggle -- same spot/style as fan
  // mode's "Show lifespan" checkbox above. Drops each card's avatar,
  // shows dates beside the name instead of below it, and lists a sibling
  // group vertically instead of side by side (FamilyGraphView.tsx).
  const [familyCompact, setFamilyCompact] = useState(true);

  // See store/treeExpandPreference.ts -- persisted across sessions, not
  // reset on a new root/subject the way selection/expansion state below is,
  // since it's a standing preference about how this view behaves, not
  // something scoped to what's currently open.
  const [manualExpandOnly, setManualExpandOnly] = useState(isManualExpandEnabled);

  // Per-node lazy-expand state: which branch labels (buildAncestorTree's own
  // "pf"/"pfm"-style ids) have been expanded past BASE_ANC/BASE_DESC, and
  // which `${direction}:${handle}` fetches are in flight (mirrored into
  // state so TreeChart can show a loading marker) versus already resolved
  // (a ref -- guards re-entry/re-fetch only, never needs to trigger a
  // render itself).
  const [expandedAncestor, setExpandedAncestor] = useState<Set<string>>(new Set());
  const [expandedDescendant, setExpandedDescendant] = useState<Set<string>>(new Set());
  // The reverse of the above: labels forced back to a "+" by the
  // "−" markers on the box chart (collapseNode below), overriding even
  // base-depth auto-expansion -- see treeData.ts's ancestorNode/
  // descendantNode. A later re-expand of that exact label (click or
  // auto-reveal) wins over a stale collapse, so these never need to be
  // cleared from here -- only added.
  const [collapsedAncestor, setCollapsedAncestor] = useState<Set<string>>(new Set());
  const [collapsedDescendant, setCollapsedDescendant] = useState<Set<string>>(new Set());
  const [expandingKeys, setExpandingKeys] = useState<Set<string>>(new Set());
  const fetchedExpansionsRef = useRef<Set<string>>(new Set());
  const expandingRef = useRef<Set<string>>(new Set());

  // The Family graph's own "expand up" state: keys are
  // `${clusterLabel}:${siblingHandle}` (see buildFamilyClusterTree). Once a
  // key is in `expandedFamilyUp` it's permanently revealed -- there's no
  // collapse for this graph in v1, matching its "always growing" framing.
  const [expandedFamilyUp, setExpandedFamilyUp] = useState<Set<string>>(new Set());
  const [expandingFamilyUp, setExpandingFamilyUp] = useState<Set<string>>(new Set());
  const expandingFamilyUpRef = useRef<Set<string>>(new Set());
  // Whether the Family graph's own currently-focused cluster (that person's
  // parents + full sibling row + immediate children) has been loaded yet --
  // guards the one-time fetch below from re-firing on every render.
  const familyFocusLoadedRef = useRef<string | null>(null);
  // The Family graph's *own* notion of "root," independent of the global
  // `root` (URL-driven, shared with box/fan mode) -- selecting "Make this
  // person the root" *while on the Family tab* only changes this, rather
  // than navigating (which would unmount and rebuild the whole graph from
  // scratch, the very thing that made the re-root animation below
  // impossible to see: there was nothing left on screen to animate). Synced
  // to the global root whenever *that* changes (see the effect below), but
  // otherwise independent -- switching chart styles back and forth doesn't
  // reset it, same as this file's other per-style expansion state.
  const [familyFocusHandle, setFamilyFocusHandle] = useState<string | null>(null);
  // That person's name, once they're someone other than `root`.
  const [familyRoot, setFamilyRoot] = useState<TreeRoot | null>(null);
  // Who the chart showing is actually centered on.
  const shownRootHandle = chartStyle === "family" ? familyFocusHandle : (root?.handle ?? null);
  const shownRootLabel = (familyRoot && familyRoot.handle === shownRootHandle ? familyRoot : root)?.label;

  // The Family graph's own "Show spouses" state: person handles whose
  // spouse(s) are now shown, each as their own full sibling-group cluster
  // (see spouseClustersByHandle below) beside their own card, wherever it
  // appears (a sibling-group box, or a children box). Keyed globally by
  // handle (not per-occurrence like expandedFamilyUp),
  // since a person's own spouse set doesn't depend on where in the graph
  // their card happens to be.
  const [expandedSpouses, setExpandedSpouses] = useState<Set<string>>(new Set());
  const [expandingSpouses, setExpandingSpouses] = useState<Set<string>>(new Set());
  const expandingSpousesRef = useRef<Set<string>>(new Set());
  // Set when a family is opened: the first load of its root parent shows
  // that parent's spouses too. Cleared once done, so a later "Hide spouses"
  // or re-focus isn't overridden.
  const showRootSpousesRef = useRef(false);

  // The handle whose boundary marker was most recently *clicked* (never an
  // auto-expand-on-reveal) -- TreeChart.tsx re-centers the view on it once
  // the resulting rebuild lands, the same "pan to the thing that just
  // became relevant" treatment a fresh selection gets, so the node the user
  // clicked to expand doesn't drift out of view as new boxes appear around
  // it. Left set after that (rather than cleared) is fine: TreeChart.tsx
  // only reacts to it *changing*, same as `selectedHandle`.
  const [expandCenterHandle, setExpandCenterHandle] = useState<string | null>(null);

  useEffect(() => {
    setRoot(null);
    // A new root (a different record's Tree button, or a fresh pick) makes
    // whatever was selected/expanded under the old one meaningless -- same
    // guard TimelineView/MapView apply when their own underlying set
    // changes.
    setSelectedHandle(null);
    setExpandedAncestor(new Set());
    setExpandedDescendant(new Set());
    setCollapsedAncestor(new Set());
    setCollapsedDescendant(new Set());
    setExpandingKeys(new Set());
    setExpandCenterHandle(null);
    setFanAncestorDepth(FAN_BASE_ANC);
    setFanDescendantDepth(FAN_BASE_DESC);
    fetchedExpansionsRef.current = new Set();
    expandingRef.current = new Set();
    setFamilyFocusHandle(null);
    setExpandedSpouses(new Set());
    setExpandingSpouses(new Set());
    expandingSpousesRef.current = new Set();
    showRootSpousesRef.current = subject?.type === "family";
    if (subject?.type === "family") setChartStyle("family");
    if (!subject) return;
    let cancelled = false;
    setRootLoading(true);
    resolveTreeRoot(subject)
      .then((r) => {
        if (!cancelled) setRoot(r);
      })
      .catch(() => {
        if (!cancelled) setRoot(null);
      })
      .finally(() => {
        if (!cancelled) setRootLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject?.type, subject?.handle]);

  useEffect(() => {
    if (!root) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    // Fan mode's own baseline fetch is ancestor-only, and deeper than box
    // mode's own default (FAN_BASE_ANC, see its own doc comment) -- further
    // generations still come from "+ Increase depth" (TreeView's own
    // increaseFanDepth), the same per-node lazy-expand box mode already has,
    // just fired for every boundary node at once. Merged into `data` rather
    // than replacing it (mergeTreeData, same as expandNode's own merge
    // below): switching chart style must never discard rows an earlier
    // expand click already fetched, since box and fan mode share one
    // `expandedAncestor` label set (see fanTree's own doc comment) and a
    // label marked expanded has to keep finding the person it points at
    // regardless of which style asks.
    // Family mode fetches neither up front -- its own focus-tracking effect
    // below (keyed on `familyFocusHandle`, not `root`) fetches exactly
    // whichever person is currently focused, cluster and immediate children
    // together, so recentering within Family mode never depends on this
    // root-keyed effect refiring at all.
    const nAnc = chartStyle === "box" ? BASE_ANC : chartStyle === "fan" && fanDirection === "ancestors" ? FAN_BASE_ANC : 0;
    const nDesc = chartStyle === "box" ? BASE_DESC : chartStyle === "fan" && fanDirection === "descendants" ? FAN_BASE_DESC : 0;
    (async () => {
      const t = await getToken();
      const rows = await fetchTreeData(t, root.grampsId, nAnc, nDesc);
      if (!cancelled) {
        setData((prev) => mergeTreeData(prev ?? [], rows));
        setToken(t);
      }
    })()
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [root, chartStyle, fanDirection]);

  // Keeps the Family graph's own focus synced to the global root whenever
  // *that* changes (a genuine re-root via navigation/search) -- but a local
  // `setFamilyFocusHandle` call (from `focusFamilyOn` below) never touches
  // `root` itself, so it doesn't retrigger this and isn't overwritten by it.
  useEffect(() => {
    setFamilyFocusHandle(root?.handle ?? null);
  }, [root?.handle]);

  useEffect(() => {
    if (!familyFocusHandle || familyFocusHandle === root?.handle) return;
    let cancelled = false;
    resolveTreeRoot({ type: "person", handle: familyFocusHandle })
      .then((r) => {
        if (!cancelled) setFamilyRoot(r);
      })
      .catch(() => {
        // The heading keeps the name it had.
      });
    return () => {
      cancelled = true;
    };
  }, [familyFocusHandle, root?.handle]);

  // A fresh focus (global re-root, or a local `focusFamilyOn`) makes
  // whatever was expanded under the old one meaningless, same as every
  // other "new root" reset in this file.
  useEffect(() => {
    setExpandedFamilyUp(new Set());
    setExpandingFamilyUp(new Set());
    expandingFamilyUpRef.current = new Set();
    familyFocusLoadedRef.current = null;
  }, [familyFocusHandle]);

  // Family mode's own data fetch, keyed on `familyFocusHandle` rather than
  // `root` -- so recentering onto a different person (`focusFamilyOn`)
  // fetches that person's own cluster + immediate children without ever
  // unmounting FamilyGraphView (`root` itself doesn't change), which is what
  // lets its own re-center/reveal animation actually play against a still-
  // mounted graph instead of a hard unmount-then-remount. `ensureClusterLoaded`
  // needs three sequential fetch-and-merge rounds (parents, then their own
  // families, then siblings), so it's its own effect rather than folded into
  // fetchTreeData; the follow-up fetchTreeData call
  // fetches the focus's own immediate children (nDesc=1) the same way the
  // box-tree's initial load does, since ensureClusterLoaded itself only
  // covers "up" (parents/siblings), not "down".
  useEffect(() => {
    if (!familyFocusHandle || chartStyle !== "family") return;
    if (familyFocusLoadedRef.current === familyFocusHandle) return;
    let cancelled = false;
    (async () => {
      const t = await getToken();
      let next = await ensureClusterLoaded(t, data ?? [], familyFocusHandle);
      const focusPerson = next.find((p) => p.handle === familyFocusHandle);
      if (focusPerson) {
        const descendantRows = await fetchTreeData(t, focusPerson.gramps_id, 0, BASE_DESC);
        next = mergeTreeData(next, descendantRows);
        if (showRootSpousesRef.current) {
          for (const spouseHandle of computeSpouseHandles(focusPerson)) {
            next = await ensureClusterLoaded(t, next, spouseHandle);
          }
        }
      }
      if (cancelled) return;
      if (showRootSpousesRef.current) {
        showRootSpousesRef.current = false;
        setExpandedSpouses((prev) => new Set(prev).add(familyFocusHandle));
      }
      setData(next);
      setToken(t);
      familyFocusLoadedRef.current = familyFocusHandle;
    })().catch((err: unknown) => {
      if (!cancelled) {
        notifications.show({
          color: "red",
          title: t("Couldn't load the family group"),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [familyFocusHandle, chartStyle, data]);

  const trees = useMemo(() => {
    if (!data || !root || chartStyle !== "box") return null;
    return {
      ancestorTree: buildAncestorTree(data, root.handle, BASE_ANC, expandedAncestor, collapsedAncestor),
      descendantTree: buildDescendantTree(data, root.handle, BASE_DESC, expandedDescendant, collapsedDescendant),
    };
  }, [data, root, chartStyle, expandedAncestor, expandedDescendant, collapsedAncestor, collapsedDescendant]);

  // Fan mode's own tree: ancestors only, `includeEmpty` true so an
  // unresearched branch still draws a placeholder wedge instead of a gap --
  // the case treeData.ts's own doc comment on that param anticipated a Fan
  // Chart needing (charts/fanChart.ts's collectWedges carries that past
  // what this one level reserves). Shares `expandedAncestor`/
  // `collapsedAncestor` with box mode's own ancestorTree above rather than
  // keeping a separate set: a label means "this branch has been researched
  // past its default depth" regardless of which chart style asked for it,
  // and since the fetch effect above merges rather than replaces `data`,
  // whatever a label's expansion needs is there no matter which style
  // fetched it first.
  const fanTree = useMemo(() => {
    if (!data || !root || chartStyle !== "fan") return null;
    if (fanDirection === "descendants") {
      return foldRepeatedPeople(buildDescendantTree(data, root.handle, FAN_BASE_DESC, expandedDescendant, collapsedDescendant));
    }
    return buildAncestorTree(data, root.handle, FAN_BASE_ANC, expandedAncestor, collapsedAncestor, true);
  }, [data, root, chartStyle, fanDirection, expandedAncestor, collapsedAncestor, expandedDescendant, collapsedDescendant]);

  // Every currently-loaded fan-mode node with real further ancestors not
  // yet fetched -- what "Increase depth" (below, in the status bar) expands
  // all at once, rather than a marker per branch. Walks the *full* fanTree,
  // not fanDisplayTree below -- what's really left to fetch doesn't depend
  // on how many of those already-fetched generations are currently shown.
  const fanBoundaryNodes = useMemo(() => {
    if (!fanTree) return [];
    const acc: { label: string; handle: string }[] = [];
    collectBoundaryNodes(fanTree, acc);
    return acc;
  }, [fanTree]);

  // How deep `fanTree` really goes, fetched-wise -- independent of
  // `fanDisplayDepth`, so "Increase depth" (below) can tell whether the
  // next generation is already sitting in `data` (just bump the display
  // depth) or genuinely needs a fetch first.
  const fanActualMaxDepth = useMemo(() => treeMaxDepth(fanTree), [fanTree]);

  // What FanChart actually renders -- fanTree clipped to fanDisplayDepth
  // (trimTreeToDepth's own doc comment).
  const fanDisplayTree = useMemo(() => {
    if (!fanTree) return null;
    return trimTreeToDepth(fanTree, fanDisplayDepth);
  }, [fanTree, fanDisplayDepth]);

  const fanDescendantCount = useMemo(
    () => (fanDisplayTree && fanDirection === "descendants" ? countDescendants(fanDisplayTree) : null),
    [fanDisplayTree, fanDirection],
  );

  // Family mode's own ancestor-ward tree: a chain of sibling clusters, one
  // per generation expanded "up" so far -- see buildFamilyClusterTree's own
  // doc comment. `expandedFamilyUp` is this graph's own state, not shared
  // with the box-tree's `expandedAncestor` (the two trees have entirely
  // different node shapes -- clusters of siblings here, single ancestors
  // there -- so there's no label convention in common to share).
  const familyAncestorCluster = useMemo(() => {
    if (!data || !familyFocusHandle || chartStyle !== "family") return null;
    return buildFamilyClusterTree(data, familyFocusHandle, expandedFamilyUp);
  }, [data, familyFocusHandle, chartStyle, expandedFamilyUp]);

  // Family mode's own descendant-ward tree: the *same* buildDescendantTree
  // the box-tree uses (same `expandedDescendant`/`collapsedDescendant`
  // state too, so a branch expanded from one chart style stays expanded if
  // you switch to the other), just keeping a child's second listing under
  // the same parent as an "Also listed here" note instead of dropping it.
  const familyDescendantTree = useMemo(() => {
    if (!data || !familyFocusHandle || chartStyle !== "family") return null;
    return buildDescendantTree(data, familyFocusHandle, BASE_DESC, expandedDescendant, collapsedDescendant, "note");
  }, [data, familyFocusHandle, chartStyle, expandedDescendant, collapsedDescendant]);

  // Each children box on the Generations chart names the children's other
  // parent when that parent has no card of their own (FamilyGraphView's
  // OtherParentCaption) -- someone the chart's own loading (parents,
  // siblings, children) usually never fetched. One batched request for
  // whoever's missing. Not cancelled when `data` changes (it changes all the
  // time); the merge is functional, so a late reply is still safe. A handle
  // that comes back empty (deleted since) isn't asked for again.
  const otherParentsPendingRef = useRef<Set<string>>(new Set());
  const otherParentsGoneRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!data || !familyDescendantTree) return;
    const loaded = new Set(data.map((p) => p.handle));
    const missing = new Set<string>();
    const walk = (n: TreeNode) => {
      n.children?.forEach((child) => {
        const h = child.familySpouseHandle;
        if (h && !loaded.has(h) && !otherParentsPendingRef.current.has(h) && !otherParentsGoneRef.current.has(h)) {
          missing.add(h);
        }
        walk(child);
      });
    };
    walk(familyDescendantTree);
    if (missing.size === 0) return;
    missing.forEach((h) => otherParentsPendingRef.current.add(h));
    (async () => {
      const rows = await fetchPeopleByHandles(await getToken(), [...missing]);
      const found = new Set(rows.map((p) => p.handle));
      missing.forEach((h) => { if (!found.has(h)) otherParentsGoneRef.current.add(h); });
      // `prev` null means the chart was re-rooted meanwhile: drop the reply.
      if (rows.length > 0) setData((prev) => (prev ? mergeTreeData(prev, rows) : prev));
    })().catch(() => {
      // Only a caption is missing; a later render tries again.
    }).finally(() => {
      missing.forEach((h) => otherParentsPendingRef.current.delete(h));
    });
  }, [data, familyDescendantTree]);
  const getLoadedPerson = useCallback(
    (handle: string) => data?.find((p) => p.handle === handle),
    [data],
  );

  // "Make this person the root" while on the Family tab: recenter this
  // graph's own focus locally rather than navigating (see
  // `familyFocusHandle`'s own doc comment on why).
  const focusFamilyOn = useCallback((handle: string) => {
    setFamilyFocusHandle(handle);
  }, []);

  // The Family graph's own "expand up" trigger: fired once per parent-pair
  // *group* (FamilyGraphView visually groups full siblings together under
  // one shared "+"), not per person -- keyed by parentPairKey rather than
  // `sibling.handle` so clicking it via any one member of the group is
  // equivalent (they all resolve to the identical father/mother handles).
  // Ensures both of that group's own parents' clusters are fully loaded
  // (ensureClusterLoaded handles each parent's own row, their parents, and
  // their siblings' rows -- three fetch rounds per parent) before marking
  // the key expanded.
  const expandFamilyUp = useCallback(
    async (clusterId: string, sibling: TreePersonRaw) => {
      const key = `${clusterId}:${parentPairKey(sibling)}`;
      if (expandedFamilyUp.has(key) || expandingFamilyUpRef.current.has(key)) return;
      expandingFamilyUpRef.current.add(key);
      setExpandingFamilyUp(new Set(expandingFamilyUpRef.current));
      try {
        const fatherHandle = sibling.extended?.primary_parent_family?.father_handle;
        const motherHandle = sibling.extended?.primary_parent_family?.mother_handle;
        const t = await getToken();
        let next = data ?? [];
        if (fatherHandle) next = await ensureClusterLoaded(t, next, fatherHandle);
        if (motherHandle) next = await ensureClusterLoaded(t, next, motherHandle);
        setData(next);
        setToken(t);
        setExpandedFamilyUp((prev) => new Set(prev).add(key));
      } catch (err) {
        notifications.show({
          color: "red",
          title: t("Couldn't load more of the family"),
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        expandingFamilyUpRef.current.delete(key);
        setExpandingFamilyUp(new Set(expandingFamilyUpRef.current));
      }
    },
    [data, expandedFamilyUp],
  );

  // The Family graph's own "Show spouses" trigger, fired from PersonCard
  // (not a per-card marker -- see PersonCard's own "Show spouses"
  // button). Every person here belongs in a sibling group -- a spouse is
  // no exception -- so this loads each spouse's own *cluster* (their own
  // row, parents, and siblings) via ensureClusterLoaded, the exact same
  // helper expandFamilyUp above uses, rather than just the spouse's own
  // row: without it, computeClusterSiblings would have no parent rows to
  // read and the spouse would render alone regardless of what
  // spouseClustersByHandle/AncestorClusterBlock are built to show.
  const expandSpousesFor = useCallback(
    async (person: TreePersonRaw) => {
      if (expandedSpouses.has(person.handle) || expandingSpousesRef.current.has(person.handle)) return;
      expandingSpousesRef.current.add(person.handle);
      setExpandingSpouses(new Set(expandingSpousesRef.current));
      try {
        const t = await getToken();
        let next = data ?? [];
        for (const spouseHandle of computeSpouseHandles(person)) {
          next = await ensureClusterLoaded(t, next, spouseHandle);
        }
        setData(next);
        setToken(t);
        setExpandedSpouses((prev) => new Set(prev).add(person.handle));
      } catch (err) {
        notifications.show({
          color: "red",
          title: t("Couldn't load spouse(s)"),
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        expandingSpousesRef.current.delete(person.handle);
        setExpandingSpouses(new Set(expandingSpousesRef.current));
      }
    },
    [data, expandedSpouses],
  );

  // "Hide spouses" -- the way back from expandSpousesFor. Only forgets that
  // this person's spouses are shown; the loaded rows stay in `data`, so
  // showing them again is instant.
  const hideSpousesFor = useCallback((person: TreePersonRaw) => {
    setExpandedSpouses((prev) => {
      if (!prev.has(person.handle)) return prev;
      const next = new Set(prev);
      next.delete(person.handle);
      return next;
    });
  }, []);

  // Each spouse's own *cluster* (their own sibling group, expandable "up"
  // exactly like any other person in this graph -- see the user's own
  // framing: "every person belongs in a sibling group," so a spouse is
  // never a bare leaf card), keyed by the person they belong to -- only for
  // handles in `expandedSpouses`. `rootLabel` (`spouse:${handle}:${spouseHandle}`)
  // namespaces each spouse cluster's own labels so they never collide with
  // the main graph's own "fc:..." labels or with each other, and so its own
  // "+Up" clicks share the same `expandedFamilyUp`/`expandFamilyUp`
  // bookkeeping as every other cluster without cross-talk.
  const spouseClustersByHandle = useMemo(() => {
    const map = new Map<string, FamilyClusterNode[]>();
    if (!data) return map;
    for (const handle of expandedSpouses) {
      const person = data.find((p) => p.handle === handle);
      if (!person) continue;
      const clusters = computeSpouseHandles(person)
        .map((spouseHandle) => buildFamilyClusterTree(data, spouseHandle, expandedFamilyUp, `spouse:${handle}:${spouseHandle}`))
        .filter((c): c is FamilyClusterNode => !!c);
      if (clusters.length > 0) map.set(handle, clusters);
    }
    return map;
  }, [data, expandedSpouses, expandedFamilyUp]);

  // The color scheme of whichever chart is showing, as far as person
  // coloring goes (the Relationship chart has none).
  const activeColorScheme =
    chartStyle === "fan" ? colorScheme
    : chartStyle === "box" ? treeColorScheme
    : chartStyle === "family" ? familyColorScheme
    : null;

  // Everyone the current chart draws, once each (pedigree collapse can put
  // one person in several places) -- what "Color by tag/attribute" counts.
  const chartPeople = useMemo(() => {
    const seen = new Map<string, TreePersonRaw>();
    const walk = (n: TreeNode | null) => {
      if (!n) return;
      if (n.person) seen.set(n.person.handle, n.person);
      n.children?.forEach(walk);
    };
    const walkCluster = (c: FamilyClusterNode) => {
      for (const sib of c.siblings) seen.set(sib.person.handle, sib.person);
      Object.values(c.parentClustersByGroup).flat().forEach(walkCluster);
    };
    if (chartStyle === "fan") walk(fanDisplayTree);
    else if (chartStyle === "box" && trees) {
      walk(trees.ancestorTree);
      walk(trees.descendantTree);
    } else if (chartStyle === "family") {
      if (familyAncestorCluster) walkCluster(familyAncestorCluster);
      walk(familyDescendantTree);
      for (const clusters of spouseClustersByHandle.values()) clusters.forEach(walkCluster);
    }
    return [...seen.values()];
  }, [chartStyle, fanDisplayTree, trees, familyAncestorCluster, familyDescendantTree, spouseClustersByHandle]);
  // "Show who was alive", in every chart but Relationship.
  // Generations also names each child's other parent ("with Jane Smith").
  const alivePeople = useMemo(() => {
    if (chartStyle !== "family" || !familyDescendantTree) return chartPeople;
    const people = new Map(chartPeople.map((p) => [p.handle, p]));
    const walk = (n: TreeNode) => {
      const partner = n.familySpouseHandle ? getLoadedPerson(n.familySpouseHandle) : undefined;
      if (partner) people.set(partner.handle, partner);
      n.children?.forEach(walk);
    };
    walk(familyDescendantTree);
    return [...people.values()];
  }, [chartStyle, chartPeople, familyDescendantTree, getLoadedPerson]);
  const alive = useAliveYears(alivePeople, shownRootHandle);
  const chartAttributeTypes = useMemo(() => attributeTypesIn(chartPeople), [chartPeople]);
  const effectiveAttributeType =
    colorAttributeType && chartAttributeTypes.some((a) => a.type === colorAttributeType)
      ? colorAttributeType
      : (chartAttributeTypes[0]?.type ?? null);

  useEffect(() => {
    if (activeColorScheme !== "filter" || chartFilters) return;
    let cancelled = false;
    (async () => {
      try {
        const all = await loadChartFilters(await getToken());
        if (!cancelled) setChartFilters(all);
      } catch (err) {
        if (!cancelled) {
          setChartFilters([]);
          setFilterError(`${t("Couldn't load saved filters:")} ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeColorScheme, chartFilters]);

  // The saved filter picked, else the first one, else the GOQL box.
  const effectiveFilterId =
    colorFilterId === GOQL_FILTER_ID || (colorFilterId && chartFilters?.some((f) => f.id === colorFilterId))
      ? colorFilterId
      : (chartFilters?.[0]?.id ?? GOQL_FILTER_ID);
  const pickedFilter = chartFilters?.find((f) => f.id === effectiveFilterId) ?? null;
  const filterExpr = effectiveFilterId === GOQL_FILTER_ID ? colorGoql || null : (pickedFilter?.whereExpr ?? null);
  const filterLabel = effectiveFilterId === GOQL_FILTER_ID ? colorGoql : (pickedFilter?.name ?? "");

  // One query for everyone in the chart (in chunks), only while "Filter"
  // is showing; again when the chart gains people or the filter changes.
  // Debounced so a burst of expands costs one round of queries.
  const chartHandlesKey = useMemo(() => chartPeople.map((p) => p.handle).sort().join(","), [chartPeople]);
  useEffect(() => {
    if (activeColorScheme !== "filter") return;
    if (!filterExpr) {
      setFilterError(pickedFilter?.error ? `${t("This filter can't be used:")} ${pickedFilter.error}` : null);
      return;
    }
    if (!chartHandlesKey) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setFilterLoading(true);
      try {
        const matched = await fetchMatchingHandles(await getToken(), filterExpr, chartHandlesKey.split(","));
        if (!cancelled) {
          setFilterMatches({ expr: filterExpr, label: filterLabel, matched });
          setFilterError(null);
        }
      } catch (err) {
        // Keep the last good coloring; say what's wrong with this one (the
        // server's "unknown field ... -- known fields: <long list>" is cut
        // at the list).
        if (!cancelled) setFilterError((err instanceof Error ? err.message : String(err)).split(" -- ")[0].slice(0, 200));
      } finally {
        if (!cancelled) setFilterLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterLabel follows filterExpr
  }, [activeColorScheme, filterExpr, chartHandlesKey, pickedFilter?.error]);

  useEffect(() => {
    if (activeColorScheme !== "tag" || tags) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await getToken();
        const all = await fetchAllTags(token);
        if (!cancelled) setTags(all);
      } catch (err) {
        if (!cancelled) {
          notifications.show({ color: "red", message: `${t("Couldn't load tags:")} ${err instanceof Error ? err.message : String(err)}` });
          setColorScheme("gen");
          setTreeColorScheme("gender");
          setFamilyColorScheme("none");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeColorScheme, tags]);

  const personColoring = useMemo(() => {
    if (activeColorScheme === "tag") return tags ? buildTagColoring(chartPeople, tags) : null;
    // With no attribute to pick, everyone shows as "Not recorded" rather
    // than quietly falling back to generation colors.
    if (activeColorScheme === "attribute") return buildAttributeColoring(chartPeople, effectiveAttributeType ?? "");
    if (activeColorScheme === "filter") {
      // The answer for this filter; after an error, the last good one; and
      // before any answer (no query yet, or still loading), everyone grey
      // rather than quietly falling back to the chart's usual colors.
      if (filterMatches && (filterMatches.expr === filterExpr || filterError)) {
        return buildFilterColoring(chartPeople, filterMatches.matched, filterMatches.label);
      }
      return buildFilterColoring(chartPeople, new Set(), filterLabel);
    }
    return null;
  }, [activeColorScheme, tags, chartPeople, effectiveAttributeType, filterMatches, filterExpr, filterLabel, filterError]);

  // The second menu (and GOQL box) for "Color: Filter", the same in every
  // chart.
  const filterControls = (
    <>
      <Select
        size="xs"
        w={200}
        allowDeselect={false}
        value={chartFilters ? effectiveFilterId : null}
        onChange={(v) => v && setColorFilterId(v)}
        data={[
          ...(chartFilters ?? []).map((f) => ({ value: f.id, label: f.name, disabled: !!f.error })),
          { value: GOQL_FILTER_ID, label: t("GOQL…") },
        ]}
        placeholder={t("Loading filters…")}
        disabled={!chartFilters}
        rightSection={filterLoading ? <Loader size={12} /> : undefined}
        aria-label={t("Filter")}
      />
      {chartFilters && effectiveFilterId === GOQL_FILTER_ID && (
        <ChartGoqlInput applied={colorGoql} onApply={setColorGoql} error={filterError} />
      )}
    </>
  );
  // Shown beside the legend, for a saved filter that fails (a GOQL box
  // shows its own error under itself).
  const filterNote =
    activeColorScheme === "filter" && filterError && effectiveFilterId !== GOQL_FILTER_ID ? (
      <Text size="xs" c="red">{filterError}</Text>
    ) : null;

  // The second menu for "Color: Attribute", the same in every chart.
  const attributeTypeSelect = (
    <Select
      size="xs"
      w={180}
      allowDeselect={false}
      value={effectiveAttributeType}
      onChange={(v) => v && setColorAttributeType(v)}
      data={chartAttributeTypes.map((a) => ({ value: a.type, label: `${t(a.type)} (${a.count})` }))}
      placeholder={t("No attributes in this chart")}
      disabled={chartAttributeTypes.length === 0}
      aria-label={t("Attribute")}
    />
  );

  // The single funnel every expand trigger calls through: a marker click
  // (TreeChart.tsx's box), "Increase depth" below firing one call per
  // fanBoundaryNodes entry (fan mode has no per-wedge marker), and, box
  // mode only, TreeChart.tsx's own auto-expand-on-reveal
  // IntersectionObserver (`source: "auto"`). Guards at most one in-flight/
  // one-ever fetch per `${direction}:${handle}`, regardless of how many
  // branch labels or reveal events reference that same person (pedigree
  // collapse, or a repeat intersection crossing) -- and if another branch
  // (or the other chart style) already pulled this person's next generation
  // into `data`, marks the label expanded for free with no network
  // round-trip at all.
  const expandNode = useCallback(
    async (label: string, handle: string, direction: "ancestor" | "descendant", source: "click" | "auto") => {
      const key = `${direction}:${handle}`;
      if (!fetchedExpansionsRef.current.has(key)) {
        if (expandingRef.current.has(key)) return;
        expandingRef.current.add(key);
        setExpandingKeys(new Set(expandingRef.current));
        try {
          const person = data?.find((p) => p.handle === handle);
          if (!person) return;
          // Always go through getToken() rather than reusing the `token`
          // state below -- that state is set once from the initial fetch and
          // read here has no idea whether it's since gone stale. getToken()
          // itself already knows (EXPIRY_TOLERANCE_MS) and transparently
          // refreshes, which is exactly what a click well into a long
          // browsing session needs.
          const t = await getToken();
          const rows = await fetchPersonExpansion(t, person, direction);
          setData((prev) => mergeTreeData(prev ?? [], rows));
          setToken(t);
          fetchedExpansionsRef.current.add(key);
        } catch (err) {
          notifications.show({
            color: "red",
            title: t("Couldn't load more of the tree"),
            message: err instanceof Error ? err.message : String(err),
          });
          return; // leave it un-fetched/un-expanded -- a later reveal retries it
        } finally {
          expandingRef.current.delete(key);
          setExpandingKeys(new Set(expandingRef.current));
        }
      }
      const setExpanded = direction === "ancestor" ? setExpandedAncestor : setExpandedDescendant;
      setExpanded((prev) => (prev.has(label) ? prev : new Set(prev).add(label)));
      // Only a direct click re-centers -- an auto-expand-on-reveal already
      // happened because the user panned that node into view themselves, so
      // yanking the view back to it would fight the very pan that caused it.
      if (source === "click") setExpandCenterHandle(handle);
    },
    [data],
  );

  // Resolved from `data` (not carried as its own object in state) so a new
  // root clearing `data` out from under the selected person clears the card
  // for free -- there's no separate person object to go stale.
  const selectedPerson = useMemo(
    () => (selectedHandle ? data?.find((p) => p.handle === selectedHandle) ?? null : null),
    [selectedHandle, data],
  );

  function pickRoot(item: QueryItem) {
    window.location.hash = formatHash({ viewKey: "tree", subject: { type: "person", handle: item.handle } });
  }

  function openPerson(handle: string) {
    // Hand off to the People view, the one control that leaves the tree --
    // mirrors TimelineView's EventCard/MapView's PlaceCard onOpen.
    window.location.hash = formatHash({ viewKey: "person", handle });
  }

  // Same navigation pickRoot uses -- re-rooting the tree on the clicked
  // person is a fresh subject, not local state, so it goes through the same
  // hash-driven load as picking from the empty-state search.
  function makeRoot(handle: string) {
    window.location.hash = formatHash({ viewKey: "tree", subject: { type: "person", handle } });
  }

  // "Increase depth": grows every currently-loaded fan-mode boundary node at
  // once (fanBoundaryNodes above) in a *single* request
  // (fetchBatchExpansion), rather than expandNode's usual one
  // fetchPersonExpansion per node -- box mode's per-node "+" click only
  // ever expands one boundary at a time, but a fan's "Increase depth" can
  // easily be growing dozens at once, and firing that many individual GETs
  // serialized behind the browser's own per-origin connection cap was the
  // whole reason this felt slow. Reuses expandNode's own
  // fetchedExpansionsRef/expandingRef bookkeeping so the two mechanisms
  // never redundantly re-fetch the same person.
  async function increaseFanDepth() {
    // A generation already sitting in `data` (from an earlier fetch, since
    // clipped back down by "Decrease depth") just needs re-revealing --
    // no network round trip, and no change to `expandedAncestor` either
    // (that already covers whatever got this far).
    if (fanDisplayDepth < fanActualMaxDepth) {
      setFanDisplayDepth((d) => Math.min(fanActualMaxDepth, d + 1));
      return;
    }
    const targets = fanBoundaryNodes.filter(({ handle }) => !fetchedExpansionsRef.current.has(`${fanExpandDirection}:${handle}`));
    if (targets.length === 0) return;
    const keys = targets.map(({ handle }) => `${fanExpandDirection}:${handle}`);
    keys.forEach((key) => expandingRef.current.add(key));
    setExpandingKeys(new Set(expandingRef.current));
    try {
      const people = targets
        .map(({ handle }) => data?.find((p) => p.handle === handle))
        .filter((p): p is TreePersonRaw => !!p);
      const t = await getToken();
      const rows = await fetchBatchExpansion(t, people, fanExpandDirection);
      setData((prev) => mergeTreeData(prev ?? [], rows));
      setToken(t);
      keys.forEach((key) => fetchedExpansionsRef.current.add(key));
    } catch (err) {
      notifications.show({
        color: "red",
        title: t("Couldn't load more of the tree"),
        message: err instanceof Error ? err.message : String(err),
      });
      return; // leave it un-fetched/un-expanded -- a later click retries it
    } finally {
      keys.forEach((key) => expandingRef.current.delete(key));
      setExpandingKeys(new Set(expandingRef.current));
    }
    (fanDirection === "ancestors" ? setExpandedAncestor : setExpandedDescendant)((prev) => {
      const next = new Set(prev);
      targets.forEach(({ label }) => next.add(label));
      return next;
    });
    setFanDisplayDepth((d) => d + 1);
  }

  // The reverse of increaseFanDepth: never touches `data`/`expandedAncestor`
  // at all, just hides the deepest currently-shown generation -- a later
  // "Increase depth" click re-reveals it instantly (the fetch-skipping
  // branch above), same "nothing is lost, it's just folded back down" deal
  // as box mode's own "−" markers.
  function decreaseFanDepth() {
    setFanDisplayDepth((d) => Math.max(MIN_FAN_DISPLAY_DEPTH, d - 1));
  }

  // A box's own "−" marker (charts/treeChart.ts): folds that one branch
  // back down to a "+". Both sides: drop the label from `expanded` (it would
  // otherwise override the collapse) and add it to `collapsed` (forces the
  // "+" even within base depth) -- see treeData.ts's ancestorNode/
  // descendantNode. Nothing is dropped from `data`, so a re-expand is
  // instant, no re-fetch. Per-occurrence (by label), not per-person: a
  // person shown twice (pedigree collapse) only folds where clicked.
  const collapseNode = useCallback((label: string, direction: "ancestor" | "descendant") => {
    const setExpanded = direction === "ancestor" ? setExpandedAncestor : setExpandedDescendant;
    const setCollapsed = direction === "ancestor" ? setCollapsedAncestor : setCollapsedDescendant;
    setExpanded((prev) => {
      if (!prev.has(label)) return prev;
      const next = new Set(prev);
      next.delete(label);
      return next;
    });
    setCollapsed((prev) => (prev.has(label) ? prev : new Set(prev).add(label)));
  }, []);

  // The Family graph's own "-" markers: the reverse of expandFamilyUp/
  // expandNode(..., "descendant", ...) -- both just drop the key/label back
  // out of expanded state (reusing buildFamilyClusterTree's own
  // parentClustersByGroup gating, and buildDescendantTree's own collapsed
  // override, respectively) rather than discarding anything from `data`, so
  // a later re-expand of the exact same branch is instant, no re-fetch.
  const collapseFamilyUp = useCallback((boxKey: string) => {
    setExpandedFamilyUp((prev) => {
      if (!prev.has(boxKey)) return prev;
      const next = new Set(prev);
      next.delete(boxKey);
      return next;
    });
  }, []);
  const collapseFamilyDown = useCallback((label: string) => {
    setExpandedDescendant((prev) => {
      if (!prev.has(label)) return prev;
      const next = new Set(prev);
      next.delete(label);
      return next;
    });
    setCollapsedDescendant((prev) => (prev.has(label) ? prev : new Set(prev).add(label)));
  }, []);

  // "+ Increase depth" stays enabled whenever there's a next generation to
  // show, whether that's already fetched (fanDisplayDepth < fanActualMaxDepth,
  // so a click just re-reveals it) or needs a fresh fetch (a real
  // fanBoundaryNodes entry). "− Decrease depth" is just the display floor.
  const canIncreaseFanDepth = fanDisplayDepth < fanActualMaxDepth || fanBoundaryNodes.length > 0;
  const canDecreaseFanDepth = fanDisplayDepth > MIN_FAN_DISPLAY_DEPTH;

  // A subject that resolved to nothing: a family with neither parent set, or
  // a handle this cache doesn't have yet (stale link, still syncing).
  const notFound = subject !== null && !rootLoading && root === null;

  return (
    <VisualFrame
      title={t("Graphs")}
      scope={
        subject && root ? (
          <Text size="xs" c="dimmed">
            {subject.type === "family" ? `Rooted on ${shownRootLabel}` : shownRootLabel}
            {fanDescendantCount !== null && ` · ${fanDescendantCount === 1 ? t("1 descendant shown") : t("{count} descendants shown").replace("{count}", fanDescendantCount.toLocaleString())}`}
          </Text>
        ) : undefined
      }
      // The Relationship chart fetches its own; the tree's data isn't needed.
      loading={rootLoading || (root !== null && loading && chartStyle !== "relationship")}
      loadingText={t("Loading the tree…")}
      error={error}
      empty={
        !subject ? (
          <Stack align="center" gap="xs" maw={360}>
            <Text size="sm" fw={600}>{t("Open a tree")}</Text>
            <Text size="xs" c="dimmed" ta="center">
              {t("Pick a person to see their ancestors and descendants.")}
            </Text>
            <RecordPicker
              view={PERSON_VIEW}
              searchField="gramps_id"
              placeholder={PERSON_VIEW.simpleSearch?.placeholder ?? "Search…"}
              buildExpr={PERSON_VIEW.simpleSearch?.buildExpr}
              renderLabel={(item) => pickerResultLabel(PERSON_VIEW.key, item)}
              onPick={pickRoot}
            />
          </Stack>
        ) : notFound ? (
          <Text size="sm" c="dimmed" ta="center">
            {subject!.type === "family"
              ? t("This family has no parents to show a tree from.")
              : t("This record isn't in the local cache yet -- try again once it finishes syncing.")}
          </Text>
        ) : undefined
      }
      toolbar={
        subject && root ? (
          <Group gap="sm" wrap="wrap">
            <SegmentedControl
              size="xs"
              value={chartStyle}
              onChange={(v) => setChartStyle(v as "box" | "fan" | "family" | "relationship")}
              data={[
                { value: "box", label: t("Tree") },
                { value: "fan", label: t("Fan") },
                { value: "family", label: t("Generations") },
                { value: "relationship", label: t("Relationship") },
              ]}
            />
            {chartStyle === "fan" && (
              <SegmentedControl
                size="xs"
                value={fanDirection}
                onChange={(v) => setFanDirection(v as FanDirection)}
                data={[
                  { value: "ancestors", label: t("Ancestors") },
                  { value: "descendants", label: t("Descendants") },
                ]}
              />
            )}
            {chartStyle === "box" && SHOW_MANUAL_EXPAND_TOGGLE && (
              <Switch
                size="xs"
                label={t("Manual expand only")}
                checked={manualExpandOnly}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setManualExpandOnly(checked);
                  setManualExpandEnabled(checked);
                }}
              />
            )}
            {chartStyle !== "relationship" && (
              <YearSpanControl
                label={t("Show who was alive")}
                on={alive.on}
                onToggle={alive.setOn}
                span={alive.span}
                onPick={alive.pick}
                onDrag={alive.pick}
                bounds={alive.bounds}
                changes={alive.changes}
                previousLabel={t("Previous birth or death")}
                nextLabel={t("Next birth or death")}
              />
            )}
          </Group>
        ) : undefined
      }
      status={
        chartStyle === "relationship" ? (
          relationshipPair.first && relationshipPair.second && relationshipPair.first !== relationshipPair.second ? (
            <ChartStatus hint={t("click a person to open them, or to use them as the first or second person")}>
              <DownloadImageButton
                getSvg={() => snapshotHtmlChart(relationshipChartElement(relationshipRef))}
                filename={`relationship-${[relationshipPair.first, relationshipPair.second]
                  .map((h) => (relationshipPeople.get(h)?.name ?? "person").replace(/[^\p{L}\p{N}]+/gu, "-"))
                  .join("-")}`}
              />
            </ChartStatus>
          ) : undefined
        ) : chartStyle === "fan" ? (
          fanTree ? (
            <ChartStatus
              above={<>{alive.on && <ChartLegend entries={alive.legend} />}{personColoring && <ChartLegend entries={personColoring.legend} />}{filterNote}</>}
              hint={t("drag to pan · scroll to zoom · click a wedge for details · ctrl+drag to rotate (add shift for 15° steps)")}
            >
                <Text size="xs" c="dimmed">{t("Color:")}</Text>
                <Select
                  size="xs"
                  w={140}
                  allowDeselect={false}
                  value={colorScheme}
                  onChange={(v) => v && setColorScheme(v as FanColorScheme)}
                  data={[
                    { value: "gen", label: t("Generation") },
                    { value: "death", label: t("Age at death") },
                    { value: "tag", label: t("Tag") },
                    { value: "attribute", label: t("Attribute") },
                    { value: "filter", label: t("Filter") },
                  ]}
                  aria-label={t("Color by")}
                />
                {colorScheme === "gen" && (
                  <PaletteSelect scheme="gen" value={genPalette} onChange={setGenPalette} originalColors={GEN_FILLS} />
                )}
                {colorScheme === "death" && (
                  <PaletteSelect scheme="death" value={deathPalette} onChange={setDeathPalette} originalColors={DEATH_COLORS} />
                )}
                {colorScheme === "attribute" && attributeTypeSelect}
                {colorScheme === "filter" && filterControls}
                <Checkbox
                  size="xs"
                  label={t("Show lifespan")}
                  checked={sizeByLifespan}
                  onChange={(e) => setSizeByLifespan(e.currentTarget.checked)}
                />
                <Checkbox
                  size="xs"
                  label={t("Flip labels")}
                  checked={fanFlipLabels}
                  onChange={(e) => setFanFlipLabels(e.currentTarget.checked)}
                />
                <Button
                  size="xs"
                  variant="default"
                  onClick={decreaseFanDepth}
                  disabled={!canDecreaseFanDepth}
                >
                  {t("− Decrease depth")}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={increaseFanDepth}
                  disabled={!canIncreaseFanDepth}
                  loading={fanBoundaryNodes.some(({ handle }) => expandingKeys.has(`${fanExpandDirection}:${handle}`))}
                >
                  {t("+ Increase depth")}
                </Button>
                <DownloadImageButton
                  getSvg={() => fanChartRef.current?.getSvg() ?? null}
                  filename={`fan-chart-${(root?.label ?? "tree").replace(/[^\p{L}\p{N}]+/gu, "-")}`}
                />
            </ChartStatus>
          ) : undefined
        ) : chartStyle === "family" ? (
          familyAncestorCluster ? (
            <ChartStatus
              above={<>{alive.on && <ChartLegend entries={alive.legend} />}{personColoring && <ChartLegend entries={personColoring.legend} />}{filterNote}</>}
              hint={t('drag to pan · click a person for details · "+" reveals parents/siblings (up) or children (down) · "−" collapses a revealed branch back down (no data is lost -- "+" brings it right back)')}
            >
                <Text size="xs" c="dimmed">{t("Color:")}</Text>
                <Select
                  size="xs"
                  w={120}
                  allowDeselect={false}
                  value={familyColorScheme}
                  onChange={(v) => v && setFamilyColorScheme(v as FamilyColorScheme)}
                  data={[
                    { value: "none", label: t("None") },
                    { value: "tag", label: t("Tag") },
                    { value: "attribute", label: t("Attribute") },
                    { value: "filter", label: t("Filter") },
                  ]}
                  aria-label={t("Color by")}
                />
                {familyColorScheme === "attribute" && attributeTypeSelect}
                {familyColorScheme === "filter" && filterControls}
                <Checkbox
                  size="xs"
                  label={t("Compact")}
                  checked={familyCompact}
                  onChange={(e) => setFamilyCompact(e.currentTarget.checked)}
                />
                <DownloadImageButton
                  getSvg={() => snapshotHtmlChart(familyGraphRef.current, { legend: [...alive.legend, ...(personColoring?.legend ?? [])] })}
                  filename={`generations-${(shownRootLabel ?? "tree").replace(/[^\p{L}\p{N}]+/gu, "-")}`}
                />
            </ChartStatus>
          ) : undefined
        ) : trees ? (
          <ChartStatus
            above={<>{alive.on && <ChartLegend entries={alive.legend} />}{personColoring && <ChartLegend entries={personColoring.legend} />}{filterNote}</>}
            hint={manualExpandOnly
              ? t("drag to pan · scroll to zoom · click a person for details · click + to reveal more, − to fold back")
              : t("drag to pan · scroll to zoom · click a person for details · pan toward the edges to reveal more, or click + (− folds back)")}
          >
                <Text size="xs" c="dimmed">{t("Color:")}</Text>
                <Select
                  size="xs"
                  w={120}
                  allowDeselect={false}
                  value={treeColorScheme}
                  onChange={(v) => v && setTreeColorScheme(v as TreeColorScheme)}
                  data={[
                    { value: "gender", label: t("Gender") },
                    { value: "tag", label: t("Tag") },
                    { value: "attribute", label: t("Attribute") },
                    { value: "filter", label: t("Filter") },
                  ]}
                  aria-label={t("Color by")}
                />
                {treeColorScheme === "attribute" && attributeTypeSelect}
                {treeColorScheme === "filter" && filterControls}
                <DownloadImageButton
                  getSvg={() => treeChartRef.current?.getSvg() ?? null}
                  filename={`tree-chart-${(root?.label ?? "tree").replace(/[^\p{L}\p{N}]+/gu, "-")}`}
                />
          </ChartStatus>
        ) : undefined
      }
    >
      {chartStyle === "relationship" && root && (
        <RelationshipGraph pair={relationshipPair} exportRef={relationshipRef} />
      )}
      {chartStyle === "fan" && fanDisplayTree && (
        <FanChart
          ref={fanChartRef}
          tree={fanDisplayTree}
          direction={fanDirection}
          selectedHandle={selectedHandle}
          onSelectPerson={setSelectedHandle}
          sizeByLifespan={sizeByLifespan}
          colorScheme={colorScheme}
          personColoring={personColoring}
          palette={fanPalette}
          flipLabels={fanFlipLabels}
          aliveLooks={alive.looks}
          aliveLegend={alive.legend}
        />
      )}
      {chartStyle === "family" && familyAncestorCluster && (
        <FamilyGraphView
          ancestorCluster={familyAncestorCluster}
          descendantTree={familyDescendantTree}
          rootHandle={familyFocusHandle}
          token={token}
          selectedHandle={selectedHandle}
          onSelectPerson={setSelectedHandle}
          onExpandUp={expandFamilyUp}
          onExpandDown={(label, handle) => expandNode(label, handle, "descendant", "click")}
          expandedUpKeys={expandedFamilyUp}
          expandingUpKeys={expandingFamilyUp}
          expandingDownKeys={expandingKeys}
          expandedDownKeys={expandedDescendant}
          onCollapseUp={collapseFamilyUp}
          onCollapseDown={collapseFamilyDown}
          spouseClustersByHandle={spouseClustersByHandle}
          getPerson={getLoadedPerson}
          onSelectedHidden={() => setSelectedHandle(null)}
          compact={familyCompact}
          personColoring={personColoring}
          aliveLooks={alive.looks}
          exportRootRef={familyGraphRef}
        />
      )}
      {chartStyle === "box" && trees && (
        <TreeChart
          ref={treeChartRef}
          ancestorTree={trees.ancestorTree}
          descendantTree={trees.descendantTree}
          selectedHandle={selectedHandle}
          onSelectPerson={setSelectedHandle}
          token={token}
          onExpand={expandNode}
          onCollapse={collapseNode}
          expandingKeys={expandingKeys}
          autoExpandEnabled={!manualExpandOnly}
          expandCenterHandle={expandCenterHandle}
          personColoring={personColoring}
          aliveLooks={alive.looks}
          aliveLegend={alive.legend}
        />
      )}
      {selectedPerson && chartStyle !== "relationship" && (
        <PersonCard
          person={selectedPerson}
          onOpen={() => openPerson(selectedPerson.handle)}
          onClose={() => setSelectedHandle(null)}
          // Labeled the same as every other chart style ("Make this person
          // the root"), but on the Family tab it recenters that graph's own
          // local focus in place instead of navigating (see
          // familyFocusHandle's own doc comment on why) -- the visible
          // effect is the same either way (a new root), just without a full
          // page/URL change here, which is also what makes the re-root
          // animation possible at all.
          onMakeRoot={() => (chartStyle === "family" ? focusFamilyOn(selectedPerson.handle) : makeRoot(selectedPerson.handle))}
          canMakeRoot={chartStyle === "family" ? selectedPerson.handle !== familyFocusHandle : selectedPerson.handle !== root?.handle}
          showSpouseControl={chartStyle === "family"}
          spousesShown={expandedSpouses.has(selectedPerson.handle)}
          onToggleSpouses={() =>
            expandedSpouses.has(selectedPerson.handle) ? hideSpousesFor(selectedPerson) : expandSpousesFor(selectedPerson)
          }
          hasSpouses={computeSpouseHandles(selectedPerson).length > 0}
          expandingSpouses={expandingSpouses.has(selectedPerson.handle)}
        />
      )}
    </VisualFrame>
  );
}

interface PersonCardProps {
  person: TreePersonRaw;
  onOpen: () => void;
  onClose: () => void;
  onMakeRoot: () => void;
  canMakeRoot: boolean;
  /** Family tab only -- "Show spouses" shows the selected person's own
   * spouse(s), each as their own sibling-group cluster, beside their card,
   * wherever it appears (see TreeView.tsx's own
   * spouseClustersByHandle/expandSpousesFor); once shown, the same button
   * reads "Hide spouses" and takes them away again (hideSpousesFor). */
  showSpouseControl: boolean;
  spousesShown: boolean;
  onToggleSpouses: () => void;
  hasSpouses: boolean;
  expandingSpouses: boolean;
}

/** The clicked box's details, and the one control that leaves the tree for
 * the People view -- same corner, shape and commit button as
 * TimelineView's EventCard/MapView's PlaceCard, because all three plots now
 * answer a click the same way. Bottom-left, clear of the status strip
 * below and the zoom controls a pointer might reach for at the right.
 * The re-shape-this-view actions above "Open in People" are
 * `variant="default"` (this app's secondary-button convention, see
 * DeleteButton.tsx/RefPickerField.tsx) precisely because they don't leave
 * the tree the way that filled button does. */
function PersonCard({
  person, onOpen, onClose, onMakeRoot, canMakeRoot,
  showSpouseControl, spousesShown, onToggleSpouses, hasSpouses, expandingSpouses,
}: PersonCardProps) {
  useDisplayFormatVersion();
  const name = [person.profile?.name_given, person.profile?.name_surname].filter(Boolean).join(" ") || "(unnamed person)";
  return (
    <ChartDetailsCard title={name} closeLabel={t("Close person details")} onClose={onClose}>
      <Group gap="xs" mb="xs">
        <Badge size="xs" variant="light" color="gray">{person.gramps_id}</Badge>
        {lifeEventDate(person, "birth") && <Badge size="xs" variant="light">*{lifeEventDate(person, "birth")}</Badge>}
        {lifeEventDate(person, "death") && <Badge size="xs" variant="light">†{lifeEventDate(person, "death")}</Badge>}
      </Group>
      <Stack gap={4} mb={4}>
        <Button size="xs" fullWidth variant="default" onClick={onMakeRoot} disabled={!canMakeRoot}>
          {t("Make this person the root")}
        </Button>
        {showSpouseControl && (
          <Button size="xs" fullWidth variant="default" onClick={onToggleSpouses} disabled={!hasSpouses} loading={expandingSpouses}>
            {spousesShown ? t("Hide spouses") : t("Show spouses")}
          </Button>
        )}
      </Stack>
      <Button size="xs" fullWidth onClick={onOpen}>{t("Open in People")}</Button>
    </ChartDetailsCard>
  );
}
