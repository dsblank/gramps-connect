import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActionIcon, Button, CloseButton, Group, SegmentedControl, Text, Title, Tooltip, VisuallyHidden } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { namespaceForViewKey, type GqlFilterPreset } from "../data/gqlFilterPresets";
import { builtinRules } from "../data/builtinRules";
import { customRuleAsPreset, getCachedCustomRules } from "../store/customRuleMedia";
import { buildContextPresets } from "../store/contextPresets";
import { getCachedSavedFilters } from "../store/savedFilterMedia";
import { withBuiltinSavedFilters } from "../store/builtinSavedFilters";
import { getFilterPickerState, setFilterPickerState } from "../store/filterPickerState";
import { countRules, createEmptyTree } from "../store/goqlFilterTree";
import { peopleInTree, summarizeFilterTree } from "../store/filterTreeSummary";
import { usePersonLabels } from "../store/personLabels";
import { subscribeFilterRuleRequests, takeFilterRuleRequest, type FilterRuleRequest } from "../store/filterPickerRequests";
import { getViewStore } from "../store/registry";
import { getHomePersonHandle, setHomePersonHandle } from "../store/homePersonPreference";
import { resolveHomeFamily, setHomeFamilyHandle } from "../store/homeFamilyPreference";
import { formatHash } from "../hash";
import { FAMILY_VIEW, PERSON_VIEW, type ViewConfig } from "../store/views";
import { useViewMode, viewLabel } from "../store/viewMode";
import { t } from "../i18n/i18n";
import { FilterPickerDialog } from "./FilterPickerDialog";
import { CardSort } from "./CardSort";
import { ColumnSettingsDialog } from "./ColumnSettingsDialog";
import { goqlNamespaceForEndpoint } from "../store/goqlCompletion";
import { useShowsCards } from "../store/listLayout";
import { setMediaListMode, useMediaListMode, type MediaListMode } from "../store/mediaListMode";
import { setPlaceListMode, usePlaceListMode, type PlaceListMode } from "../store/placeListMode";

/** Row above FilterBar's search box, spanning just the list panel (App.tsx
 * mounts this inside the same Box as FilterBar/DataTable, not the aside) --
 * the view's plural label (e.g. "People", "Places"), plus a "Filters"
 * trigger right after it for any view whose GOQL namespace has presets
 * (see gqlFilterPresets.ts's namespaceForViewKey). People and
 * Families also get a "Go to home person/family" button at the far right
 * (HomePersonButton, HomeFamilyButton below),
 * a list of cards what it's sorted by (CardSort.tsx), and every list a gear after it for its Columns dialog.
 * The per-type "Add a new person"/"Start a discussion" action used to live
 * here too; it now lives beside RelatedPanel's own Edit/Delete/etc row
 * instead (see related/AddButton.tsx's own doc comment for why). */
