// The Gramplet editor's "try it on" line, above the code on its Code tab:
// which list the run pretends to be on, which of its records are selected
// there, and which filter is applied. Gramplets read that context through
// get_selected()/get_selection()/get_filter() (and desktop-style
// self.get_active()), which the editor otherwise couldn't test at all --
// it's a dialog, not a list. Starts from the list open behind the editor
// (readMainViewContext()), the same context a Gramplet window would get.
import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Loader, MultiSelect, Select } from "@mantine/core";
import { getToken } from "../auth/auth";
import { pickerResultLabel } from "../components/RefPickerField";
import { builtinRules } from "../data/builtinRules";
import { namespaceForViewKey } from "../data/gqlFilterPresets";
import { fetchPage } from "../store/api";
import { getHiddenBuiltinIds, withBuiltinSavedFilters } from "../store/builtinSavedFilters";
import { buildContextPresets, SAVED_FILTER_PRESET_PREFIX } from "../store/contextPresets";
import { customRuleAsPreset, refreshCustomRules, type CustomRule } from "../store/customRuleMedia";
import { useListSearch } from "../store/listSearch";
import { fetchSavedFilters, type SavedFilter } from "../store/savedFilterMedia";
import { getHomePersonHandle } from "../store/homePersonPreference";
import { getViewStore } from "../store/registry";
import { VIEWS, type ViewConfig } from "../store/views";
import { t } from "../i18n/i18n";
import type { MainViewContext } from "./grampletContext";

/** What the editor's run sees as its list. `handles[0]` is get_selected()'s
 * record; all of them are get_selection(). */
export interface GrampletTestContext {
  viewKey: string | null;
  handles: string[];
  /** The Filter menu's value: NO_FILTER, CURRENT_FILTER or a preset id. */
  filterChoice: string;
  /** The where expression that choice stands for, or null for none. */
  whereExpr: string | null;
  /** Set while `handles` is still waiting for its default record (see
   * defaultHandle()): at the start, and after choosing another list. Not
   * after the user empties Selected themselves. */
  needsDefault?: boolean;
}

const NO_LIST = "";
const NO_FILTER = "none";
const CURRENT_FILTER = "current";
const RULE_PREFIX = "rule:";
/** A list can have thousands of records selected; the editor starts with
 * at most this many of them (each is a chip in the Selected box). */
const MAX_DEFAULT_SELECTED = 20;

/** The starting context: the list behind the editor, if the Gramplet can
 * be used there and something is selected or filtered on it, else People
 * (or the first list it can be used on). With nothing selected, the
 * Selected box gets a default record (defaultHandle()). */
export function initialTestContext(
  main: MainViewContext,
  allowedTypes: readonly string[],
): GrampletTestContext {
  if (main.viewKey && allowedTypes.includes(main.viewKey) && (main.selectedHandle || main.whereExpr)) {
    const handles = [
      ...(main.selectedHandle ? [main.selectedHandle] : []),
      ...main.selectedHandles.filter((h) => h !== main.selectedHandle),
    ].slice(0, MAX_DEFAULT_SELECTED);
    return {
      viewKey: main.viewKey,
      handles,
      filterChoice: main.whereExpr ? CURRENT_FILTER : NO_FILTER,
      whereExpr: main.whereExpr,
      needsDefault: handles.length === 0,
    };
  }
  const viewKey = allowedTypes.includes("person") ? "person" : allowedTypes[0] ?? null;
  return { viewKey, handles: [], filterChoice: NO_FILTER, whereExpr: null, needsDefault: viewKey !== null };
}

/** A record to try a Gramplet on before anything is picked, for any list:
 * the record selected on that list in the app (even if it isn't the one
 * open now), else for People the Home person, else the list's first record
 * in its usual order. Null for an empty list. */
async function defaultHandle(view: ViewConfig): Promise<string | null> {
  const selected = getViewStore(view.key).getSnapshot().selectedHandle;
  if (selected) return selected;
  const token = await getToken();
  const home = view.key === "person" ? getHomePersonHandle() : null;
  if (home) {
    // The Home person may have been deleted, or picked in another tree.
    const { page } = await fetchPage(view, token, null, false, `handle == "${home}"`, undefined, 1);
    if (page.items.length > 0) return home;
  }
  const { page } = await fetchPage(view, token, null, false, view.baseFilter ?? null, undefined, 1);
  return page.items[0]?.handle ?? null;
}

