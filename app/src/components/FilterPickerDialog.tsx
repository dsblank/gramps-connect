import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useDebouncedValue } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import {
  Alert, Anchor, Button, Checkbox, CloseButton, Collapse, Combobox, Divider, Group, Modal, NumberInput, Pill, ScrollArea, Select,
  SegmentedControl, Stack, Text, Textarea, TextInput, Tooltip, type ScrollAreaAutosizeProps,
} from "@mantine/core";
import { SelectOrEnter } from "./SelectOrEnter";
import {
  type GqlFilterCategory, type GqlFilterNamespace, type GqlFilterParam, type GqlFilterPreset,
  type GqlPresetParam,
} from "../data/gqlFilterPresets";
import { GRAMPS_TYPE_TABLES } from "../data/grampsTypeTables";
import { builtinRules } from "../data/builtinRules";
import { MAX_RULE_PEOPLE, PEOPLE_GROUPS, isPeopleStart, parseRuleStart } from "../data/rulePeople";
import { handlesInPeopleValue, ruleStartText } from "../store/filterTreeSummary";
import { getPersonLabel, rememberPersonLabel, usePersonLabels } from "../store/personLabels";
import { PERSON_VIEW } from "../store/views";
import { RecordPicker } from "./RecordPicker";
import { pickerResultLabel } from "./RefPickerField";
import { FilterCombineError } from "../store/goqlFilterCombiner";
import {
  addRuleGroup, addRuleRow, combineFilterTree, countRules, createEmptyTree, createRuleRow,
  removeNode, setConnector, toggleNegate, updateRowValues,
  type FilterConnector, type FilterRuleGroup, type FilterRuleRow, type FilterTree, type FilterTreeNode,
} from "../store/goqlFilterTree";
import { formatWhereExpr } from "../store/formatWhereExpr";
import { buildContextPresets, SAVED_FILTER_PRESET_PREFIX } from "../store/contextPresets";
import { getBookmarksVersion, loadBookmarks, subscribeBookmarks } from "../store/bookmarks";
import { getToken } from "../auth/auth";
import { getFilterPickerState, setFilterPickerState } from "../store/filterPickerState";
import type { FilterRuleRequest } from "../store/filterPickerRequests";
import { summarizeFilterTree } from "../store/filterTreeSummary";
import { logActivity } from "../store/activityLog";
import {
  customRuleAsPreset, refreshCustomRules, removeCustomRule, saveCustomRuleManifest,
  setCachedCustomRules, uploadCustomRule, validateWhereExpr, type CustomRule,
} from "../store/customRuleMedia";
import {
  fetchSavedFilters, removeSavedFilter, saveSavedFilterManifest, uploadSavedFilter, type SavedFilter,
} from "../store/savedFilterMedia";
import { confirmDialog } from "../store/confirmDialog";
import {
  builtinChangedSinceEdit, builtinHash, findBuiltinSavedFilter, getHiddenBuiltinIds, setBuiltinHidden,
  showAllBuiltins, withBuiltinSavedFilters,
} from "../store/builtinSavedFilters";
import { getSearchHelp } from "../store/searchHelp";
import { viewForNamespace } from "../store/views";
import { ColumnRefError, columnRefsToIds, columnRefsToTitles, expandColumnRefs } from "../store/goqlColumnRefs";
import { useViewStore } from "../hooks/useViewStore";
import { getViewStore } from "../store/registry";
import { t, N_ } from "../i18n/i18n";
import { InfoButton } from "./InfoButton";
import { SearchHelpDialog } from "./SearchHelpDialog";
import { GoqlCompletionDropdown, useGoqlCompletion, COMPLETION_Z_INDEX } from "./goqlCompletion/useGoqlCompletion";
import { maskTemplateFields } from "../store/goqlLocate";
import { newId } from "../newId";
import { LIST_ENV_NAMES } from "../store/goqlEnvNames";


/** A sentence-start capital, for a reason written to follow "because". */
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const CATEGORIES: GqlFilterCategory[] = ["Relationships", "Dates", "Properties", "Associations", "Tags", "Privacy", "Saved filters", "Custom"];

/** "Choose a filter…"'s own explicit "nothing loaded" entry -- lets
 * that choice be made right there, rather than only reachable via the
 * bottom "Clear" button. Not a real Media handle, so it can't collide
 * with one. */
const EMPTY_SAVED_FILTER_VALUE = "__empty__";

/** "Choose a filter…" lists single rules too (issue #60): picking one is
 * using that rule on its own, no filter to build first. Their values are
 * this prefix plus the preset id -- never a Media handle, which is hex. */
const RULE_VALUE_PREFIX = "rule:";

/** A built-in saved filter not edited on this tree has no handle; its
 * "Choose a filter…" value is this prefix plus its id. */
const BUILTIN_VALUE_PREFIX = "builtin:";

/** The rule `tree` consists of, when it's exactly one plain rule (not
 * negated, alone in a non-negated root) -- what picking a rule from
 * "Choose a filter…" makes, so the dropdown can keep showing that rule
 * and switching to another doesn't ask to discard anything. */
function singleRuleOf(tree: FilterTree): FilterRuleRow | undefined {
  const { root } = tree;
  if (root.negate || root.children.length !== 1) return undefined;
  const only = root.children[0];
  return only.kind === "rule" && !only.negate ? only : undefined;
}

type Preview = { ok: true; whereExpr: string } | { ok: false; message: string } | null;

/** Applies one tree-mutation helper (goqlFilterTree.ts) and commits the
 * result -- every control in the tree editor below (a checkbox, a move/
 * remove button, a picked preset) goes through this same shape, never
 * touching `tree` directly. */
type Mutate = (fn: (tree: FilterTree) => FilterTree) => void;

interface FilterPickerDialogProps {
  opened: boolean;
  onClose: () => void;
  viewKey: string;
  /** For the title ("Filters — People") -- ViewConfig.label. */
  viewLabel: string;
  namespace: GqlFilterNamespace;
  /** A rule to add to the filter already applied, from the selection
   * pane's "Filter by relatives" (filterPickerRequests.ts, taken by
   * ListHeader.tsx). Added once per `id`. */
  addRule?: FilterRuleRequest | null;
}

/** The id of a rule just added by "Filter by relatives", so its row can
 * scroll into view and stand out for a moment. */
const FreshRuleContext = createContext<string | null>(null);

/** How long a rule added by "Filter by relatives" stays highlighted. */
const FRESH_RULE_MS = 2500;

/** The dialog's scrolling body: up and down only. Mantine's auto-sizing
 * ScrollArea gives its content `min-width: min-content`, so one wide row
 * (a long person's name) widened the whole body past the dialog and
 * scrolled it sideways, cutting off both edges. Without it the rows fit
 * the dialog and a long name is shortened with "…" instead. */
function VerticalScrollArea(props: ScrollAreaAutosizeProps) {
  return <ScrollArea.Autosize {...props} scrollbars="y" styles={{ content: { minWidth: 0 } }} />;
}

/** The "Filters" trigger's dialog: one continuous, always-editable
 * `FilterTree` editor (AND/OR rule groups, inline NOT on any rule or
 * rule group, nesting), plus loading/saving it as a named Saved Filter.
 *
 * This went through several rounds that split it into separate "modes"
 * (a quick single-rule picker kept apart from the tree editor, kept
 * apart from a Saved Filter loader) before settling back here, on
 * review: the split picker reimplemented a worse version of what
 * "+ Add rule" already did (it never rendered a parameterized preset's
 * value inputs, so a rule like "Birth year between" could be picked but
 * never made valid), and kept Saved-Filter editing from working without
 * a bolted-on bridge between panels. One editor, with Save/Load above
 * it, avoids both: there's only one place a rule is ever added, so
 * `RowView`'s param inputs are always reachable, and loading a filter
 * just means the editor now shows it -- editing it directly and clicking
 * "Update" needs no separate step. See project_saved_filters_persistence_plan.md.
 *
 * `savedFilterHandle`/`savedFilterName` track which Saved Filter (if
 * any) is currently loaded. Loading sets them; an ordinary tree edit
 * (`mutate`) deliberately leaves them alone, so editing a loaded filter
 * and clicking "Update" is direct, not a special mode. Only an explicit
 * action breaks the link: loading something else, picking "— Empty —",
 * "Clear", or deleting the loaded filter.
 *
 * Every rule a tree can reference is a *primitive* -- either a built-in
 * GqlFilterPreset (gqlFilterPresets.ts, constant across installs) or a
 * user-authored, persisted Custom Rule (customRuleMedia.ts). Both are
 * adapted into the same GqlFilterPreset shape (customRuleAsPreset()) and
 * merged into one `presets` array -- goqlFilterTree.ts/
 * goqlFilterCombiner.ts never need to know two sources exist. Custom
 * Rules are authored/edited/deleted from their own dedicated
 * `ManageCustomRulesDialog` (below, opened via "Custom rules…") -- the
 * one place raw GOQL entry is allowed at all in this feature, and the
 * *only* place a Custom Rule is created or changed; "+ Add rule" inside
 * the tree editor is a pure picker, nothing more.
 *
 * "+ Add rule" expands its search list inline (never a `Popover`) --
 * AttachControl.tsx's own doc comment covers why a scrollable list of
 * clickable rows misbehaves inside a Popover's outside-click handling,
 * and this is already a Modal, so a second floating layer nested inside
 * it would hit the same problem again. A freshly-empty rule group (the
 * root when the dialog opens with nothing built yet, or one just nested
 * via "+ Add rule group") starts with that list already expanded
 * (`RuleGroupView`'s own `addOpen` default) -- applying a single rule
 * needs no extra click to get there. "Save…"/"Copy…" and the Custom
 * Rules manager, by contrast, each open their own stacked `<Modal>`
 * (`SaveFilterDialog`/`ManageCustomRulesDialog` below).
 *
 * Applies through ViewStore.setPickerFilter()/clearPickerFilter() -- a
 * slot (`pickerExpr`) kept fully independent of FilterBar's own
 * `whereExpr`, so applying here ANDs with (never replaces) whatever's
 * currently typed in the search box, and vice versa. See
 * ViewSnapshot.pickerExpr's doc comment in viewStore.ts.
 *
 * The tree editor, its GOQL preview, and "Custom rules…" all live inside
 * a collapsed-by-default "Edit options" section (`editOptionsOpen`) --
 * picking a Saved Filter or a single rule from the dropdown is the
 * common path and needs none of that visible; it's a click away for
 * anyone building or tweaking a rule. "Delete" (the loaded Saved
 * Filter, not a rule) lives with Clear/Save/Apply in the always-visible
 * button row at the bottom instead, disabled whenever nothing's loaded.
 */