export function ListHeader({ view }: { view: ViewConfig }) {
  const simple = useViewMode() === "simple";
  const [filtersOpen, setFiltersOpen] = useState(false);
  // A rule from the selection pane's "Filter by relatives"
  // (filterPickerRequests.ts): opens the dialog, which adds it.
  const [addRule, setAddRule] = useState<FilterRuleRequest | null>(null);
  useEffect(() => subscribeFilterRuleRequests(() => {
    const request = takeFilterRuleRequest(view.key);
    if (!request) return;
    setAddRule(request);
    setFiltersOpen(true);
  }), [view.key]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  // Bumped by handleClear() below purely to force a re-render after it
  // updates filterPickerState.ts (a plain module-level Map, not itself
  // reactive) -- same reason clicking a dialog Apply/close already forces
  // one via setFiltersOpen, see that state's own doc comment.
  const [, forceRerender] = useState(0);
  const namespace = namespaceForViewKey(view.key);
  const mediaMode = useMediaListMode();
  const placeMode = usePlaceListMode();
  const showsCards = useShowsCards(view.key);
  // The tree last applied (filterPickerState.ts), only while a filter is
  // applied: a clear from elsewhere (a person link, an Activity step)
  // leaves the stored tree behind. Following pickerExpr re-renders this
  // when one is applied or cleared.
  const viewStore = getViewStore(view.key);
  const filterApplied = useSyncExternalStore(viewStore.subscribe, () => viewStore.getSnapshot().pickerExpr !== null);
  const appliedTree = namespace && filterApplied ? getFilterPickerState(view.key, namespace).tree : null;
  const activeCount = appliedTree ? countRules(appliedTree) : 0;
  // Human-readable ("Females AND (Widowed OR Divorced)"), not the compiled
  // GOQL -- resolves each rule against built-in presets plus whatever
  // Custom Rules FilterPickerDialog.tsx last fetched into its shared cache
  // (customRuleMedia.ts's getCachedCustomRules()), so a tree referencing
  // one still labels it correctly here without this component fetching
  // anything of its own. Same "good enough, not perfectly reactive"
  // tradeoff activeCount above already accepts.
  // Names for the people a Relationships rule holds (by handle), loaded
  // once and re-rendered when they arrive.
  const summaryPresets = activeCount > 0 && namespace
    ? withContextPresets([...builtinRules, ...getCachedCustomRules().map(customRuleAsPreset)])
    : [];
  const personLabelOf = usePersonLabels(appliedTree && activeCount > 0 ? peopleInTree(appliedTree, summaryPresets) : []);
  const summary = activeCount > 0 && appliedTree
    ? summarizeFilterTree(appliedTree, summaryPresets, personLabelOf)
    : "";

  // Clears filterPickerState.ts optimistically (so the badge/dialog reset
  // immediately, no need to wait on a network round trip) and fires the
  // actual store-level clear in the background -- the same "clear the box,
  // then apply(null)" shape FilterBar.tsx's own CloseButton already uses.
  // A rare failure here just gets logged, matching how ViewStore itself
  // logs its own background-fill failures rather than surfacing every one
  // through visible UI.
  function handleClear() {
    if (!namespace) return;
    setFilterPickerState(view.key, createEmptyTree(namespace));
    forceRerender((n) => n + 1);
    getViewStore(view.key).clearPickerFilter().catch((err) => {
      console.error(`[${view.label}] clearing the Filters picker failed`, err);
    });
  }

  return (
    <Group justify="space-between" mb="sm" wrap="nowrap">
      <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
        <Title order={4} style={{ flexShrink: 0 }}>{t(viewLabel(view))}</Title>
        {/* A filter that's on stays visible, so it can be cleared. */}
        {namespace && (!simple || activeCount > 0) && (
          <Button
            size="xs"
            variant={activeCount > 0 ? "light" : "subtle"}
            onClick={() => setFiltersOpen(true)}
            style={{ flexShrink: 0 }}
          >
            {t("Filters")}{activeCount > 0 ? ` (${activeCount})` : ""}
          </Button>
        )}
        {namespace && activeCount > 0 && (
          <CloseButton size="sm" onClick={handleClear} aria-label={t("Clear filters")} style={{ flexShrink: 0 }} />
        )}
        {namespace && activeCount > 0 && summary && (
          <Tooltip label={summary} multiline w={320} withArrow>
            <Text size="xs" c="dimmed" truncate style={{ minWidth: 0 }}>
              {summary}
            </Text>
          </Tooltip>
        )}
      </Group>
      <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
        {showsCards && <CardSort view={view} />}
        {view.key === "person" && !simple && <HomePersonButton />}
        {view.key === "family" && <HomeFamilyButton />}
        {view.key === "media" && <MediaModeSwitch />}
        {view.key === "place" && <PlaceModeSwitch />}
        {/* Columns are the table's; the folders and tree modes have none. */}
        {!simple && goqlNamespaceForEndpoint(view.endpoint) && !(view.key === "media" && mediaMode === "folders") && !(view.key === "place" && placeMode === "tree") && (
          <ColumnsButton onClick={() => setColumnsOpen(true)} />
        )}
      </Group>
      <ColumnSettingsDialog view={view} opened={columnsOpen} onClose={() => setColumnsOpen(false)} />
      {namespace && (
        <FilterPickerDialog
          opened={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          viewKey={view.key}
          viewLabel={view.label}
          namespace={namespace}
          addRule={addRule}
        />
      )}
    </Group>
  );
}

const modeIcon = (children: ReactNode) => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const LIST_ICON = modeIcon(<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />);

/** Icon-only choice between a list's ways of showing itself, each with a
 * tooltip: the Media list's folders, the Places list's tree. */
function ListModeSwitch<M extends string>({ value, onChange, options }: { value: M; onChange: (mode: M) => void; options: { value: M; label: string; icon: ReactNode }[] }) {
  return (
    <SegmentedControl
      size="xs"
      value={value}
      onChange={(next) => onChange(next as M)}
      data={options.map((o) => ({
        value: o.value,
        label: (
          <Tooltip label={o.label} openDelay={400}>
            <span style={{ display: "inline-flex" }}>
              {o.icon}
              <VisuallyHidden>{o.label}</VisuallyHidden>
            </span>
          </Tooltip>
        ),
      }))}
    />
  );
}

/** The Media list as a table or as folders (MediaFolders.tsx). */
function MediaModeSwitch() {
  const mode = useMediaListMode();
  return (
    <ListModeSwitch<MediaListMode>
      value={mode}
      onChange={setMediaListMode}
      options={[
        { value: "folders", label: t("Show as folders"), icon: modeIcon(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />) },
        { value: "list", label: t("Show as a list"), icon: LIST_ICON },
      ]}
    />
  );
}

/** The Places list as a table or as a hierarchy of places inside places
 * (PlacesTree.tsx). In the same order as the Media switch, so the list
 * option sits next to the Columns button it brings back. */
function PlaceModeSwitch() {
  const mode = usePlaceListMode();
  return (
    <ListModeSwitch<PlaceListMode>
      value={mode}
      onChange={setPlaceListMode}
      options={[
        { value: "tree", label: t("Show as hierarchy"), icon: modeIcon(<><rect x="3" y="3" width="7" height="5" rx="1" /><rect x="14" y="10" width="7" height="5" rx="1" /><rect x="14" y="17" width="7" height="5" rx="1" /><path d="M6.5 8v4.5a1 1 0 0 0 1 1H14M6.5 12v6.5a1 1 0 0 0 1 1H14" /></>) },
        { value: "list", label: t("Show as a list"), icon: LIST_ICON },
      ]}
    />
  );
}

/** Opens the list's Columns dialog (ColumnSettingsDialog.tsx). */
function ColumnsButton({ onClick }: { onClick: () => void }) {
  const label = t("Columns");
  return (
    <Tooltip label={label} openDelay={400}>
      <ActionIcon variant="subtle" color="gray" onClick={onClick} aria-label={label}>
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </ActionIcon>
    </Tooltip>
  );
}

/** Selects the home person (homePersonPreference.ts) in the People list,
 * the same hash navigation a Home-page link uses. With no home person yet,
 * it makes the selected person the home person instead, as Gramps' Edit >
 * Set Home Person does, so nobody has to go to the Home page for it. Read
 * at render, and again when the selection (the URL) changes. */
function HomePersonButton() {
  const [, setTick] = useState(0);
  // The list's own selection, not the address: the list selects its first
  // row by itself without putting it in the address.
  const store = getViewStore(PERSON_VIEW.key);
  const listSelected = useSyncExternalStore(store.subscribe, () => store.getSnapshot().selectedHandle);
  const handle = getHomePersonHandle();
  const selected = handle ? null : listSelected;
  const label = handle
    ? t("Go to home person")
    : selected
      ? t("Make the selected person the home person")
      : t("No home person set (select someone to make them the home person)");
  return (
    <HouseButton
      label={label}
      disabled={!handle && !selected}
      onClick={() => {
        if (handle) window.location.hash = formatHash({ viewKey: "person", handle });
        else if (selected) {
          setHomePersonHandle(selected);
          setTick((n) => n + 1);
        }
      }}
    />
  );
}

/** The same for the home family (homeFamilyPreference.ts). Its first
 * value comes from the server, so the handle is looked up here, and again
 * on the click in case that failed. */
function HomeFamilyButton() {
  // undefined: still being looked up, or couldn't be.
  const [handle, setHandle] = useState<string | null | undefined>(undefined);
  const store = getViewStore(FAMILY_VIEW.key);
  const selected = useSyncExternalStore(store.subscribe, () => store.getSnapshot().selectedHandle);
  useEffect(() => {
    let cancelled = false;
    resolveHomeFamily().then((h) => {
      if (!cancelled) setHandle(h);
    }).catch((err) => console.error("home family lookup failed", err));
    return () => {
      cancelled = true;
    };
  }, []);

  async function goOrSet() {
    try {
      let family = await resolveHomeFamily();
      if (family) window.location.hash = formatHash({ viewKey: "family", handle: family });
      else if (selected) setHomeFamilyHandle(family = selected);
      setHandle(family);
    } catch (err) {
      notifications.show({ color: "red", message: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <HouseButton
      label={handle !== null
        ? t("Go to home family")
        : selected
          ? t("Make the selected family the home family")
          : t("No home family set (select a family to make it the home family)")}
      disabled={handle === null && !selected}
      onClick={() => void goOrSet()}
    />
  );
}

function HouseButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <Tooltip label={label} openDelay={400}>
      <ActionIcon
        variant="subtle"
        color="gray"
        data-disabled={disabled || undefined}
        onClick={onClick}
        aria-label={label}
        style={{ flexShrink: 0 }}
      >
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 11.5 12 4l9 7.5" />
          <path d="M5.5 9.5V20h13V9.5" />
          <path d="M10 20v-5.5h4V20" />
        </svg>
      </ActionIcon>
    </Tooltip>
  );
}

/** For the summary's labels only -- the "Matches saved filter" names come
 * from whatever the Filters dialog last fetched. */
function withContextPresets(base: GqlFilterPreset[]): GqlFilterPreset[] {
  return [...base, ...buildContextPresets(base, withBuiltinSavedFilters(getCachedSavedFilters()))];
}