export function GrampletTestContextBar({
  value,
  onChange,
  allowedTypes,
  allowNoList,
  main,
}: {
  value: GrampletTestContext;
  onChange: (next: GrampletTestContext) => void;
  allowedTypes: readonly string[];
  allowNoList: boolean;
  /** The list behind the editor, for the "Current filter on ..." choice. */
  main: MainViewContext;
}) {
  const view = value.viewKey ? VIEWS.find((v) => v.key === value.viewKey) ?? null : null;

  // The Gramplet's Views can change on the Settings tab: a list it can no
  // longer be used on falls back to one it can.
  useEffect(() => {
    if (value.viewKey === null ? allowNoList : allowedTypes.includes(value.viewKey)) return;
    onChange(initialTestContext(main, allowedTypes));
  }, [allowedTypes, allowNoList]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickedByList = useRef(new Map<string, string[]>());

  // Fills in the default record (see defaultHandle()).
  useEffect(() => {
    if (!view || !value.needsDefault) return;
    let cancelled = false;
    defaultHandle(view)
      .then((handle) => {
        if (!cancelled) onChange({ ...value, handles: handle ? [handle] : [], needsDefault: false });
      })
      .catch(() => {
        if (!cancelled) onChange({ ...value, needsDefault: false });
      });
    return () => {
      cancelled = true;
    };
  }, [view, value.needsDefault]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Selected records ---
  const [query, setQuery] = useState("");
  const { items, loading } = useListSearch(view ?? VIEWS[0], query, { enabled: !!view });
  // Labels of every record shown so far, so a chip keeps its name after
  // the search that found it changes.
  const [labels, setLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!view || items.length === 0) return;
    setLabels((prev) => ({ ...prev, ...Object.fromEntries(items.map((item) => [item.handle, pickerResultLabel(view.key, item)])) }));
  }, [items, view]);
  // The starting selection came from the list as handles only.
  const unlabeled = value.handles.filter((h) => !(h in labels));
  useEffect(() => {
    if (!view || unlabeled.length === 0) return;
    let cancelled = false;
    const whereExpr = `handle in [${unlabeled.map((h) => `"${h}"`).join(", ")}]`;
    getToken()
      .then((token) => fetchPage(view, token, null, false, whereExpr, undefined, unlabeled.length))
      .then(({ page }) => {
        if (cancelled) return;
        setLabels((prev) => ({
          ...prev,
          ...Object.fromEntries(unlabeled.map((h) => {
            const item = page.items.find((i) => i.handle === h);
            return [h, item ? pickerResultLabel(view.key, item) : h];
          })),
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [view, unlabeled.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const recordOptions = useMemo(() => {
    const seen = new Set<string>();
    return [...value.handles, ...items.map((item) => item.handle)].flatMap((h) => {
      if (seen.has(h)) return [];
      seen.add(h);
      return [{ value: h, label: labels[h] ?? "…" }];
    });
  }, [value.handles, items, labels]);

  // --- Filters: the list's saved filters, built-in filters and Custom
  // Rules that need nothing filled in, as the list's Filters menu has them.
  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>([]);
  const [customRules, setCustomRules] = useState<CustomRule[]>([]);
  useEffect(() => {
    fetchSavedFilters().then(setSavedFilters).catch((err) => console.error("[gramplets] failed to load saved filters", err));
    refreshCustomRules().then(setCustomRules).catch((err) => console.error("[gramplets] failed to load custom rules", err));
  }, []);
  const namespace = value.viewKey ? namespaceForViewKey(value.viewKey) : undefined;
  const filterPresets = useMemo(() => {
    const all = withBuiltinSavedFilters(savedFilters);
    const base = [...builtinRules, ...customRules.map(customRuleAsPreset)];
    return { all, compiled: new Map(buildContextPresets(base, all).map((p) => [p.id, p] as const)) };
  }, [savedFilters, customRules]);
  const filterData = useMemo(() => {
    const top = [{ value: NO_FILTER, label: t("No filter") }];
    if (main.whereExpr && main.viewKey === value.viewKey && main.viewLabel) {
      top.push({ value: CURRENT_FILTER, label: t("Current filter on {0}").replace("{0}", t(main.viewLabel)) });
    }
    if (!namespace) return top;
    const hidden = getHiddenBuiltinIds();
    const usable = (f: SavedFilter) => {
      const preset = filterPresets.compiled.get(SAVED_FILTER_PRESET_PREFIX + f.id);
      return f.namespace === namespace && preset && !preset.unavailableReason;
    };
    const own = filterPresets.all.filter((f) => !f.origin && usable(f));
    const builtins = filterPresets.all.filter((f) => f.origin && usable(f) && !(f.origin === "builtin" && hidden.has(f.id)));
    const rules = customRules.filter((r) => r.namespace === namespace && !(r.params && r.params.length > 0));
    const option = (f: SavedFilter) => ({ value: SAVED_FILTER_PRESET_PREFIX + f.id, label: f.name });
    return [
      ...top,
      ...(own.length > 0 ? [{ group: t("Saved filters"), items: own.map(option) }] : []),
      ...(builtins.length > 0 ? [{ group: t("Built-in filters"), items: builtins.map(option) }] : []),
      ...(rules.length > 0 ? [{ group: t("Custom Rules"), items: rules.map((r) => ({ value: RULE_PREFIX + r.id, label: r.name })) }] : []),
    ];
  }, [main, value.viewKey, namespace, filterPresets, customRules]);

  function chooseFilter(choice: string | null) {
    const filterChoice = choice ?? NO_FILTER;
    let whereExpr: string | null = null;
    if (filterChoice === CURRENT_FILTER) whereExpr = main.whereExpr;
    else if (filterChoice.startsWith(SAVED_FILTER_PRESET_PREFIX)) whereExpr = filterPresets.compiled.get(filterChoice)?.expr ?? null;
    else if (filterChoice.startsWith(RULE_PREFIX)) whereExpr = customRules.find((r) => RULE_PREFIX + r.id === filterChoice)?.whereExpr ?? null;
    onChange({ ...value, filterChoice, whereExpr });
  }

  const listOptions = [
    ...(allowNoList ? [{ value: NO_LIST, label: t("No list") }] : []),
    ...VIEWS.filter((v) => allowedTypes.includes(v.key)).map((v) => ({ value: v.key, label: t(v.label) })),
  ];

  return (
    <Group gap="sm" align="flex-end" wrap="nowrap">
      <Select
        size="xs"
        label={t("Run on list")}
        description={t("What get_selected() and get_filter() see")}
        data={listOptions}
        value={value.viewKey ?? NO_LIST}
        onChange={(key) => {
          setQuery("");
          // Each list keeps its own Selected while the editor is open, so
          // switching back brings back what was picked there.
          if (value.viewKey) pickedByList.current.set(value.viewKey, value.handles);
          const kept = key ? pickedByList.current.get(key) : undefined;
          onChange({ viewKey: key || null, handles: kept ?? [], filterChoice: NO_FILTER, whereExpr: null, needsDefault: !!key && !kept });
        }}
        allowDeselect={false}
        w={180}
        style={{ flexShrink: 0 }}
      />
      <MultiSelect
        size="xs"
        label={t("Selected")}
        description={t("The first one is get_selected(); all of them are get_selection()")}
        placeholder={view ? t("Search {0}…").replace("{0}", t(view.label)) : undefined}
        disabled={!view}
        data={recordOptions}
        value={value.handles}
        onChange={(handles) => onChange({ ...value, handles, needsDefault: false })}
        searchable
        searchValue={query}
        onSearchChange={setQuery}
        // The server already searched; don't filter its matches again.
        filter={({ options }) => options}
        hidePickedOptions
        nothingFoundMessage={query.trim() ? (loading ? undefined : t("No matches")) : undefined}
        rightSection={loading ? <Loader size={12} /> : undefined}
        clearable
        style={{ flex: 1, minWidth: 0 }}
      />
      <Select
        size="xs"
        label={t("Filter")}
        description={t("What get_filter() sees")}
        disabled={!view}
        data={filterData}
        value={view ? value.filterChoice : NO_FILTER}
        onChange={chooseFilter}
        allowDeselect={false}
        searchable
        w={220}
        style={{ flexShrink: 0 }}
      />
    </Group>
  );
}