export function FilterPickerDialog({
  opened, onClose, viewKey, viewLabel, namespace, addRule,
}: FilterPickerDialogProps) {
  const snapshot = useViewStore(viewKey);

  // Starts from the tree last applied to this view (filterPickerState.ts),
  // so a remount -- coming back to the view, or an Activity step that
  // re-applies a filter -- opens on the filter that's actually active.
  // Only while a filter is applied: one cleared while this was unmounted
  // leaves its tree behind in that state.
  const [tree, setTreeState] = useState<FilterTree>(() =>
    snapshot.pickerExpr !== null ? getFilterPickerState(viewKey, namespace).tree : createEmptyTree(namespace),
  );
  function setTree(next: FilterTree) {
    setTreeState(next);
  }
  const mutate: Mutate = (fn) => setTree(fn(tree));

  // Which (if any) Saved Filter `tree` is currently loaded from -- see
  // this component's own doc comment for why an ordinary edit leaves
  // this alone rather than clearing it.
  const [savedFilterHandle, setSavedFilterHandle] = useState<string | undefined>(undefined);
  const [savedFilterName, setSavedFilterName] = useState<string | undefined>(undefined);
  // A built-in saved filter loaded as it ships (no handle to track) --
  // store/builtinSavedFilters.ts. Never set together with the handle.
  const [builtinId, setBuiltinId] = useState<string | undefined>(undefined);
  // For callbacks that outlive a render (the Undo notification).
  const builtinIdRef = useRef(builtinId);
  builtinIdRef.current = builtinId;
  // Bumped when a built-in is hidden or shown again, to reread the list.
  const [hiddenVersion, setHiddenVersion] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  // A rule's "Add a person…" search is open (PeopleField).
  const personPickerOpen = useSyncExternalStore(subscribePersonPickers, () => personPickersOpen > 0);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [manageRulesOpen, setManageRulesOpen] = useState(false);
  // Keeps the rule-builder/GOQL/Custom-rules editing surface tucked away
  // by default -- the goal is a quick pick from "Choose a filter…"
  // for the common case, with the full editor a click away for anyone
  // who needs it. Not reset on open/close (the dialog stays mounted the
  // whole time a view has a namespace, see ListHeader.tsx) -- once
  // someone expands it to build/tweak something, it stays expanded for
  // the rest of that session rather than re-hiding their own work.
  const [editOptionsOpen, setEditOptionsOpen] = useState(false);

  // "Filter by relatives": the rule joins the filter already applied (not
  // whatever was left unapplied in here), in the root group, and the
  // builder opens on it. A loaded saved filter stays linked only if it is
  // what's applied, so "Update" can't write the new rule into a different
  // one.
  const [freshRuleId, setFreshRuleId] = useState<string | null>(null);
  const addedRuleIds = useRef(new Set<number>());
  useEffect(() => {
    if (!addRule || addedRuleIds.current.has(addRule.id)) return;
    addedRuleIds.current.add(addRule.id);
    const applied = snapshot.pickerExpr !== null ? getFilterPickerState(viewKey, namespace).tree : createEmptyTree(namespace);
    if (JSON.stringify(applied) !== JSON.stringify(tree)) {
      setSavedFilterHandle(undefined);
      setSavedFilterName(undefined);
      setBuiltinId(undefined);
    }
    const row = createRuleRow(addRule.presetId, addRule.values);
    const kept = applied.root.children.filter(
      (n) => !(addRule.replacing && n.id === addRule.replacing),
    );
    setTree({ ...applied, root: { ...applied.root, children: [...kept, row] } });
    setEditOptionsOpen(true);
    setFreshRuleId(row.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addRule?.id]);
  useEffect(() => {
    if (!freshRuleId) return;
    const timer = setTimeout(() => setFreshRuleId(null), FRESH_RULE_MS);
    return () => clearTimeout(timer);
  }, [freshRuleId]);
  // True while handleSelectSavedFilter's own confirmDialog() is pending
  // -- that confirm is a single, app-wide Modal (ConfirmDialogHost.tsx),
  // mounted entirely outside this component, so there's no other way for
  // this Modal to know one is open. Same reasoning as
  // saveDialogOpen/manageRulesOpen's own closeOnEscape guard below:
  // without it, Escape while the confirm is up would close both it and
  // this whole Filters dialog in the same keypress.
  const [confirmPending, setConfirmPending] = useState(false);

  const [customRules, setCustomRules] = useState<CustomRule[]>([]);
  // The tree's own Saved Filters (edited built-ins included); the
  // built-ins are merged in below (allSavedFilters).
  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>([]);
  const allSavedFilters = useMemo(() => withBuiltinSavedFilters(savedFilters), [savedFilters]);
  // The saved filter `tree` was loaded from, built-in or the tree's own.
  const loaded = savedFilterHandle
    ? allSavedFilters.find((f) => f.handle === savedFilterHandle)
    : builtinId ? allSavedFilters.find((f) => f.origin === "builtin" && f.id === builtinId) : undefined;

  // Refetched every time the dialog opens (not just once on mount) -- a
  // Custom Rule or Saved Filter another tab/session created since this
  // one last opened it should show up without a full page reload.
  useEffect(() => {
    if (!opened) return;
    refreshCustomRules().then(setCustomRules).catch((err) => console.error("[filters] failed to load custom rules", err));
    fetchSavedFilters().then(setSavedFilters).catch((err) => console.error("[filters] failed to load saved filters", err));
    getToken()
      .then((token) => loadBookmarks(token))
      .catch((err) => console.error("[filters] failed to load bookmarks", err));
  }, [opened]);
  // Rebuilds the Bookmarked rules once the bookmarks arrive (or change).
  const bookmarksVersion = useSyncExternalStore(subscribeBookmarks, getBookmarksVersion);

  // Built-in presets (constant) plus every Custom Rule, adapted into the
  // same shape -- see this component's own doc comment. Not namespace-
  // filtered here; RowView/PresetSearchList each already do their own
  // namespace filtering, and combineFilterTree only ever resolves the
  // ids a tree actually references.
  // Plus the rules built from app state (Bookmarked, Home person, Matches
  // saved filter -- store/contextPresets.ts). The home person is read on
  // each open; it can only change on the Home page. The saved filter
  // being edited can't match itself, so its own rule is shown greyed out.
  const presets = useMemo(
    () => {
      const base = [...builtinRules, ...customRules.map(customRuleAsPreset)];
      const editingId = loaded?.id;
      const fromState = buildContextPresets(base, allSavedFilters).map((p) =>
        editingId && p.id === SAVED_FILTER_PRESET_PREFIX + editingId
          ? { ...p, unavailableReason: N_("it's the filter you're editing") }
          : p,
      );
      return [...base, ...fromState];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customRules, allSavedFilters, loaded?.id, bookmarksVersion, opened],
  );

  const savedFiltersForNamespace = useMemo(
    () => allSavedFilters.filter((f) => f.namespace === namespace),
    [allSavedFilters, namespace],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hiddenBuiltinIds = useMemo(() => getHiddenBuiltinIds(), [hiddenVersion, opened]);
  const hiddenBuiltinCount = savedFiltersForNamespace
    .filter((f) => f.origin === "builtin" && hiddenBuiltinIds.has(f.id)).length;

  // The rules "Choose a filter…" offers on their own: this list's rules by
  // category, Custom Rules last. "Matches saved filter" rules are left
  // out -- the saved filters themselves are listed right above.
  const pickableRules = useMemo(
    () => presets.filter((p) =>
      p.namespace === namespace && p.supported && !p.unavailableReason && p.category !== "Saved filters"),
    [presets, namespace],
  );
  const filterChoices = useMemo(() => {
    const groups: { group: string; items: { value: string; label: string }[] }[] = [];
    const own = savedFiltersForNamespace.filter((f) => !f.origin);
    if (own.length > 0) {
      groups.push({ group: t("Saved filters"), items: own.map((f) => ({ value: f.handle!, label: f.name })) });
    }
    const builtins = savedFiltersForNamespace.flatMap((f) => {
      if (f.origin === "edited-builtin") return [{ value: f.handle!, label: `${f.name} (${t("edited")})` }];
      if (f.origin === "builtin" && !hiddenBuiltinIds.has(f.id)) return [{ value: BUILTIN_VALUE_PREFIX + f.id, label: f.name }];
      return [];
    });
    if (builtins.length > 0) groups.push({ group: t("Built-in filters"), items: builtins });
    for (const category of CATEGORIES) {
      const items = pickableRules
        .filter((p) => p.category === category)
        // A Custom Rule's name is whatever its author typed, not a
        // built-in string to translate.
        .map((p) => ({ value: RULE_VALUE_PREFIX + p.id, label: category === "Custom" ? p.label : t(p.label) }));
      if (items.length > 0) {
        groups.push({ group: category === "Custom" ? t("Custom Rules") : t(category), items });
      }
    }
    return [{ value: EMPTY_SAVED_FILTER_VALUE, label: t("New Filter") }, ...groups];
  }, [savedFiltersForNamespace, pickableRules, hiddenBuiltinIds]);

  // The rule the tree is, when it's a single rule picked (or built) on its
  // own and no saved filter is loaded.
  const singleRule = loaded ? undefined : singleRuleOf(tree);
  const singleRulePreset = singleRule ? pickableRules.find((p) => p.id === singleRule.presetId) : undefined;

  // Mirrors FilterBar.tsx's own external-clear effect: a person-link
  // navigation (ViewStore.navigateToHandle) or clearPickerFilter() called
  // from elsewhere (e.g. ListHeader.tsx's own "×") can drop pickerExpr out
  // from under this dialog while it's mounted but closed -- without this,
  // reopening it would still show the stale tree, and clicking Apply
  // unchanged would silently resurrect a filter that was just dropped.
  // Skips its very first run: mounting with a restored (possibly non-
  // empty) tree but a snapshot that legitimately starts at
  // pickerExpr === null is the ordinary case, not an external clear.
  const skipNextPickerExprClear = useRef(true);
  useEffect(() => {
    if (skipNextPickerExprClear.current) {
      skipNextPickerExprClear.current = false;
      return;
    }
    if (snapshot.pickerExpr !== null) return;
    setTree(createEmptyTree(namespace));
    setSavedFilterHandle(undefined);
    setSavedFilterName(undefined);
    setBuiltinId(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.pickerExpr]);

  // Whether `tree` holds anything that isn't yet safely persisted --
  // gates both the "Unsaved changes" note and the Load dropdown's
  // confirm-before-discard below. Two cases: something's loaded
  // (`savedFilterHandle` set), where it's whether `tree` has actually
  // changed since that load (plain JSON comparison -- both sides are the
  // exact same JSON-shaped object this feature already round-trips
  // through Media file content, so this is exact, not approximate); or
  // nothing's loaded ("New Filter", the Load dropdown's own default),
  // where there's no saved snapshot to diff against at all, so any rule
  // built from scratch is itself the only copy of that work and counts
  // as dirty -- otherwise switching the Load dropdown to a real saved
  // filter from scratch would silently discard it with no warning.
  // A single rule picked from the dropdown isn't work worth confirming
  // before switching away from it -- picking it again is one click.
  const isDirty = loaded
    ? JSON.stringify(tree) !== JSON.stringify(loaded.tree)
    : countRules(tree) > 0 && !singleRulePreset;

  // Recomputed on every edit -- cheap (a handful of string-only presets) --
  // so the preview (and the Apply button's disabled state) reflect a bad/
  // missing param value immediately, not only once Apply is clicked.
  const preview: Preview = useMemo(() => {
    if (countRules(tree) === 0) return null;
    try {
      const combined = combineFilterTree(tree, presets);
      return { ok: true, whereExpr: combined.whereExpr };
    } catch (err) {
      return { ok: false, message: err instanceof FilterCombineError ? err.message : String(err) };
    }
  }, [tree, presets]);

  async function handleApply() {
    setError(null);
    const store = getViewStore(viewKey);
    setApplying(true);
    try {
      // Only an applied tree is reported out (filterPickerState.ts): edits
      // that are never applied don't reach ListHeader.tsx's badge, or the
      // next "Filter by relatives".
      if (preview === null) {
        await store.clearPickerFilter();
        setFilterPickerState(viewKey, createEmptyTree(namespace));
      } else if (preview.ok) {
        await store.setPickerFilter(preview.whereExpr);
        setFilterPickerState(viewKey, tree);
        logActivity({
          kind: "filter", viewKey, summary: summarizeFilterTree(tree, presets, getPersonLabel), tree, whereExpr: preview.whereExpr,
        });
      } else {
        return; // Apply is disabled in this state; nothing to do.
      }
      onClose();
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setApplying(false);
    }
  }

  // Resets the tree to empty and drops the loaded-filter link -- used by
  // both the bottom "Clear" button and the Load dropdown's own
  // "— Empty —" entry.
  function handleClear() {
    setTree(createEmptyTree(namespace));
    setSavedFilterHandle(undefined);
    setSavedFilterName(undefined);
    setBuiltinId(undefined);
  }

  function handleLoadSavedFilter(filter: SavedFilter) {
    setTree(filter.tree);
    setSavedFilterHandle(filter.handle);
    setSavedFilterName(filter.name);
    setBuiltinId(filter.handle ? undefined : filter.id);
  }

  // Picking a single rule from "Choose a filter…": the tree becomes just
  // that rule, the same as loading a saved filter -- Apply runs it. One
  // that needs values shows their inputs under the dropdown first.
  function handlePickRule(preset: GqlFilterPreset) {
    const empty = createEmptyTree(namespace);
    setTree({ ...empty, root: { ...empty.root, children: [createRuleRow(preset.id)] } });
    setSavedFilterHandle(undefined);
    setSavedFilterName(undefined);
    setBuiltinId(undefined);
  }

  // The "Choose a filter…" Select's own onChange -- confirms first
  // when the current tree is dirty, since switching (to a different
  // filter, or back to "New Filter") would otherwise discard those edits
  // with no warning at all, unlike the bottom "Clear" button (whose
  // label already says what it does). Cancelling leaves everything
  // untouched; the Select is a controlled component bound to
  // `savedFilterHandle`, so its displayed value snaps back to the still-
  // current one on its own -- nothing extra needed to "undo" the pick.
  // `savedFilterName` is only set once something's actually loaded (see
  // isDirty's own doc comment on the "New Filter"/scratch case), so the
  // message falls back to a nameless phrasing rather than showing
  // "undefined" when there's no loaded filter to name.
  async function handleSelectSavedFilter(value: string | null) {
    const rule = value?.startsWith(RULE_VALUE_PREFIX)
      ? pickableRules.find((p) => RULE_VALUE_PREFIX + p.id === value)
      : undefined;
    const found = !rule && value && value !== EMPTY_SAVED_FILTER_VALUE
      ? savedFiltersForNamespace.find((f) =>
        value.startsWith(BUILTIN_VALUE_PREFIX)
          ? f.origin === "builtin" && BUILTIN_VALUE_PREFIX + f.id === value
          : f.handle === value)
      : undefined;
    if (isDirty) {
      setConfirmPending(true);
      const ok = await confirmDialog(
        savedFilterName
          ? t('Discard your unsaved changes to "{name}"?').replace("{name}", savedFilterName)
          : t("Discard your unsaved filter?"),
        t("Discard"),
      );
      setConfirmPending(false);
      if (!ok) return;
    }
    if (rule) {
      handlePickRule(rule);
    } else if (found) {
      handleLoadSavedFilter(found);
    } else {
      handleClear();
    }
  }

  // Saves the current tree as a new Saved Filter and loads it -- used
  // for both "Save…" (nothing loaded) and "Copy…" (something loaded;
  // keeps the original untouched under its own handle).
  async function handleSaveAsNew(name: string) {
    const filter: SavedFilter = { id: newId(), name, namespace, tree };
    const handle = await uploadSavedFilter(filter);
    setSavedFilters((prev) => [...prev, { ...filter, handle }]);
    setSavedFilterHandle(handle);
    setSavedFilterName(name);
    setBuiltinId(undefined);
    setSaveDialogOpen(false);
  }

  // Overwrites the loaded Saved Filter in place with the tree's current
  // content, keeping its existing name (no rename via Update -- "Copy…"
  // under a different name covers that).
  // A built-in loaded as it ships has no handle: saving it writes the
  // tree's edited copy, same id, which takes its place on this tree.
  async function handleUpdate() {
    if (!loaded) return;
    setError(null);
    try {
      if (loaded.origin === "builtin") {
        const builtin = findBuiltinSavedFilter(loaded.id);
        if (!builtin) return;
        const filter: SavedFilter = {
          id: loaded.id, name: loaded.name, namespace, tree, builtinHash: builtinHash(builtin),
        };
        const handle = await uploadSavedFilter(filter);
        setSavedFilters((prev) => [...prev, { ...filter, handle }]);
        setSavedFilterHandle(handle);
        setBuiltinId(undefined);
        return;
      }
      if (!savedFilterHandle) return;
      const filter: SavedFilter = {
        id: loaded.id, name: savedFilterName ?? "", namespace, tree, builtinHash: loaded.builtinHash,
      };
      await saveSavedFilterManifest(savedFilterHandle, filter);
      setSavedFilters((prev) => prev.map((f) => (f.handle === savedFilterHandle ? { ...filter, handle: savedFilterHandle } : f)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  // "Restore original": deletes the tree's edited copy of a built-in, so
  // the built-in is back, and offers Undo (saving the same copy again).
  async function handleRestoreOriginal(edited: SavedFilter) {
    const builtin = findBuiltinSavedFilter(edited.id);
    if (!edited.handle || !builtin) return;
    setError(null);
    try {
      await removeSavedFilter(edited.handle);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    setSavedFilters((prev) => prev.filter((f) => f.handle !== edited.handle));
    const restored = withBuiltinSavedFilters([]).find((f) => f.id === builtin.id)!;
    handleLoadSavedFilter(restored);
    const { handle: _handle, origin: _origin, ...copy } = edited;
    notifications.show({
      color: "green",
      autoClose: 12000,
      message: (
        <Group gap="xs">
          <Text size="sm">{t("Restored the original")}: {restored.name}</Text>
          <Anchor
            component="button"
            size="sm"
            onClick={async () => {
              try {
                const handle = await uploadSavedFilter(copy);
                setSavedFilters((prev) => [...prev, { ...copy, handle }]);
                // Still looking at the built-in: show the edited one again.
                if (builtinIdRef.current === copy.id) handleLoadSavedFilter({ ...copy, handle, origin: "edited-builtin" });
                notifications.show({ color: "blue", message: t("Undone. Your edited version is back.") });
              } catch (err) {
                notifications.show({ color: "red", message: err instanceof Error ? err.message : String(err) });
              }
            }}
          >
            {t("Undo")}
          </Anchor>
        </Group>
      ),
    });
  }

  // "Keep mine" after the built-in changed: records the current built-in
  // as the one this copy was edited from, so the notice goes away.
  async function handleKeepMine(edited: SavedFilter) {
    const builtin = findBuiltinSavedFilter(edited.id);
    if (!edited.handle || !builtin) return;
    setError(null);
    try {
      const { handle, origin: _origin, ...stored } = edited;
      const filter: SavedFilter = { ...stored, builtinHash: builtinHash(builtin) };
      await saveSavedFilterManifest(handle, filter);
      setSavedFilters((prev) => prev.map((f) => (f.handle === handle ? { ...filter, handle } : f)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  // Hiding a built-in is per browser, per tree; nothing is written.
  function handleHideBuiltin(id: string) {
    setBuiltinHidden(id, true);
    setHiddenVersion((v) => v + 1);
    handleClear();
  }

  async function handleDeleteSavedFilter(handle: string) {
    setError(null);
    try {
      await removeSavedFilter(handle);
      setSavedFilters((prev) => prev.filter((f) => f.handle !== handle));
      if (savedFilterHandle === handle) {
        // Deleting the *loaded* filter clears the Filter Builder too --
        // its rules were only ever a view onto the now-gone saved copy,
        // so leaving them in place would let "Save…" silently recreate
        // it under a new handle with no name of its own.
        handleClear();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCreateCustomRule(
    name: string, whereExpr: string, params: GqlFilterParam[] | undefined,
  ): Promise<void> {
    const rule: CustomRule = { id: newId(), name, namespace, whereExpr, params };
    const handle = await uploadCustomRule(rule);
    setCustomRules((prev) => {
      const next = [...prev, { ...rule, handle }];
      setCachedCustomRules(next);
      return next;
    });
  }

  async function handleUpdateCustomRule(
    handle: string, name: string, whereExpr: string, params: GqlFilterParam[] | undefined,
  ): Promise<void> {
    const existing = customRules.find((c) => c.handle === handle);
    const rule: CustomRule = { id: existing?.id ?? newId(), name, namespace, whereExpr, params };
    await saveCustomRuleManifest(handle, rule);
    setCustomRules((prev) => {
      const next = prev.map((c) => (c.handle === handle ? { ...rule, handle } : c));
      setCachedCustomRules(next);
      return next;
    });
  }

  async function handleDeleteCustomRule(handle: string) {
    setError(null);
    try {
      await removeCustomRule(handle);
      setCustomRules((prev) => {
        const next = prev.filter((c) => c.handle !== handle);
        setCachedCustomRules(next);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={`${t("Filters")} — ${t(viewLabel)}`}
      size="lg"
      scrollAreaComponent={VerticalScrollArea}
      // Suppressed while any nested dialog is open -- SaveFilterDialog/
      // ManageCustomRulesDialog (both live outside a real Modal.Stack,
      // manual zIndex nesting instead, see this component's own doc
      // comment) or the single app-wide confirmDialog() Modal
      // (ConfirmDialogHost.tsx, mounted in App.tsx, entirely outside
      // this component) -- each one's `<Modal>` binds its own
      // independent window-level Escape listener with no awareness of
      // the others. Without this, Escape while any of them is open
      // closes *both* it and this outer one in the same keypress
      // (confirmed by reading Mantine's own useModal source -- every
      // mounted+opened Modal checks the same event, and none of them
      // stop each other). Disabling this one for that keypress lets the
      // nested dialog's own (still-enabled) Escape handler close just
      // itself.
      closeOnEscape={!saveDialogOpen && !manageRulesOpen && !confirmPending && !personPickerOpen}
    >
      <Stack gap="md">
        <Group gap="xs" wrap="wrap">
          <Select
            size="xs"
            w={300}
            searchable
            nothingFoundMessage={t("Nothing matches your search.")}
            maxDropdownHeight={360}
            aria-label={t("Choose a filter…")}
            placeholder={t("Choose a filter…")}
            data={filterChoices}
            value={savedFilterHandle
              ?? (builtinId ? BUILTIN_VALUE_PREFIX + builtinId : undefined)
              // Nothing picked: no value, so the box shows "Choose a
              // filter…" rather than the "New Filter" entry.
              ?? (singleRulePreset ? RULE_VALUE_PREFIX + singleRulePreset.id : null)}
            onChange={handleSelectSavedFilter}
          />
          {/* Only signal this app-worthy while it's actually true:
           * discussed with the user rather than blocking/confirming
           * Apply on it (see project_saved_filters_persistence_plan.md
           * -- editing already survives an Apply-then-reopen within
           * the same page session, so this is a discoverability nudge,
           * not a warning about real data loss). */}
          {isDirty && <Text size="xs" c="dimmed">{t("Unsaved changes")}</Text>}
          {hiddenBuiltinCount > 0 && (
            <Anchor
              component="button"
              type="button"
              size="xs"
              onClick={() => { showAllBuiltins(); setHiddenVersion((v) => v + 1); }}
            >
              {t("Show hidden built-in filters")} ({hiddenBuiltinCount})
            </Anchor>
          )}
        </Group>

        {loaded && builtinChangedSinceEdit(loaded) && (
          <Alert color="blue" p="xs">
            <Stack gap="xs">
              <Text size="sm">
                {t("The built-in version of this filter has changed since it was edited on this tree.")}
              </Text>
              <Group gap="xs">
                <Button size="xs" variant="default" onClick={() => handleKeepMine(loaded)}>{t("Keep mine")}</Button>
                <Button size="xs" variant="subtle" onClick={() => handleRestoreOriginal(loaded)}>
                  {t("Use the new version")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}

        {/* A single rule picked from the dropdown that needs values: its
         * inputs, right here, so using it doesn't mean opening the Filter
         * Builder. Hidden while the builder is open -- it shows the same
         * inputs on the rule's own row. */}
        {singleRule && singleRulePreset?.params && singleRulePreset.params.length > 0 && !editOptionsOpen && (
          <Group gap="xs" wrap="wrap" align="center">
            {singleRulePreset.params.map((param, i) => (
              <ParamInput
                key={param.name}
                param={param}
                autoFocus={i === 0}
                value={singleRule.values?.[param.name] ?? ""}
                onChange={(v) => mutate((tr) => updateRowValues(tr, singleRule.id, { ...singleRule.values, [param.name]: v }))}
              />
            ))}
          </Group>
        )}

        <Divider />

        {/* Everything below is the "advanced" surface -- the rule
         * builder, its live GOQL preview, and the Custom Rules manager --
         * collapsed by default so picking a saved filter (the common
         * case) doesn't force scrolling past it. Same ▸/▾ + Collapse
         * convention as ObjectEditDialog.tsx's own "Details" section. */}
        <Anchor component="button" type="button" size="sm" onClick={() => setEditOptionsOpen((v) => !v)}>
          {editOptionsOpen ? "▾" : "▸"} {t("Edit options")}
        </Anchor>
        <Collapse in={editOptionsOpen}>
          <Stack gap="md">
            <Button size="xs" variant="light" style={{ alignSelf: "flex-start" }} onClick={() => setManageRulesOpen(true)}>
              {t("Custom Rules")}
            </Button>

            <Text size="xs" fw={600} c="dimmed">{t("Filter Builder")}</Text>
            <FreshRuleContext.Provider value={freshRuleId}>
              <FilterTreeNodeView node={tree.root} isRoot namespace={namespace} presets={presets} mutate={mutate} />
            </FreshRuleContext.Provider>

            {preview && (
              <Stack gap={4}>
                <Text size="xs" c="dimmed">{t("GOQL:")}</Text>
                {preview.ok ? (
                  <Textarea
                    readOnly
                    autosize
                    minRows={2}
                    maxRows={10}
                    ff="monospace"
                    size="xs"
                    value={formatWhereExpr(preview.whereExpr)}
                  />
                ) : (
                  <Text size="xs" c="red">{preview.message}</Text>
                )}
              </Stack>
            )}
          </Stack>
        </Collapse>

        {error && <Text size="xs" c="red">{error}</Text>}

        <Group justify="space-between">
          <Group gap="xs">
            {loaded?.origin === "builtin" ? (
              <Button size="xs" variant="subtle" color="gray" onClick={() => handleHideBuiltin(loaded.id)}>
                {t("Hide")}
              </Button>
            ) : loaded?.origin === "edited-builtin" ? (
              <Button size="xs" variant="subtle" color="gray" onClick={() => handleRestoreOriginal(loaded)}>
                {t("Restore original")}
              </Button>
            ) : (
              <Button
                size="xs"
                variant="subtle"
                color="red"
                disabled={!savedFilterHandle}
                onClick={() => savedFilterHandle && handleDeleteSavedFilter(savedFilterHandle)}
              >
                {t("Delete")}
              </Button>
            )}
            <Button
              variant="subtle"
              color="gray"
              disabled={countRules(tree) === 0}
              onClick={handleClear}
            >
              {t("Clear")}
            </Button>
          </Group>
          <Group gap="xs">
            {loaded ? (
              <>
                {/* No "…" -- unlike "Save…"/"Copy…" below, this commits
                 * immediately (no naming dialog); disabled until the
                 * tree actually differs from what's loaded, since
                 * there's nothing to save otherwise. */}
                <Button size="xs" variant="default" disabled={!isDirty} onClick={handleUpdate}>
                  {t("Save")}
                </Button>
                <Button size="xs" variant="subtle" onClick={() => setSaveDialogOpen(true)}>{t("Copy…")}</Button>
              </>
            ) : (
              <Button
                size="xs"
                variant="default"
                disabled={countRules(tree) === 0}
                onClick={() => setSaveDialogOpen(true)}
              >
                {t("Save…")}
              </Button>
            )}
            {/* No "Cancel" -- this dialog writes nothing until Apply/
             * Save/Copy is explicitly clicked, so the Modal's own ×/
             * outside-click/Escape already do exactly what a Cancel
             * button would. */}
            <Button onClick={handleApply} loading={applying} disabled={preview?.ok === false}>
              {t("Apply")}{countRules(tree) > 0 ? ` (${countRules(tree)})` : ""}
            </Button>
          </Group>
        </Group>

        <SaveFilterDialog
          opened={saveDialogOpen}
          mode={loaded ? "copy" : "save"}
          initialName={loaded && savedFilterName ? `${savedFilterName} (copy)` : ""}
          existingNames={savedFiltersForNamespace.map((f) => f.name)}
          onSave={handleSaveAsNew}
          onClose={() => setSaveDialogOpen(false)}
        />

        <ManageCustomRulesDialog
          opened={manageRulesOpen}
          namespace={namespace}
          customRules={customRules}
          onCreate={handleCreateCustomRule}
          onUpdate={handleUpdateCustomRule}
          onDelete={handleDeleteCustomRule}
          onClose={() => setManageRulesOpen(false)}
        />
      </Stack>
    </Modal>
  );
}

/** "Save…"/"Copy…"'s own dialog -- a stacked `<Modal>`. `FilterPickerDialog`
 * lives outside the app's real `Modal.Stack` (that's `EditDialogs.tsx`'s,
 * for the create/edit draft stack), so this follows
 * `MapItemEditorDialog.tsx`'s existing manual-`zIndex={1000}` nesting
 * convention instead of `stackId` (an ordinary nested Modal defaults to
 * the same base z-index as its parent and renders underneath it). Always
 * mounted with `opened` toggled, reset to blank on each open via the
 * effect below -- same convention `ManageCustomRulesDialog` uses. */
function SaveFilterDialog({
  opened, mode, initialName, existingNames, onSave, onClose,
}: {
  opened: boolean;
  mode: "save" | "copy";
  /** Prefilled name on open -- `"{name} (copy)"` for "Copy…" (the
   * original filter's own name, with a suffix so a saved-as-new copy
   * doesn't default to blank next to the thing it was copied from), or
   * `""` for a first-time "Save…". */
  initialName: string;
  /** Every other Saved Filter's name in this namespace -- both "Save…"
   * and "Copy…" always create a brand-new Saved Filter (never rename one
   * in place; that's what "Save" on an already-loaded filter does
   * instead, with no name involved), so there's no "current" name to
   * exclude from the collision check. Compared case-insensitively,
   * trimmed, so "Widows" and " widows " are treated as the same name. */
  existingNames: string[];
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!opened) return;
    setName(initialName);
    setSaving(false);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const trimmedName = name.trim();
  const nameTaken = existingNames.some((n) => n.trim().toLowerCase() === trimmedName.toLowerCase());

  async function handleSave() {
    if (!trimmedName || nameTaken) return;
    setSaving(true);
    setError("");
    try {
      await onSave(trimmedName);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={mode === "copy" ? t("Copy filter") : t("Save filter")}
      size="sm"
      zIndex={1000}
    >
      <Stack gap="sm">
        <TextInput
          size="xs"
          label={t("Name")}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          error={nameTaken ? t("A saved filter with this name already exists.") : undefined}
          autoFocus
        />
        {error && <Text size="xs" c="red">{error}</Text>}
        <Group gap="xs" justify="flex-end">
          <Button size="xs" variant="default" onClick={onClose}>{t("Cancel")}</Button>
          <Button size="xs" onClick={handleSave} loading={saving} disabled={!trimmedName || nameTaken}>
            {mode === "copy" ? t("Copy") : t("Save")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** A parameter name must be a bare identifier -- it's spliced into
 * `whereExpr` as a literal `{name}` token (CustomRuleForm's own
 * PARAM_TYPE_OPTIONS/substituteParamsForValidation below, and
 * goqlFilterCombiner.ts's fillParams() once the rule is actually used),
 * so anything else could never be typed into the GOQL text as a matching
 * token anyway. */
const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const PARAM_TYPES: GqlFilterParam["type"][] = ["string", "integer"];

/** Fills every `{param.name}` token in `expr` with a syntactically-inert
 * placeholder value of the right shape (an integer becomes `1`, a string
 * becomes `x`) so the *unparameterized* result can be checked for GOQL
 * syntax validity via the same real-query validateWhereExpr() a non-
 * parameterized Custom Rule already uses -- this can't validate that a
 * caller will supply sensible values, only that the expression's own
 * shape (parens, field names, operators) parses. Mirrors
 * goqlFilterCombiner.ts's fillParams() splice mechanics exactly (raw,
 * unquoted substitution -- any quoting a string param needs must already
 * be present in `expr` itself, same as a built-in preset's `expr`). */
function substituteParamsForValidation(expr: string, params: GqlFilterParam[]): string {
  let out = expr;
  for (const param of params) {
    if (!param.name) continue;
    out = out.split(`{${param.name}}`).join(param.type === "integer" ? "1" : "x");
  }
  return out;
}

/** What a rule's text checks as: params filled with placeholders, then
 * its column names (`Father`) swapped for their GOQL -- or the reason a
 * name can't be used. */
function expressionToCheck(
  expr: string, params: GqlFilterParam[], viewKey: string,
): { expr: string; error: string | null } {
  try {
    return { expr: expandColumnRefs(substituteParamsForValidation(expr, params), viewKey, { sharedOnly: true }), error: null };
  } catch (err) {
    if (err instanceof ColumnRefError) return { expr: "", error: err.message };
    throw err;
  }
}

/** Name + raw `where_expr` (+ optional named/typed parameters) form
 * shared by `ManageCustomRulesDialog`'s create ("+ New custom rule…") and
 * edit ("Edit" on an existing row) actions -- same fields either way,
 * just a different submit label/initial values/handler. This is the one
 * place a raw expression can be typed in this whole feature; see
 * `FilterPickerDialog`'s own top comment.
 *
 * A parameter (name/label/type) works exactly like a built-in preset's
 * own `GqlFilterParam` (gqlFilterPresets.ts) -- `whereExpr` references it
 * as `{name}`, and once saved it's filled in the same way (RowView's
 * inputs, goqlFilterCombiner.ts's fillParams()) whether the preset is
 * built-in or a Custom Rule; see customRuleMedia.ts's customRuleAsPreset().
 *
 * The submit button stays disabled until `whereExpr` (with every current
 * `{param.name}` token filled with a placeholder value via
 * substituteParamsForValidation()) has actually been checked against the
 * server (customRuleMedia.ts's validateWhereExpr(), a real `limit=1`
 * query against the namespace's own endpoint) and come back valid -- a
 * typo here would otherwise only surface much later, whenever this rule
 * is actually used inside a tree. Debounced (`useDebouncedValue`, 400ms)
 * so it doesn't fire on every keystroke; `checkedSubstituted` tracks
 * which exact substituted string was last confirmed valid, so typing
 * further (in either the expression or a param's name) after a
 * successful check correctly re-disables submit until the *new* text is
 * itself confirmed. Seeded from `initialWhereExpr`/`initialParams` (edit
 * mode's existing, presumably-already-valid expression) so opening
 * "Edit" on an unmodified rule doesn't force an unnecessary round trip
 * before Save re-enables. */
export function CustomRuleForm({
  namespace, initialName, initialWhereExpr, initialParams, submitLabel, onSubmit, onCancel, onNestedDialogChange,
}: {
  namespace: GqlFilterNamespace;
  initialName: string;
  initialWhereExpr: string;
  initialParams: GqlFilterParam[];
  submitLabel: string;
  onSubmit: (name: string, whereExpr: string, params: GqlFilterParam[] | undefined) => Promise<void>;
  onCancel: () => void;
  /** Fired whenever this form's own GOQL-syntax help popup opens/closes
   * -- lets `ManageCustomRulesDialog`'s own `<Modal>` gate its
   * `closeOnEscape` on it, same reasoning as `FilterPickerDialog`'s own
   * `saveDialogOpen`/`manageRulesOpen` guard (see that component's doc
   * comment): without it, Escape while the help popup is open would
   * close *both* it and this Custom Rules manager in the same keypress. */
  onNestedDialogChange?: (open: boolean) => void;
}) {
  const [name, setName] = useState(initialName);
  // Column names are stored as column ids and shown as titles.
  const viewKey = viewForNamespace(namespace).key;
  const [shownInitialExpr] = useState(() => columnRefsToTitles(initialWhereExpr, viewKey));
  const [whereExpr, setWhereExpr] = useState(shownInitialExpr);
  const [params, setParams] = useState<GqlFilterParam[]>(initialParams);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [helpOpen, setHelpOpenState] = useState(false);
  function setHelpOpen(open: boolean) {
    setHelpOpenState(open);
    onNestedDialogChange?.(open);
  }
  const help = getSearchHelp(viewForNamespace(namespace));

  // Tab completion in the expression (useGoqlCompletion); `{param}`
  // placeholders read as values.
  const whereExprRef = useRef<HTMLTextAreaElement>(null);
  const completion = useGoqlCompletion({
    env: LIST_ENV_NAMES,
    value: whereExpr,
    setValue: (value) => {
      setWhereExpr(value);
      setQueryError(null);
    },
    fieldRef: whereExprRef,
    locate: (value) => ({ namespace, source: maskTemplateFields(value), offset: 0, viewKey, sharedColumnsOnly: true }),
  });

  // Trimmed, with a blank label falling back to the param's own name --
  // the shape actually persisted/submitted; `params` itself keeps
  // whatever's literally in each input so a trailing space mid-typing
  // isn't yanked out from under the user.
  const trimmedParams = params.map((p) => ({
    name: p.name.trim(),
    label: p.label.trim() || p.name.trim(),
    type: p.type,
  }));
  const paramNamesValid = trimmedParams.every((p) => PARAM_NAME_RE.test(p.name));
  const paramNamesUnique = new Set(trimmedParams.map((p) => p.name)).size === trimmedParams.length;
  const paramsValid = paramNamesValid && paramNamesUnique;

  const [checking, setChecking] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [checkedSubstituted, setCheckedSubstituted] = useState<string | null>(
    () => expressionToCheck(shownInitialExpr, initialParams, viewKey).expr.trim() || null,
  );
  const toCheck = paramsValid ? expressionToCheck(whereExpr, trimmedParams, viewKey) : { expr: "", error: null };
  const columnError = toCheck.error;
  const substitutedExpr = toCheck.expr;
  const [debouncedSubstituted] = useDebouncedValue(substitutedExpr, 400);

  useEffect(() => {
    const expr = debouncedSubstituted.trim();
    if (!expr || expr === checkedSubstituted) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    setQueryError(null);
    validateWhereExpr(namespace, expr).then((result) => {
      if (cancelled) return;
      setChecking(false);
      if (result.ok) {
        setCheckedSubstituted(expr);
      } else {
        setQueryError(result.message);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSubstituted, namespace]);

  const whereExprValid =
    paramsValid && whereExpr.trim().length > 0 && substitutedExpr.trim() === checkedSubstituted;
  const canSubmit = !!name.trim() && whereExprValid;

  async function handleSubmit() {
    if (!canSubmit) return;
    setSaving(true);
    setError("");
    try {
      await onSubmit(name.trim(), columnRefsToIds(whereExpr.trim(), viewKey), trimmedParams.length ? trimmedParams : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  function updateParam(index: number, patch: Partial<GqlFilterParam>) {
    setParams((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }

  return (
    // onKeyDown here (not on each field individually) catches Escape
    // bubbling up from either one, so a single handler covers both; the
    // `data-mantine-stop-propagation` below is what actually keeps
    // Mantine's own Modal(s) from treating this same keypress as their
    // own "close" -- see FilterPickerDialog's own doc comment on why
    // that attribute (not stopPropagation()) is the only thing that
    // works against a Modal's window-level Escape listener.
    <Stack gap="xs" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <TextInput
        size="xs"
        label={t("Name")}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        autoFocus
        data-mantine-stop-propagation
      />
      <Stack gap={2}>
        <Group gap={6} wrap="nowrap">
          <Text size="xs" fw={500}>{t("Raw GOQL")}</Text>
          {help && (
            <InfoButton
              size="xs"
              label={t("GOQL syntax for {list}").replace("{list}", t(namespace))}
              onClick={() => setHelpOpen(true)}
            />
          )}
        </Group>
        <Combobox
          store={completion.combobox}
          onOptionSubmit={completion.accept}
          position="bottom-start"
          width={320}
          withinPortal
          zIndex={COMPLETION_Z_INDEX}
        >
          <Combobox.Target withKeyboardNavigation={false}>
            <Textarea
              ref={whereExprRef}
              size="xs"
              ff="monospace"
              autosize
              minRows={2}
              maxRows={6}
              spellCheck={false}
              placeholder={`${t('e.g. like(primary_name.surname, "Smith%")')} · ${t("<Tab> completes")}`}
              value={whereExpr}
              onChange={(e) => {
                const value = e.currentTarget.value;
                setWhereExpr(value);
                setQueryError(null);
                completion.handleChange(value, e.currentTarget.selectionStart ?? value.length);
              }}
              onKeyDown={(e) => {
                completion.handleKeyDown(e);
              }}
              onBlur={completion.close}
              data-mantine-stop-propagation
            />
          </Combobox.Target>
          <GoqlCompletionDropdown completions={completion.completions} />
        </Combobox>
      </Stack>

      <Stack gap={4}>
        <Text size="xs" fw={500}>{t("Parameters")}</Text>
        {params.map((param, i) => (
          <Group key={i} gap={4} wrap="nowrap">
            <TextInput
              size="xs"
              w={110}
              placeholder={t("Name (e.g. minAge)")}
              value={param.name}
              onChange={(e) => updateParam(i, { name: e.currentTarget.value })}
              data-mantine-stop-propagation
            />
            <TextInput
              size="xs"
              w={120}
              placeholder={t("Label (optional)")}
              value={param.label}
              onChange={(e) => updateParam(i, { label: e.currentTarget.value })}
              data-mantine-stop-propagation
            />
            <Select
              size="xs"
              w={90}
              data={PARAM_TYPES.map((type) => ({ value: type, label: type === "string" ? t("String") : t("Integer") }))}
              value={param.type}
              onChange={(v) => updateParam(i, { type: (v as GqlFilterParam["type"]) ?? "string" })}
              allowDeselect={false}
              comboboxProps={{ zIndex: 1001 }}
              data-mantine-stop-propagation
            />
            <CloseButton
              size="sm"
              onClick={() => setParams((prev) => prev.filter((_, j) => j !== i))}
              aria-label={t("Remove parameter")}
            />
          </Group>
        ))}
        <Group gap="xs">
          <Button
            size="xs"
            variant="subtle"
            onClick={() => setParams((prev) => [...prev, { name: "", label: "", type: "string" }])}
          >
            {t("+ Add parameter")}
          </Button>
          {params.length > 0 && (
            <Text size="xs" c="dimmed">{t("Reference a parameter in your GOQL as {name}.")}</Text>
          )}
        </Group>
        {!paramNamesValid && (
          <Text size="xs" c="red">
            {t("Parameter names must start with a letter/underscore and contain only letters, digits, underscores.")}
          </Text>
        )}
        {paramNamesValid && !paramNamesUnique && (
          <Text size="xs" c="red">{t("Parameter names must be unique.")}</Text>
        )}
      </Stack>

      {checking && <Text size="xs" c="dimmed">{t("Checking…")}</Text>}
      {columnError && <Text size="xs" c="red">{columnError}</Text>}
      {queryError && <Text size="xs" c="red">{queryError}</Text>}
      {error && <Text size="xs" c="red">{error}</Text>}
      <Group gap="xs" justify="flex-end">
        <Button size="xs" variant="default" onClick={onCancel}>{t("Cancel")}</Button>
        <Button size="xs" onClick={handleSubmit} loading={saving} disabled={!canSubmit}>
          {submitLabel}
        </Button>
      </Group>

      {help && (
        <SearchHelpDialog
          opened={helpOpen}
          onClose={() => setHelpOpen(false)}
          viewLabel={viewForNamespace(namespace).label}
          help={help}
          zIndex={1001}
          onUseExample={(expr) => {
            setWhereExpr(expr);
            setQueryError(null);
            setHelpOpen(false);
          }}
        />
      )}
    </Stack>
  );
}

/** "Custom rules…"'s own dialog -- the one place Custom Rules are
 * created, edited, or deleted (never from inside the tree editor's own
 * "+ Add rule", which is a pure picker). Same manual-`zIndex={1000}`
 * nesting convention as `SaveFilterDialog`. Always mounted with `opened`
 * toggled; resets any in-progress create/edit form back to the list view
 * on close via the effect below, so reopening never shows a stale
 * half-filled form. */
function ManageCustomRulesDialog({
  opened, namespace, customRules, onCreate, onUpdate, onDelete, onClose,
}: {
  opened: boolean;
  namespace: GqlFilterNamespace;
  customRules: CustomRule[];
  onCreate: (name: string, whereExpr: string, params: GqlFilterParam[] | undefined) => Promise<void>;
  onUpdate: (handle: string, name: string, whereExpr: string, params: GqlFilterParam[] | undefined) => Promise<void>;
  onDelete: (handle: string) => Promise<void>;
  onClose: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [editingHandle, setEditingHandle] = useState<string | null>(null);
  const [deletingHandle, setDeletingHandle] = useState<string | null>(null);
  // Whichever CustomRuleForm is currently mounted (create xor edit-of-
  // one-row, never both) reports its own GOQL-help popup's open state
  // here -- see CustomRuleForm's own onNestedDialogChange doc comment.
  const [nestedDialogOpen, setNestedDialogOpen] = useState(false);

  useEffect(() => {
    if (opened) return;
    setCreating(false);
    setEditingHandle(null);
  }, [opened]);

  const rulesForNamespace = useMemo(
    () => customRules.filter((c) => c.namespace === namespace),
    [customRules, namespace],
  );

  async function handleDelete(handle: string) {
    setDeletingHandle(handle);
    try {
      await onDelete(handle);
    } finally {
      setDeletingHandle(null);
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("Custom rules")}
      size="md"
      zIndex={1000}
      // Suppressed while the GOQL-help popup (opened from whichever
      // CustomRuleForm is mounted) is open -- same reasoning as
      // FilterPickerDialog's own outer-Modal guard, one level deeper:
      // without this, Escape would close both it and this dialog at once.
      closeOnEscape={!nestedDialogOpen}
    >
      <Stack gap="sm">
        {rulesForNamespace.length === 0 && !creating && (
          <Text size="xs" c="dimmed">{t("No custom rules yet.")}</Text>
        )}
        {rulesForNamespace.map((rule) =>
          editingHandle === rule.handle ? (
            <CustomRuleForm
              key={rule.id}
              namespace={namespace}
              initialName={rule.name}
              initialWhereExpr={rule.whereExpr}
              initialParams={rule.params ?? []}
              submitLabel={t("Save")}
              onSubmit={async (name, whereExpr, params) => {
                await onUpdate(rule.handle!, name, whereExpr, params);
                setEditingHandle(null);
              }}
              onCancel={() => setEditingHandle(null)}
              onNestedDialogChange={setNestedDialogOpen}
            />
          ) : (
            <Group key={rule.id} gap="xs" wrap="nowrap" align="flex-start">
              <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm">{rule.name}</Text>
                <Text size="xs" c="dimmed" ff="monospace" truncate>
                  {columnRefsToTitles(rule.whereExpr, viewForNamespace(rule.namespace).key)}
                </Text>
                {rule.params && rule.params.length > 0 && (
                  <Text size="xs" c="dimmed">
                    {t("Parameters")}: {rule.params.map((p) => p.label).join(", ")}
                  </Text>
                )}
              </Stack>
              <Button size="xs" variant="subtle" onClick={() => setEditingHandle(rule.handle ?? null)}>{t("Edit")}</Button>
              <Button
                size="xs"
                variant="subtle"
                color="red"
                disabled={deletingHandle === rule.handle}
                onClick={() => rule.handle && handleDelete(rule.handle)}
              >
                {t("Delete")}
              </Button>
            </Group>
          ),
        )}

        <Divider />

        {creating ? (
          <CustomRuleForm
            namespace={namespace}
            initialName=""
            initialWhereExpr=""
            initialParams={[]}
            submitLabel={t("Create")}
            onSubmit={async (name, whereExpr, params) => {
              await onCreate(name, whereExpr, params);
              setCreating(false);
            }}
            onCancel={() => setCreating(false)}
            onNestedDialogChange={setNestedDialogOpen}
          />
        ) : (
          <Button size="xs" variant="subtle" onClick={() => setCreating(true)}>{t("+ New custom rule…")}</Button>
        )}
      </Stack>
    </Modal>
  );
}

interface TreeViewProps {
  namespace: GqlFilterNamespace;
  presets: GqlFilterPreset[];
  mutate: Mutate;
}

function FilterTreeNodeView({
  node, isRoot = false, ...rest
}: TreeViewProps & { node: FilterTreeNode; isRoot?: boolean }) {
  if (node.kind === "rule-group") {
    return <RuleGroupView group={node} isRoot={isRoot} {...rest} />;
  }
  return <RowView row={node} presets={rest.presets} mutate={rest.mutate} />;
}

function RuleGroupView({
  group, isRoot, ...rest
}: TreeViewProps & { group: FilterRuleGroup; isRoot: boolean }) {
  // Starts expanded when this group is freshly empty -- the root on the
  // dialog's first open with nothing built yet, or one just nested via
  // "+ Add rule group" (a new group is a new React element, so this
  // initializer runs again for it) -- so applying a single rule needs no
  // extra click to get to the picker. Only the *initial* value; toggled
  // normally by the buttons below from then on.
  const [addOpen, setAddOpen] = useState(() => group.children.length === 0);
  const { namespace, presets, mutate } = rest;
  const hasPresets = presets.some((p) => p.namespace === namespace);

  return (
    <Stack
      gap={6}
      pl={isRoot ? 0 : 12}
      style={isRoot ? undefined : { borderLeft: "2px solid var(--mantine-color-default-border)" }}
    >
      <Group gap="xs" wrap="wrap" align="center">
        <SegmentedControl
          size="xs"
          value={group.connector}
          onChange={(value) => mutate((t) => setConnector(t, group.id, value as FilterConnector))}
          data={[
            { label: t("AND"), value: "and" },
            { label: t("OR"), value: "or" },
          ]}
        />
        <Checkbox
          size="xs"
          label={t("NOT")}
          checked={group.negate}
          onChange={() => mutate((t) => toggleNegate(t, group.id))}
        />
        {!isRoot && (
          <CloseButton size="sm" onClick={() => mutate((t) => removeNode(t, group.id))} aria-label={t("Remove rule group")} />
        )}
      </Group>

      <Stack gap={6} pl={12}>
        {group.children.length === 0 && !(addOpen && !hasPresets) && (
          <Text size="xs" c="dimmed">
            {addOpen ? t("No rules yet -- pick one to add:") : t("No rules yet -- add one below.")}
          </Text>
        )}
        {group.children.map((child) => (
          <FilterTreeNodeView key={child.id} node={child} {...rest} />
        ))}

        {addOpen ? (
          <PresetSearchList
            namespace={namespace}
            presets={presets}
            onPick={(preset) => {
              mutate((t) => addRuleRow(t, group.id, preset.id));
              setAddOpen(false);
            }}
            onCancel={() => setAddOpen(false)}
          />
        ) : (
          <Group gap="xs">
            <Button size="xs" variant="subtle" onClick={() => setAddOpen(true)}>{t("+ Add rule")}</Button>
            <Button size="xs" variant="subtle" onClick={() => mutate((t) => addRuleGroup(t, group.id))}>{t("+ Add rule group")}</Button>
          </Group>
        )}
      </Stack>
    </Stack>
  );
}

/** A small marker at the start of every rule row -- purely decorative
 * (unlike the old `Grabber` glyph it replaces, this one doesn't imply any
 * affordance -- no drag, no reordering, nothing to click) -- just enough
 * visual weight that a rule line reads as "a rule" at a glance, so a
 * rule group with several rows (each already differing in label/params/
 * NOT) doesn't blend into one wall of text. */
function RuleIcon() {
  return (
    <Text size="sm" c="dimmed" aria-hidden="true" style={{ userSelect: "none" }}>
      ✓
    </Text>
  );
}

function RowView({
  row, presets, mutate,
}: {
  row: FilterRuleRow;
  presets: GqlFilterPreset[];
  mutate: Mutate;
}) {
  const preset = useMemo(
    () => presets.find((p) => p.id === row.presetId),
    [presets, row.presetId],
  );
  const fresh = useContext(FreshRuleContext) === row.id;
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // After the builder's Collapse has had a moment to open.
    if (!fresh) return;
    const timer = setTimeout(() => rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 250);
    return () => clearTimeout(timer);
  }, [fresh]);

  if (!preset) {
    // A stale id (catalog changed, or the referenced Custom Rule was
    // deleted, since this tree was built) -- surfaced rather than
    // silently dropped, but the only thing to do with it is remove it.
    return (
      <Group gap="xs" wrap="nowrap">
        <RuleIcon />
        <Text size="sm" c="red">{t("Unknown rule")}: {row.presetId}</Text>
        <CloseButton size="sm" onClick={() => mutate((t) => removeNode(t, row.id))} aria-label={t("Remove")} />
      </Group>
    );
  }

  return (
    // `align="center"` on the outer Group, not "flex-start" -- the
    // Checkbox/remove controls are different Mantine components at
    // different sizes, each with its own intrinsic height; top-aligning
    // them left each one's own visual center at a different height (the
    // bug the "embarrassingly ugly" screenshot showed). Centering the
    // row is what actually lines up controls of differing heights
    // against each other.
    <Group
      ref={rowRef}
      gap="xs"
      wrap="nowrap"
      align="center"
      style={{
        borderRadius: "var(--mantine-radius-sm)",
        transition: "background-color 600ms",
        backgroundColor: fresh ? "var(--mantine-primary-color-light)" : undefined,
      }}
    >
      {/* minWidth 0: a flex item won't shrink below its content by
          default, so one long person's name would widen the whole dialog
          past its edges. This lets the name shorten instead (PeopleField). */}
      <Group gap="xs" wrap="nowrap" align="center" style={{ flex: 1, minWidth: 0 }}>
        <RuleIcon />
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4}>
            <Text size="sm">{t(preset.label)}</Text>
            {preset.category === "Custom" && <Text size="xs" c="dimmed">({t("Custom")})</Text>}
          </Group>
          {preset.params && preset.params.length > 0 && (
            <Group gap="xs">
              {preset.params.map((param) => (
                <ParamInput
                  key={param.name}
                  param={param}
                  value={row.values?.[param.name] ?? ""}
                  onChange={(v) => mutate((t) => updateRowValues(t, row.id, { ...row.values, [param.name]: v }))}
                />
              ))}
            </Group>
          )}
        </Stack>
      </Group>
      <Checkbox
        size="xs"
        label={t("NOT")}
        checked={row.negate}
        onChange={() => mutate((t) => toggleNegate(t, row.id))}
      />
      <CloseButton size="sm" onClick={() => mutate((t) => removeNode(t, row.id))} aria-label={t("Remove")} />
    </Group>
  );
}

/** Placeholder text for a value input -- regex/datetime say what shape
 * they want, since the label alone doesn't. */
function paramPlaceholder(param: GqlPresetParam): string {
  if (param.placeholder) return t(param.placeholder);
  if (param.type === "datetime") return t("YYYY-MM-DD hh:mm");
  return t(param.label);
}

/** One rule value's input, by its param type (gqlFilterPresets.ts's
 * GqlPresetParam). A "gramps-type" shows Gramps' standard type names
 * translated, stores the English name (what goqlFilterCombiner.ts looks
 * up), and keeps anything else typed as a custom type name. */
function ParamInput({ param, value, onChange, autoFocus = false }: {
  param: GqlPresetParam;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  switch (param.type) {
    case "people":
      return <PeopleField value={value} onChange={onChange} />;
    case "flag":
      return (
        <Checkbox
          size="xs"
          label={t(param.label)}
          checked={value === "true"}
          onChange={(e) => onChange(e.currentTarget.checked ? "true" : "false")}
        />
      );
    case "integer": {
      const input = (
        <NumberInput
          size="xs"
          w={param.placeholder ? 64 : 100}
          placeholder={paramPlaceholder(param)}
          aria-label={t(param.label)}
          min={param.min}
          hideControls
          autoFocus={autoFocus}
          value={value}
          onChange={(v) => onChange(v === "" ? "" : String(v))}
        />
      );
      // A count with a placeholder ("All", "1") says nothing once filled
      // in, so its label stays beside it.
      if (!param.placeholder) return input;
      return (
        <Group gap={4} wrap="nowrap">
          <Text size="xs">{t(param.label)}</Text>
          {input}
        </Group>
      );
    }
    case "choice":
      return (
        <Select
          size="xs"
          w={130}
          placeholder={t(param.label)}
          data={param.options.map((o) => ({ value: o.value, label: t(o.label) }))}
          autoFocus={autoFocus}
          value={value || null}
          onChange={(v) => onChange(v ?? "")}
          comboboxProps={{ zIndex: 1001 }}
          data-mantine-stop-propagation
        />
      );
    case "gramps-type": {
      const names = Object.keys(GRAMPS_TYPE_TABLES[param.table]).filter((name) => name !== "Custom");
      const isStandard = names.includes(value);
      return (
        <SelectOrEnter
          size="xs"
          w={170}
          placeholder={t(param.label)}
          data={names.map((name) => t(name))}
          autoFocus={autoFocus}
          value={isStandard ? t(value) : value}
          onChange={(v) => onChange(names.find((name) => t(name) === v) ?? v)}
          comboboxProps={{ zIndex: 1001 }}
          data-mantine-stop-propagation
        />
      );
    }
    default:
      return (
        <TextInput
          size="xs"
          w={param.type === "regex" ? 170 : 140}
          placeholder={paramPlaceholder(param)}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
  }
}

/** How many PeopleField person searches are open -- each is a stacked
 * Modal deep inside the rule rows, so the outer Filters dialog reads this
 * to keep its own Escape off meanwhile (see its closeOnEscape). */
let personPickersOpen = 0;
const personPickerListeners = new Set<() => void>();
function subscribePersonPickers(listener: () => void): () => void {
  personPickerListeners.add(listener);
  return () => personPickerListeners.delete(listener);
}
function usePersonPickerOpen(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    personPickersOpen += 1;
    personPickerListeners.forEach((l) => l());
    return () => {
      personPickersOpen -= 1;
      personPickerListeners.forEach((l) => l());
    };
  }, [open]);
}

/** Chips shown before "and N more": a rule made from a big selection can
 * hold hundreds of people. */
const PEOPLE_SHOWN = 12;

/** What a group chip says (rulePeople.ts's PEOPLE_GROUPS). */
const PEOPLE_GROUP_LABELS: Record<string, string> = {
  [PEOPLE_GROUPS.home]: N_("The home person"),
  [PEOPLE_GROUPS.bookmarks]: N_("Bookmarked people"),
};

/** A "people" value (relationshipRules.ts): the chosen people as chips
 * with ✕, plus "Add a person…", which opens the People search
 * (RecordPicker, the list's own name search) in a stacked dialog, with
 * "The home person" and "Bookmarked people" above it: groups that are
 * looked up each time the filter runs (goqlEnv.ts). The value is their
 * handles (or group names) separated by spaces; labels come from
 * personLabels.ts, "Not found" for someone deleted or hidden from this
 * user (the server skips them too). */
function PeopleField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const handles = useMemo(() => [...new Set(value.split(/\s+/).filter((h) => h !== ""))], [value]);
  const chosen = useMemo(() => handles.filter((h) => !isPeopleStart(h)), [handles]);
  // Names for the chosen people, and for any inside a rule kept here.
  const named = useMemo(() => handlesInPeopleValue(value), [value]);
  const labelOf = usePersonLabels(named);
  const [picking, setPicking] = useState(false);
  usePersonPickerOpen(picking);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? handles : handles.slice(0, PEOPLE_SHOWN);
  const full = chosen.length >= MAX_RULE_PEOPLE;
  const remove = (handle: string) => onChange(handles.filter((h) => h !== handle).join(" "));
  const add = (handle: string) => {
    if (!handles.includes(handle)) onChange([...handles, handle].join(" "));
    setPicking(false);
  };
  return (
    // minWidth 0 lets this shrink to the row instead of growing to the
    // longest name; each Pill's own max-width (100%) then shortens that
    // name with "…".
    <Group gap={4} wrap="wrap" style={{ flexBasis: "100%", minWidth: 0 }}>
      {shown.map((handle) => {
        const group = PEOPLE_GROUP_LABELS[handle];
        const rule = parseRuleStart(handle) ? ruleStartText(handle, labelOf) : null;
        const label = group ? t(group) : rule ? rule.charAt(0).toUpperCase() + rule.slice(1) : labelOf(handle);
        return (
          <Pill
            key={handle}
            withRemoveButton
            onRemove={() => remove(handle)}
            removeButtonProps={{ "aria-label": t("Remove") }}
            c={label === null ? "dimmed" : undefined}
            title={label ?? undefined}
          >
            {label === null ? t("Not found") : label ?? "…"}
          </Pill>
        );
      })}
      {handles.length > PEOPLE_SHOWN && (
        <Anchor component="button" type="button" size="xs" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t("Show fewer") : t("and %s more").replace("%s", (handles.length - PEOPLE_SHOWN).toLocaleString())}
        </Anchor>
      )}
      <Tooltip label={t("A rule can have at most %s people").replace("%s", MAX_RULE_PEOPLE.toLocaleString())} disabled={!full}>
        <Button size="compact-xs" variant="light" disabled={full} onClick={() => setPicking(true)}>
          {t("Add a person…")}
        </Button>
      </Tooltip>
      <Modal opened={picking} onClose={() => setPicking(false)} title={t("Add a person")} zIndex={1000}>
        <Group gap="xs" mb="sm">
          {Object.entries(PEOPLE_GROUP_LABELS).map(([group, label]) => (
            <Button key={group} size="compact-sm" variant="light" disabled={handles.includes(group)} onClick={() => add(group)}>
              {t(label)}
            </Button>
          ))}
        </Group>
        <Text size="xs" c="dimmed" mb="sm">
          {t("Whoever they are each time the filter runs. Or search for one person:")}
        </Text>
        <RecordPicker
          view={PERSON_VIEW}
          searchField="gramps_id"
          placeholder={PERSON_VIEW.simpleSearch?.placeholder ?? t("Search…")}
          buildExpr={PERSON_VIEW.simpleSearch?.buildExpr}
          renderLabel={(item) => pickerResultLabel(PERSON_VIEW.key, item)}
          onPick={(item) => {
            rememberPersonLabel(item.handle, pickerResultLabel(PERSON_VIEW.key, item));
            add(item.handle);
          }}
        />
      </Modal>
    </Group>
  );
}

/** The "+ Add rule" inline (never floating) search list -- a search box
 * plus this namespace's presets grouped by category, same grouping
 * `gqlFilterPresets.ts` defines, plus a "Custom" group of this
 * namespace's user-authored Custom Rules (customRuleMedia.ts). Clicking a
 * supported preset calls `onPick` once and the caller is responsible for
 * closing this back up; an unsupported built-in preset -- none currently
 * registered, now that `len()`/`any(...)` (see
 * gramps-object-query-language's own ROADMAP.md) closed the last of the
 * three original gaps -- would show disabled, with its `notes` as a
 * tooltip, if a future GOQL gap ever adds one back.
 *
 * Purely a picker -- authoring/editing/deleting a Custom Rule all live in
 * `ManageCustomRulesDialog` instead (`FilterPickerDialog`'s own doc
 * comment), not duplicated here. */
function PresetSearchList({
  namespace, presets, onPick, onCancel,
}: {
  namespace: GqlFilterNamespace;
  presets: GqlFilterPreset[];
  onPick: (preset: GqlFilterPreset) => void;
  onCancel: () => void;
}) {
  const [search, setSearch] = useState("");
  const filtered = useMemo(
    () => presets.filter((p) => p.namespace === namespace),
    [presets, namespace],
  );
  const bySearch = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return filtered;
    return filtered.filter((p) => p.label.toLowerCase().includes(q));
  }, [filtered, search]);
  const noMatches = bySearch.length === 0;

  // Nothing to pick at all (no built-in rules for this namespace and no
  // Custom Rules yet): a search box over an empty list just looks
  // broken, so say why and point at the Custom Rules button instead.
  if (filtered.length === 0) {
    return (
      <Group
        gap="xs"
        wrap="nowrap"
        p="xs"
        style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-sm)" }}
      >
        <Text size="xs" c="dimmed" style={{ flex: 1 }}>
          {t("There are no rules for this list yet. Use the Custom Rules button above to write your own.")}
        </Text>
        <CloseButton size="sm" onClick={onCancel} aria-label={t("Close")} />
      </Group>
    );
  }

  return (
    // onKeyDown + data-mantine-stop-propagation on the search field --
    // same pairing and reasoning as CustomRuleForm's own fields (see
    // FilterPickerDialog's doc comment): without it, Escape while
    // typing a search term bubbles straight into this Modal's own
    // Escape handler and closes the *entire* Filters dialog, not just
    // this inline "+ Add rule" panel.
    <Stack
      gap="xs"
      p="xs"
      style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-sm)" }}
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
    >
      <Group gap="xs" wrap="nowrap">
        <Text size="xs" fw={600}>{t("Add a rule")}</Text>
        <TextInput
          size="xs"
          style={{ flex: 1 }}
          placeholder={t("Search rules…")}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          autoFocus
          data-mantine-stop-propagation
        />
        <CloseButton size="sm" onClick={onCancel} aria-label={t("Cancel")} />
      </Group>
      <ScrollArea.Autosize mah={220}>
        <Stack gap="sm">
          {CATEGORIES.map((category) => {
            const inCategory = bySearch.filter((p) => p.category === category);
            if (inCategory.length === 0) return null;
            return (
              <Stack key={category} gap={2}>
                <Text size="xs" fw={600} c="dimmed">{t(category)}</Text>
                {inCategory.map((preset) => <PresetOption key={preset.id} preset={preset} onPick={onPick} />)}
              </Stack>
            );
          })}
          {noMatches && <Text size="xs" c="dimmed">{t("No rules match your search.")}</Text>}
        </Stack>
      </ScrollArea.Autosize>
    </Stack>
  );
}

function PresetOption({ preset, onPick }: { preset: GqlFilterPreset; onPick: (preset: GqlFilterPreset) => void }) {
  const option = (
    <Button
      size="xs"
      variant="subtle"
      justify="flex-start"
      fullWidth
      disabled={!preset.supported || !!preset.unavailableReason}
      onClick={() => onPick(preset)}
    >
      {t(preset.label)}
    </Button>
  );
  if (preset.supported && !preset.unavailableReason) return option;
  const why = preset.unavailableReason
    ? capitalize(t(preset.unavailableReason))
    : (preset.notes ?? t("Not available yet"));
  return (
    <Tooltip label={why} multiline w={280} withArrow>
      <div>{option}</div>
    </Tooltip>
  );
}
