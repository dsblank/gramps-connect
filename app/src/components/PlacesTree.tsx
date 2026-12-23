// The Places list's tree mode: places that have places inside them, as
// folders, on the left; on the right the open folder's tiles -- the place
// itself first, then the places inside it, each with a map picture of
// where it is, and folders for those with places of their own. Like the Media list's folders mode
// (MediaFolders.tsx), on the same TileBrowser, but the hierarchy is Gramps'
// own: each place's enclosing places (placeTree.ts builds it from the
// Places cache). Read-only for now -- moving places comes later
// (PLACES_TREE_PLAN.md) -- and the right-hand pane is unchanged: it shows
// the selected place, through the same ViewStore selection as the table.
//
// A place can be inside more than one place, so where it is in the tree is
// the path it was reached by, not the place alone: "open" is a list of
// handles from the top, and each row in the left-hand tree is keyed by
// that path.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Anchor, Box, Breadcrumbs, Button, Group, Modal, RangeSlider, Stack, Switch, Text, TextInput, Tree, useTree, type TreeNodeData } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { notifications } from "@mantine/notifications";
import { hasPermissions } from "../auth/auth";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { useDraftStackContext } from "../store/draftStackContext";
import { isInside, movePlaces, type MoveMode } from "../store/placeMoves";
import { TransactionConflictError } from "../store/transactionsApi";
import { PLACE_VIEW } from "../store/views";
import { RecordPicker } from "./RecordPicker";
import { pickerResultLabel } from "./RefPickerField";
import { showUndoNotice } from "./undoNotice";
import { usePlaceOverlays } from "../hooks/usePlaceOverlays";
import { useViewStore } from "../hooks/useViewStore";
import { t } from "../i18n/i18n";
import { typeName } from "../store/board/view";
import { completePlaceIndex, formatDisplayDate, parseDisplayDate, useDisplayFormatVersion } from "../store/placeIndex";
import { isMoveDate } from "../store/placeDatedMoves";
import { useDisplaySettings } from "../store/displaySettings";
import { GAPS_HANDLE, datedYears, nodesAsOf, prepareAsOf, yearsSpan, type DatedPlaceNode } from "../store/placeAsOf";
import { getPlaceTreeState, setPlaceTreeState } from "../store/placeListMode";
import { PLACE_NODE_COLUMNS, placeLabel, placeNodeFromRow } from "../store/placeNodes";
import { tagOfFolder, withTagFolders, type TagInfo } from "../store/placeTagFolders";
import { buildPlaceTree, linkDates, pathTo, type PlaceNode } from "../store/placeTree";
import { placeZoom } from "../store/placeZoom";
import { getViewStore } from "../store/registry";
import type { ViewConfig } from "../store/views";
import { useExpandedValues } from "./browse/useExpandedValues";
import { FolderIcon, Tile, TileBrowser, TileBrowserActions, tileBrowserClasses, TileThumb, TreeRow } from "./browse/TileBrowser";
import { MAP_CREDIT, MapPicture, usePlaceMapPicture } from "./MapPicture";
import { PinMapPicture } from "./PinMapPicture";

/** Single places listed per level in the left-hand tree before a "more"
 * row (the grid lists them all). */
const MAX_TREE_PLACES = 200;
/** The last part of a "more" row's value; never a handle. */
const MORE = "+more";
/** How long a dragged tile hovers over a tree row before it opens. */
const SPRING_OPEN_MS = 700;
const PERM_ADD_OBJ = "AddObject";

/** A tile: a place with places inside it (a folder), the open place
 * itself (first inside its own folder), or any other place. */
type GridItem = { kind: "folder" | "self" | "place"; node: PlaceNode };

/** Mantine Tree values must be non-empty, so the top level is "/". */
const nodeValue = (path: string[]) => `/${path.join("/")}`;
const pathOfValue = (value: string) => (value === "/" ? [] : value.slice(1).split("/"));

/** A place marker: a place's own tile, when it has no map. */
function PinIcon({ size = 40 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 24 ? 1.4 : 1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

/** A tile's picture: the map around the place when it has coordinates or
 * an overlay, over a pin icon that shows until then (and for places with
 * neither). */
function PlaceThumb({ node }: { node: PlaceNode }) {
  const url = usePlaceMapPicture(node.coords, placeZoom(node.type), "low", usePlaceOverlays(node.handle));
  return (
    <TileThumb
      icon={<PinIcon />}
      picture={url && <MapPicture url={url} credit={false} style={{ position: "absolute", inset: 0 }} />}
    />
  );
}

/** The Places cache's rows as tree nodes. `whole` reads the whole tree's
 * rows, which the list keeps aside while it's searched, instead of the
 * list's own (null when it has no complete copy); their `index` is -1, as
 * they aren't rows of the list. */
function usePlaceNodes(viewKey: string, whole = false, tags: TagInfo[] = []): PlaceNode[] | null {
  const snapshot = useViewStore(viewKey);
  const store = getViewStore(viewKey);
  return useMemo(() => {
    if (whole) {
      if (!store.hasWholeTreeRows()) return null;
      const counts = store.unfilteredCounts();
      if (counts.loaded < counts.total) return null;
    }
    const nodes = store.readColumns(PLACE_NODE_COLUMNS, { unfiltered: whole }).map((r, index) => placeNodeFromRow(r, whole ? -1 : index));
    return withTagFolders(nodes, tags);
    // revision covers live-sync patches that leave the counts unchanged.
  }, [store, whole, tags, snapshot.revision, snapshot.loadedCount]);
}

/** The tree's tags, for tag folders ("Places: Oceans"). */
function useTags(): TagInfo[] {
  const snapshot = useViewStore("tag");
  const store = getViewStore("tag");
  useEffect(() => {
    store.ensureLoaded().catch(() => {});
  }, [store]);
  return useMemo(
    () => store.readColumns(["handle", "name"], { unfiltered: true }).map((r) => ({ handle: String(r[0]), name: String(r[1] ?? "") })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, snapshot.revision, snapshot.loadedCount],
  );
}

export function PlacesTree({ view }: { view: ViewConfig }) {
  const snapshot = useViewStore(view.key);
  const store = getViewStore(view.key);
  const formatVersion = useDisplayFormatVersion();
  const settings = useDisplaySettings();

  const tags = useTags();
  const nodes = usePlaceNodes(view.key, false, tags)!;
  const filtered = snapshot.whereExpr !== null || snapshot.pickerExpr !== null;
  const loading = snapshot.loadedCount < snapshot.totalCount;
  // A search keeps the hierarchy: the matches, inside the places they're
  // in (shown dimmed, as they don't match themselves). Those come from the
  // whole tree's rows the list keeps aside while searched; without them
  // (a list searched from its very first load) the matches are shown
  // on their own.
  const wholeNodes = usePlaceNodes(view.key, filtered, tags);
  const searchNodes = useMemo(() => {
    if (!filtered || !wholeNodes) return null;
    const matchIndex = new Map(nodes.map((n) => [n.handle, n.index]));
    const whole = new Map(wholeNodes.map((n) => [n.handle, n]));
    const keep = new Set<string>();
    const stack = [...matchIndex.keys()];
    while (stack.length) {
      const handle = stack.pop()!;
      if (keep.has(handle)) continue;
      keep.add(handle);
      for (const { ref } of whole.get(handle)?.parents ?? []) if (!keep.has(ref)) stack.push(ref);
    }
    return wholeNodes.filter((n) => keep.has(n.handle)).map((n) => ({ ...n, index: matchIndex.get(n.handle) ?? -1 }));
  }, [filtered, nodes, wholeNodes]);
  /** Whether the place matches the search (every place does, unsearched). */
  const matches = (node: PlaceNode) => !filtered || node.index >= 0;
  const flatSearch = filtered && !searchNodes;
  const complete = !loading && !flatSearch;

  // ---- the date control -----------------------------------------------------
  // "Select time span": the hierarchy as it was in a range of years (one
  // year with both thumbs together), names and enclosing places included
  // (placeAsOf.ts). The slider is always shown, as in the Places in time
  // chart; moving it turns the span on. Needs every place's dated names,
  // from the complete Places index.
  const initial = useMemo(() => getPlaceTreeState(), []);
  const [spanOn, setSpanOn] = useState(initial.years !== null);
  const [chosenSpan, setChosenSpan] = useState<[number, number] | null>(initial.years);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const records = useMemo(() => completePlaceIndex()?.places ?? null, [formatVersion, snapshot.revision, snapshot.loadedCount]);
  const thisYear = new Date().getFullYear();
  const yearBounds = useMemo((): [number, number] => {
    const dated = records ? datedYears(records.values()) : null;
    return dated ? [Math.min(dated[0], thisYear), Math.max(dated[1], thisYear)] : [thisYear - 200, thisYear];
  }, [records, thisYear]);
  const defaultYear = Math.min(Math.max(1900, yearBounds[0]), yearBounds[1]);
  const span = useMemo(
    (): [number, number] => (chosenSpan ? [Math.max(chosenSpan[0], yearBounds[0]), Math.min(chosenSpan[1], yearBounds[1])] : [defaultYear, defaultYear]),
    [chosenSpan, yearBounds, defaultYear],
  );
  const years = spanOn ? span : null;
  const yearsText = years ? (years[0] === years[1] ? String(years[0]) : `${years[0]}–${years[1]}`) : "";
  const placeFormat = settings.place.formats[settings.place.active] ?? settings.place.formats[0];
  // Every name's and link's dates worked out once per change to the
  // places, so a new range of years only compares numbers.
  const on = !!years && !!records && !flatSearch;
  const prepared = useMemo(
    () => (on ? prepareAsOf(searchNodes ?? nodes, records!, settings.date.aboutRange) : null),
    [on, searchNodes, nodes, records, settings.date.aboutRange],
  );
  const asOf = useMemo(() => {
    if (!years || !prepared) return null;
    return nodesAsOf(
      prepared, yearsSpan(years[0], years[1]), placeFormat.language,
      t("Missing a name or enclosing place in {years}").replace("{years}", yearsText),
    );
  }, [years, prepared, placeFormat.language, yearsText]);
  // While the slider's thumb is dragged: its years, shown above it. The
  // tree follows when it's let go, since a big tree takes a moment to
  // rebuild (a few hundred milliseconds at 100,000 places).
  const [dragYears, setDragYears] = useState<[number, number] | null>(null);

  const placeTree = useMemo(() => buildPlaceTree(asOf?.nodes ?? searchNodes ?? nodes, complete), [asOf, searchNodes, nodes, complete]);
  const { byHandle, children, top, loops } = placeTree;

  const [rawOpen, setOpen] = useState<string[]>(initial.open);
  // The remembered path, cut back to the part that's still true: a place
  // since deleted, or moved out of the one above it, closes back to there.
  // Not cut while loading, when the places on it may not be in yet.
  const open = useMemo(() => {
    if (!complete) return rawOpen;
    const valid: string[] = [];
    for (const handle of rawOpen) {
      const ok = valid.length === 0 ? top.includes(handle) : children.get(valid[valid.length - 1])?.includes(handle);
      if (!ok) break;
      valid.push(handle);
    }
    return valid;
  }, [rawOpen, complete, top, children]);
  const openHandle = open.length ? open[open.length - 1] : null;

  // ---- left-hand tree ---------------------------------------------------
  const tree = useTree({
    initialExpandedState: Object.fromEntries(
      ["/", ...initial.expanded, ...initial.open.map((_, i) => nodeValue(initial.open.slice(0, i)))].map((v) => [v, true]),
    ),
  });

  // The open rows, as a list that only changes when a row opens or closes:
  // tree.expandedState itself is a new object after every data change, so
  // building the rows from it would loop (useExpandedValues.ts).
  const expanded = useExpandedValues(tree);
  const expandedSet = useMemo(() => new Set(expanded), [expanded]);

  useEffect(() => {
    setPlaceTreeState({ open, expanded, years });
  }, [open, expanded, years]);

  /** A level's single places and its folders. */
  const levelParts = useCallback((path: string[]) => {
    const handles = path.length ? children.get(path[path.length - 1]) ?? [] : top;
    // A tag folder is a folder even while empty, so places can go into it.
    const isFolder = (h: string) => (children.has(h) || tagOfFolder(h) !== null) && !path.includes(h);
    const folders = handles.filter(isFolder);
    const places = handles.filter((h) => !isFolder(h));
    return { folders, places };
  }, [children, top]);

  /** Every place is a row: single places (with a pin) first, then a
   * folder (with a folder icon) for each place with places inside it.
   * Pins first, so what follows an expanded folder's contents is always
   * another folder, never a pin that could be taken for one of them
   * (the indent alone is easy to miss). Only an expanded
   * row's children are built, so a big hierarchy (or a place listed under
   * many others) stays cheap, and at most MAX_TREE_PLACES single places
   * are listed per level -- the rest are behind a "more" row that opens
   * the folder in the grid, which is built for thousands. A place already
   * on the path above is listed as a single place (a loop). */
  const treeData = useMemo((): TreeNodeData[] => {
    const build = (path: string[]): TreeNodeData[] => {
      const parts = levelParts(path);
      const folders = parts.folders.map((h): TreeNodeData => {
        const childPath = [...path, h];
        const value = nodeValue(childPath);
        return { value, label: byHandle.get(h)!.label, nodeProps: { kind: "folder" }, children: expandedSet.has(value) ? build(childPath) : undefined };
      });
      const { places } = parts;
      const shown = places.slice(0, MAX_TREE_PLACES).map((h): TreeNodeData => (
        { value: nodeValue([...path, h]), label: byHandle.get(h)!.label, nodeProps: { kind: "place" } }
      ));
      const more: TreeNodeData[] = places.length > MAX_TREE_PLACES
        ? [{ value: `${nodeValue(path)}${path.length ? "/" : ""}${MORE}`, label: t("{count} more places…").replace("{count}", String(places.length - MAX_TREE_PLACES)), nodeProps: { kind: "more" } }]
        : [];
      return [...shown, ...more, ...folders];
    };
    return [{ value: "/", label: t("Places"), nodeProps: { kind: "folder" }, children: build([]) }];
  }, [levelParts, byHandle, expandedSet]);

  // ---- opening and selecting --------------------------------------------
  const rangeStart = useRef<string | null>(null);
  /** Opens the place at the end of `path`, expanding the rows above it.
   * Opening a place also selects it, so the right-hand pane shows it --
   * unless `select` is false (showing a selected place where it is).
   * `inside` also expands its row, so the single place being shown in it
   * is visible in the tree. */
  const openPath = (path: string[], select = true, inside = false) => {
    for (let i = 0; i < path.length; i++) tree.expand(nodeValue(path.slice(0, i)));
    if (inside) tree.expand(nodeValue(path));
    setOpen(path);
    rangeStart.current = null;
    const handle = path[path.length - 1];
    const node = handle ? byHandle.get(handle) : undefined;
    if (select && node && node.index >= 0) store.select(node.index);
  };

  // At first, with nothing chosen yet (the list's automatic first row isn't
  // a choice), the pane shows the place that was open last time.
  const selectedOpenOnce = useRef(false);
  useEffect(() => {
    if (selectedOpenOnce.current || !openHandle) return;
    const node = byHandle.get(openHandle);
    if (!node) return;
    selectedOpenOnce.current = true;
    if (store.getSnapshot().selectionIsDefault && node.index >= 0) store.select(node.index);
  }, [openHandle, byHandle, store]);

  // ---- what the grid shows ----------------------------------------------
  // A place with places inside it is shown as a folder of those places,
  // and the place itself is the first tile inside its own folder ("This
  // place"), so the place and what's in it are never the same tile. A
  // folder opens with one click, as in Media folders; the place tiles are
  // what's selected, as rows are in the list.
  const items = useMemo((): GridItem[] => {
    if (flatSearch) {
      // A search with no whole-tree copy to place the matches in: every
      // matching place, on its own.
      return [...nodes]
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true }))
        .map((node) => ({ kind: "place", node }));
    }
    // As in the tree: the single places, then the folders. One already on
    // the path above is a loop: shown as a place, so opening it can't go
    // round and round (levelParts counts it as a single place).
    const { folders, places } = levelParts(open);
    const inside: GridItem[] = [
      ...places.map((h): GridItem => ({ kind: "place", node: byHandle.get(h)! })),
      ...folders.map((h): GridItem => ({ kind: "folder", node: byHandle.get(h)! })),
    ];
    const self = openHandle ? byHandle.get(openHandle) : undefined;
    // An enclosing place that doesn't match the search is only its folder.
    return self && self.index >= 0 ? [{ kind: "self", node: self }, ...inside] : inside;
  }, [flatSearch, nodes, openHandle, open, levelParts, byHandle]);
  /** The tiles that can be selected: what Shift ranges and Ctrl+A cover.
   * Folders too: a plain click opens one, but Ctrl/Cmd- or Shift-click
   * selects it, so two places can be picked for a merge wherever they
   * are. A dimmed place (not matching a search) isn't a row of the list,
   * so it can't be. */
  const placeItems = useMemo(() => items.flatMap((item) => (item.node.index >= 0 ? [item.node] : [])), [items]);
  /** Adds a place to the selection, or takes it out, without moving: the
   * tree's Ctrl/Cmd-click. */
  const toggleInSelection = (node: PlaceNode) => {
    if (node.index < 0) return;
    seenSelection.current = node.handle; // not "selected elsewhere": don't go to it
    store.toggleSelect(node.index);
    rangeStart.current = node.handle;
  };

  const selected = useMemo(() => new Set(snapshot.selectedHandles), [snapshot.selectedHandles]);
  /** Rows in a selection of several get a ring in the tree, as tiles do. */
  const multiple = selected.size > 1;

  const clickPlace = (node: PlaceNode, e: ReactMouseEvent) => {
    if (e.shiftKey && rangeStart.current) {
      const from = placeItems.findIndex((n) => n.handle === rangeStart.current);
      const to = placeItems.findIndex((n) => n.handle === node.handle);
      if (from >= 0 && to >= 0) {
        store.selectRows(from <= to ? placeItems.slice(from, to + 1) : placeItems.slice(to, from + 1).reverse());
        return;
      }
    }
    if (node.index < 0) return;
    if (e.ctrlKey || e.metaKey) store.toggleSelect(node.index);
    else store.select(node.index);
    rangeStart.current = node.handle;
  };

  const onGridKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key.toLowerCase() === "a" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (placeItems.length) store.selectRows(placeItems);
    }
  };

  // A place selected from elsewhere (a link from an event, Back/Forward,
  // History) that isn't shown: open its own folder when it has places
  // inside it (where it's the first tile), else the place it's in, and
  // scroll to it, as Media folders do. Each selection is acted on once.
  const seenSelection = useRef<string | null>(null);
  const revealHandle = useRef<string | null>(null);
  useEffect(() => {
    const handle = snapshot.selectedHandle;
    if (!handle || snapshot.selectionIsDefault || handle === seenSelection.current || flatSearch) return;
    if (placeItems.some((n) => n.handle === handle)) {
      seenSelection.current = handle;
      return;
    }
    if (!byHandle.has(handle) || !complete) return; // tried again as more rows arrive
    seenSelection.current = handle;
    revealHandle.current = handle;
    const path = pathTo(placeTree, handle);
    if (children.has(handle)) openPath(path, false);
    else openPath(path.slice(0, -1), false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.selectedHandle, snapshot.selectionIsDefault, placeItems, byHandle, complete, flatSearch]);

  // A new search opens the tree down to its matches (the first 50: past
  // that, the rows would be more than can be looked through anyway).
  const searchKey = filtered ? `${snapshot.whereExpr ?? ""}|${snapshot.pickerExpr ?? ""}` : null;
  const expandedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!searchKey || !searchNodes || expandedFor.current === searchKey) return;
    expandedFor.current = searchKey;
    tree.expand("/");
    for (const node of searchNodes.filter((n) => n.index >= 0).slice(0, 50)) {
      const path = pathTo(placeTree, node.handle);
      for (let i = 1; i < path.length; i++) tree.expand(nodeValue(path.slice(0, i)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchKey, searchNodes, placeTree]);
  const revealIndex = revealHandle.current ? items.findIndex((item) => (item.kind === "self" || item.kind === "place") && item.node.handle === revealHandle.current) : null;
  const onRevealed = useCallback(() => { revealHandle.current = null; }, []);

  // ---- moving -------------------------------------------------------------
  // Drag tiles onto a place (a folder tile, a tree row, a breadcrumb; the
  // "Places" ones are the top level) to move them there; Ctrl/Cmd-drag
  // adds it as another enclosing place instead. "Move to…" does the same
  // through a place picker. Each move is one transaction with an Undo
  // notice (placeMoves.ts). Not while a search shows matches on their own.
  // While the time span is on, every move is dated, a boundary change
  // (placeDatedMoves.ts): it asks "Starting when?", from the span's first
  // year, so a move means "from then on", not "at every date".
  const canMove = canChangeData() && !flatSearch;
  /** The places being dragged, and the place they're shown in. */
  const dragging = useRef<{ handles: string[]; from: string | null } | null>(null);
  const [draggingSet, setDraggingSet] = useState<Set<string>>(new Set());
  /** The place a drop would go into ("/" for the top level). */
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const springTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(springTimer.current), []);

  /** The selected places shown here that can move (not the open place's
   * own "This place" tile, nor a dimmed one). */
  const movable = items.flatMap((item) => (item.kind !== "self" && item.node.index >= 0 && selected.has(item.node.handle) ? [item.node.handle] : []));

  const runMove = async (handles: string[], rawFrom: string | null, to: string | null, mode: MoveMode, date: GrampsDate | null = null) => {
    if (!handles.length) return;
    // The gaps folder isn't a place: moving out of it is like a search's.
    const from = rawFrom === GAPS_HANDLE ? null : rawFrom;
    // From the whole tree: a search may not show the target.
    const target = to ? byHandle.get(to)?.label ?? placeLabel(store, to) ?? "…" : null;
    const source = from ? byHandle.get(from)?.label ?? placeLabel(store, from) ?? "…" : null;
    const one = handles.length === 1 ? byHandle.get(handles[0])?.label ?? "…" : null;
    const what = one ?? `${handles.length} places`;
    const intoFolder = tagOfFolder(to) !== null;
    const dated = intoFolder ? null : date;
    const when = dated ? formatDisplayDate(dated) : "";
    const message = intoFolder
      ? `Add ${what} to the ${target} folder`
      : dated
        ? mode === "also" ? `Add ${what} to ${target} from ${when}`
          : target ? `Move ${what} into ${target} from ${when}` : `Take ${what} out of ${source} from ${when}`
        : mode === "also"
          ? `Add ${what} to ${target}`
          : target ? `Move ${what} into ${target}` : `Move ${what} to the top level`;
    try {
      const done = await movePlaces(handles.map((handle) => ({ handle, from })), to, mode, message, dated);
      if (!done) return;
      // Places whose dates need changing by hand weren't moved: selected,
      // where they still are, to be opened one by one.
      const checkNodes = done.toCheck.flatMap((h) => {
        const node = byHandle.get(h);
        return node && node.index >= 0 ? [node] : [];
      });
      if (checkNodes.length) store.selectRows(checkNodes);
      const checkText = done.toCheck.length === 1
        ? t("1 place has a date on its link that can't be ended automatically, so it was left as it is (selected).")
        : t("{count} places have dates on their links that can't be ended automatically, so they were left as they are (selected).").replace("{count}", String(done.toCheck.length));
      if (!done.moved) {
        notifications.show({ color: "yellow", message: t("Nothing was moved.") + " " + checkText });
        return;
      }
      store.requeryDebounced();
      const notice = intoFolder
        ? t("Added {what} to the {place} folder.")
        : dated
          ? mode === "also" ? t("{what} is now also inside {place} from {date}.")
            : target ? t("Moved {what} into {place} from {date}.") : t("{what} is no longer inside {from} from {date}.")
          : mode === "also"
            ? t("{what} is now also inside {place}.")
            : target ? t("Moved {what} into {place}.") : t("Moved {what} to the top level.");
      const retitled = done.retitled === 0 ? ""
        : " " + (done.retitled === 1 ? t("1 title below it was updated.") : t("{count} titles below were updated.").replace("{count}", String(done.retitled)));
      const onlyAdded = done.onlyAdded === 0 ? ""
        : " " + (done.onlyAdded === 1
          ? t("1 wasn't inside a place of that type then, so it was only added.")
          : t("{count} weren't inside a place of that type then, so they were only added.").replace("{count}", String(done.onlyAdded)));
      showUndoNotice({
        message: notice
          .replace("{what}", one ?? t("{count} places").replace("{count}", String(done.moved)))
          .replace("{place}", target ?? "")
          .replace("{from}", source ?? "")
          .replace("{date}", when) + retitled + onlyAdded + (done.toCheck.length ? " " + checkText : ""),
        transaction: done.transaction,
        undoMessage: `Undo: ${message}`,
        undoneMessage: t("Move undone."),
        conflictMessage: t("One of these places was changed since the move, so it wasn't undone."),
        onUndone: () => store.requeryDebounced(),
      });
    } catch (err) {
      notifications.show({
        color: "red",
        message: err instanceof TransactionConflictError
          ? t("One of these places was changed by someone else just now, so nothing was moved. Try again.")
          : err instanceof Error ? err.message : String(err),
      });
    }
  };

  const startDrag = (node: PlaceNode, e: ReactDragEvent) => {
    const handles = selected.has(node.handle) && movable.includes(node.handle) ? movable : [node.handle];
    dragging.current = { handles, from: openHandle };
    setDraggingSet(new Set(handles));
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData("text/plain", handles.map((h) => byHandle.get(h)?.label ?? h).join("\n"));
  };
  const endDrag = () => {
    dragging.current = null;
    setDraggingSet(new Set());
    setDropTarget(null);
    window.clearTimeout(springTimer.current);
  };
  /** Whether what's being dragged can go into `to` (null: the top level):
   * not where it already is, and not into itself or a place inside it. */
  const canDropOn = (to: string | null) => {
    const drag = dragging.current;
    if (!drag || to === drag.from || to === GAPS_HANDLE) return false;
    return to === null || !drag.handles.some((h) => isInside(children, h, to));
  };
  /** Props that make an element a drop target for `to`; `springValue`, a
   * tree row's value, is expanded after a moment's hover. */
  const dropProps = (to: string | null, springValue?: string) => (canMove ? {
    // Accepted on enter as well as over: a drop released straight after
    // entering a target, before the next dragover, would otherwise be lost.
    onDragEnter: (e: ReactDragEvent) => {
      if (canDropOn(to)) e.preventDefault();
    },
    onDragOver: (e: ReactDragEvent) => {
      if (!canDropOn(to)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = e.ctrlKey || e.metaKey ? "copy" : "move";
      const key = to ?? "/";
      if (dropTarget !== key) {
        setDropTarget(key);
        window.clearTimeout(springTimer.current);
        if (springValue && !tree.expandedState[springValue]) springTimer.current = window.setTimeout(() => tree.expand(springValue), SPRING_OPEN_MS);
      }
    },
    onDragLeave: (e: ReactDragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) {
        setDropTarget((current) => (current === (to ?? "/") ? null : current));
      }
    },
    onDrop: (e: ReactDragEvent) => {
      e.preventDefault();
      const drag = dragging.current;
      const ok = canDropOn(to);
      endDrag();
      if (drag && ok) startMove(drag.handles, drag.from, to, (e.ctrlKey || e.metaKey) && to !== null ? "also" : "move");
    },
  } : {});
  /** A tile's drag props, when it can be moved. */
  const dragProps = (node: PlaceNode) => (canMove && node.index >= 0 ? {
    draggable: true,
    onDragStart: (e: ReactDragEvent) => startDrag(node, e),
    onDragEnd: endDrag,
  } : {});

  // A dated move's "Starting when?": from the time span's first year,
  // which can be made a month or a day ("1 April 1840").
  const firstYear = years ? String(years[0]) : "";
  const [pendingMove, setPendingMove] = useState<{ handles: string[]; from: string | null; to: string | null; mode: MoveMode } | null>(null);
  const [startText, setStartText] = useState("");
  const startDate = useMemo(() => (startText.trim() ? parseDisplayDate(startText.trim()) : null), [startText]);
  const startError = startText.trim() && !isMoveDate(startDate)
    ? t("A single year, month or day, such as 1840 or 1 April 1840.") : null;
  /** Moves now, or (with the time span on, and not into a tag folder)
   * once its starting date is chosen. */
  const startMove = (handles: string[], from: string | null, to: string | null, mode: MoveMode) => {
    if (!asOf || tagOfFolder(to) !== null) {
      void runMove(handles, from, to, mode);
      return;
    }
    setStartText(firstYear);
    setPendingMove({ handles, from, to, mode });
  };
  const confirmMove = () => {
    if (!pendingMove || !isMoveDate(startDate)) return;
    setPendingMove(null);
    void runMove(pendingMove.handles, pendingMove.from, pendingMove.to, pendingMove.mode, startDate);
  };

  // "Move to…": the selected places, through a place picker, with an
  // optional starting date (required while the time span is on).
  const [moveOpen, setMoveOpen] = useState(false);
  const openMoveTo = () => {
    setStartText(asOf ? firstYear : "");
    setMoveOpen(true);
  };
  const moveDateNeeded = !!asOf;
  const moveTo = (to: string | null) => {
    const date = startText.trim() ? startDate : null;
    if ((startText.trim() || moveDateNeeded) && !isMoveDate(date)) return; // the field says why
    setMoveOpen(false);
    if (to !== null && movable.some((h) => isInside(children, h, to))) {
      notifications.show({ color: "red", message: t("A place can't go inside itself, or inside a place that's inside it.") });
      return;
    }
    void runMove(movable, openHandle, to, "move", tagOfFolder(to) !== null ? null : date);
  };

  // "New place here": the Place editor, already inside the open place.
  const draftStack = useDraftStackContext();
  const canAdd = !!draftStack && hasPermissions(PERM_ADD_OBJ) && !flatSearch && !asOf;
  const newPlaceHere = () => {
    // In a tag folder, the new place gets that tag rather than a link.
    const tag = tagOfFolder(openHandle);
    draftStack?.openDraft("place", undefined, {
      data: tag ? { tag_list: [tag] } : openHandle ? { placeref_list: [{ _class: "PlaceRef", ref: openHandle }] } : {},
    });
  };

  // ---- tiles --------------------------------------------------------------
  const subtitleOf = ({ kind, node }: { kind: GridItem["kind"]; node: PlaceNode }): string => {
    if (loops.has(node.handle) && !openHandle) return t("In a loop: inside a place that's inside it");
    const gap = openHandle === GAPS_HANDLE ? asOf?.gaps.get(node.handle) : undefined;
    if (gap) {
      return [
        gap.noName && t("No name in {years}"),
        gap.noEnclosing && t("Not inside any place in {years}"),
      ].filter(Boolean).join(" · ").replace(/\{years\}/g, yearsText);
    }
    const parts: string[] = kind === "self" ? [t("This place")] : tagOfFolder(node.handle) ? [t("Tag folder")] : [];
    const type = node.type !== null && node.type > 0 ? typeName({ value: node.type }, "PlaceType") : "";
    if (type) parts.push(t(type));
    const inside = children.get(node.handle)?.length ?? 0;
    if (inside && kind === "folder") parts.push(inside === 1 ? t("1 place") : t("{count} places").replace("{count}", String(inside)));
    if (openHandle && kind !== "self") {
      const dates = linkDates(node, openHandle).map(formatDisplayDate).filter(Boolean);
      if (dates.length) parts.push(dates.join(", "));
    }
    return parts.join(" · ");
  };

  const renderItem = (item: GridItem) => (
    item.kind === "folder" ? (
      <Tile
        thumb={<TileThumb icon={<FolderIcon size={44} />} tint="folder" />}
        title={dimUnmatched(item.node.handle, withOtherNames(item.node))}
        subtitle={subtitleOf(item) || " "}
        selected={selected.has(item.node.handle)}
        dragging={draggingSet.has(item.node.handle)}
        drop={dropTarget === item.node.handle}
        onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? clickPlace(item.node, e) : openPath([...open, item.node.handle]))}
        {...dragProps(item.node)}
        {...dropProps(item.node.handle)}
      />
    ) : (
      <Tile
        thumb={<PlaceThumb node={item.node} />}
        title={withOtherNames(item.node)}
        subtitle={subtitleOf(item) || " "}
        selected={selected.has(item.node.handle)}
        dragging={draggingSet.has(item.node.handle)}
        drop={item.kind === "place" && dropTarget === item.node.handle}
        onClick={(e) => clickPlace(item.node, e)}
        {...(item.kind === "place" ? dragProps(item.node) : {})}
        // A place with nothing inside it yet takes a drop too: that's how
        // it becomes a folder. (Not "This place": that's where they are.)
        {...(item.kind === "place" ? dropProps(item.node.handle) : {})}
      />
    )
  );

  // ---- toolbar and notes ----------------------------------------------------
  const crumbs: { path: string[]; label: string }[] = [
    { path: [], label: t("Places") },
    ...open.map((h, i) => ({ path: open.slice(0, i + 1), label: byHandle.get(h)?.label ?? "…" })),
  ];
  const anyMap = items.some((item) => (item.kind === "self" || item.kind === "place") && item.node.coords);
  const flat = !filtered && !openHandle && complete && top.length > 20 && top.length > byHandle.size / 2;

  const toolbar = (
    <Group justify="space-between" gap="xs" wrap="nowrap">
      <Breadcrumbs separator="/" separatorMargin={4} style={{ flexWrap: "wrap", minWidth: 0 }}>
        {crumbs.map((crumb, i) => (
          i === crumbs.length - 1 ? (
            <Text key={nodeValue(crumb.path)} size="sm" fw={600}>{crumb.label}</Text>
          ) : (
            <Anchor
              key={nodeValue(crumb.path)}
              component="button"
              size="sm"
              onClick={() => openPath(crumb.path)}
              className={dropTarget === (crumb.path[crumb.path.length - 1] ?? "/") ? tileBrowserClasses.drop : undefined}
              {...dropProps(crumb.path[crumb.path.length - 1] ?? null)}
            >
              {crumb.label}
            </Anchor>
          )
        ))}
      </Breadcrumbs>
      <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
        {anyMap && <Text size="xs" c="dimmed">{t("Maps {credit}").replace("{credit}", MAP_CREDIT)}</Text>}
        <TileBrowserActions
          newLabel={openHandle ? t("New place here") : t("New Place")}
          onNew={canAdd ? newPlaceHere : undefined}
          moveLabel={movable.length > 1 ? t("Move {count} places to…").replace("{count}", String(movable.length)) : t("Move to place…")}
          onMove={canMove ? openMoveTo : undefined}
          selectedCount={movable.length}
        />
      </Group>
    </Group>
  );
  const shownSpan = dragYears ?? span;
  const yearsRow = (
    <Group gap="sm" wrap="nowrap" mt={4} mb={8}>
      <Switch
        size="xs"
        checked={spanOn}
        onChange={(e) => setSpanOn(e.currentTarget.checked)}
        label={t("Select time span")}
        styles={{ label: { whiteSpace: "nowrap" } }}
      />
      <RangeSlider
        size="xs"
        style={{ flex: 1, maxWidth: 560, opacity: spanOn ? 1 : 0.5 }}
        min={yearBounds[0]}
        max={yearBounds[1]}
        value={shownSpan}
        onChange={setDragYears}
        onChangeEnd={(value) => {
          setDragYears(null);
          setChosenSpan(value);
          setSpanOn(true);
        }}
        minRange={0}
        label={(value) => String(value)}
        marks={[
          { value: yearBounds[0], label: String(yearBounds[0]) },
          { value: yearBounds[1], label: String(yearBounds[1]) },
        ]}
        aria-label={t("Show places as they were in these years")}
      />
      <Text size="sm" fw={600} c={spanOn ? undefined : "dimmed"} style={{ minWidth: 90, whiteSpace: "nowrap" }}>
        {spanOn || dragYears ? (shownSpan[0] === shownSpan[1] ? String(shownSpan[0]) : `${shownSpan[0]}–${shownSpan[1]}`) : t("Any date")}
      </Text>
    </Group>
  );

  // The open place's pin map: where the places directly inside it are.
  const pinPlaces = useMemo(
    () => (openHandle && !flatSearch ? (children.get(openHandle) ?? []).map((h) => byHandle.get(h)!) : []),
    [openHandle, flatSearch, children, byHandle],
  );
  const ownCoords = openHandle ? byHandle.get(openHandle)?.coords ?? null : null;

  const notes = (
    <>
      {openHandle && pinPlaces.length > 0 && (
        <Box mb="sm">
          <PinMapPicture handle={openHandle} places={pinPlaces} own={ownCoords} />
        </Box>
      )}
      {years && !records && !loading && (
        <Text size="xs" c="dimmed" mb="xs">{t("Loading every place's names…")}</Text>
      )}
      {(filtered || loading || flat) && (
        <Text size="xs" c="dimmed" mb="xs">
          {flatSearch && t("Search results, from every place. Clear the search to browse the hierarchy.")}
          {filtered && !flatSearch && t("Places that match, inside the places they're in. Dimmed places are only there to show where the matches are.")}
          {filtered && loading && " "}
          {loading && t("Loading {loaded} of {total}…").replace("{loaded}", String(snapshot.loadedCount)).replace("{total}", String(snapshot.totalCount))}
          {flat && t("Most places aren't inside another place yet. In a place's side panel, add the place it's in, or look it up on Wikidata to fill in its county, state and country.")}
        </Text>
      )}
      {items.length === 0 && !loading && (
        <Stack align="center" gap={4} py="xl">
          <Text fw={600}>{filtered ? t("No matches") : t("No places yet")}</Text>
        </Stack>
      )}
    </>
  );

  // The highlighted row: a single place selected in the open folder, when
  // its row is showing; otherwise the open folder.
  const selectedHere = snapshot.selectedHandle;
  const highlighted = selectedHere && tree.expandedState[nodeValue(open)]
    && items.some((item) => item.kind === "place" && item.node.handle === selectedHere)
    ? nodeValue([...open, selectedHere])
    : nodeValue(open);

  /** A place's name, with the other names it had in the date control's
   * years after it, muted. */
  const withOtherNames = (node: DatedPlaceNode): ReactNode => (
    node.others?.length ? <>{node.label} <Text span c="dimmed" inherit>({node.others.join(", ")})</Text></> : node.label
  );

  /** A place's name, dimmed when it's only there to hold matches. */
  const dimUnmatched = (handle: string, label: ReactNode) => {
    const node = byHandle.get(handle);
    return node && !matches(node) ? <Text span c="dimmed" size="sm">{label}</Text> : label;
  };

  const treePane = (
    <Tree
      data={treeData}
      tree={tree}
      expandOnClick={false}
      selectOnClick={false}
      aria-label={t("Places")}
      levelOffset={14}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        // Whatever a click on the row does (open a folder, show a place).
        const row = (e.target as HTMLElement).closest("[role=treeitem]")?.querySelector<HTMLElement>("[data-value]");
        if (row) { e.preventDefault(); row.click(); }
      }}
      renderNode={({ node, expanded, elementProps }) => {
        const kind = (node.nodeProps as { kind?: string } | undefined)?.kind;
        const path = pathOfValue(node.value);
        if (kind === "more") {
          const folder = path.slice(0, -1);
          return <TreeRow elementProps={elementProps} expanded={false} hasChildren={false} onToggle={() => {}} onOpen={() => openPath(folder, true, true)} label={<Text span c="dimmed" size="sm">{node.label}</Text>} open={false} />;
        }
        const handle = path[path.length - 1];
        if (kind === "place") {
          // A single place: open the folder it's in, with it selected there.
          const folder = path.slice(0, -1);
          return (
            <TreeRow
              elementProps={elementProps}
              expanded={false}
              hasChildren={false}
              onToggle={() => {}}
              onOpen={(e) => {
                const target = byHandle.get(handle);
                if (!target) return;
                if (e.ctrlKey || e.metaKey) { toggleInSelection(target); return; }
                openPath(folder, false, true);
                revealHandle.current = handle;
                seenSelection.current = handle;
                if (target.index >= 0) store.select(target.index);
                rangeStart.current = handle;
              }}
              icon={<PinIcon size={18} />}
              label={dimUnmatched(handle, byHandle.has(handle) ? withOtherNames(byHandle.get(handle)!) : node.label)}
              open={highlighted === node.value}
              selected={multiple && selected.has(handle)}
              drop={dropTarget === handle}
              dropProps={dropProps(handle)}
            />
          );
        }
        return (
          <TreeRow
            elementProps={elementProps}
            expanded={expanded}
            // Children are only built once expanded, so whether there are
            // any comes from the tree itself.
            hasChildren={handle ? (children.get(handle) ?? []).some((h) => !path.includes(h)) : top.length > 0}
            onToggle={() => tree.toggleExpanded(node.value)}
            onOpen={(e) => {
              const target = handle ? byHandle.get(handle) : undefined;
              if (target && (e.ctrlKey || e.metaKey)) toggleInSelection(target);
              else openPath(path);
            }}
            icon={<FolderIcon />}
            label={handle ? dimUnmatched(handle, byHandle.has(handle) ? withOtherNames(byHandle.get(handle)!) : node.label) : node.label}
            count={handle ? children.get(handle)?.length : top.length}
            open={highlighted === node.value}
            selected={multiple && !!handle && selected.has(handle)}
            drop={dropTarget === (handle ?? "/")}
            dropProps={dropProps(handle ?? null, node.value)}
          />
        );
      }}
    />
  );

  return (
    <>
    <TileBrowser
      widthKey={view.key}
      tree={treePane}
      toolbar={<>{toolbar}{yearsRow}</>}
      notes={notes}
      items={items}
      itemKey={(item) => `${item.kind}:${item.node.handle}`}
      renderItem={renderItem}
      onKeyDown={onGridKeyDown}
      scrollKey={nodeValue(open)}
      revealIndex={revealIndex}
      onRevealed={onRevealed}
    />
    <Modal opened={moveOpen} onClose={() => setMoveOpen(false)} title={t("Move {count} to…").replace("{count}", movable.length === 1 ? byHandle.get(movable[0])?.label ?? "" : t("{count} places").replace("{count}", String(movable.length)))}>
      <Stack gap="sm">
        <RecordPicker
          view={PLACE_VIEW}
          searchField="gramps_id"
          placeholder={PLACE_VIEW.simpleSearch?.placeholder ?? t("Search…")}
          buildExpr={PLACE_VIEW.simpleSearch?.buildExpr}
          renderLabel={(item) => pickerResultLabel("place", item)}
          onPick={(item) => moveTo(item.handle)}
          confirmWithButton
        />
        <TextInput
          label={moveDateNeeded ? t("Starting") : t("Starting (optional)")}
          description={t("For a boundary change: the date the places moved. Their old enclosing place ends the day before.")}
          placeholder={t("e.g. 1 April 1840")}
          value={startText}
          onChange={(e) => setStartText(e.currentTarget.value)}
          error={startError ?? (moveDateNeeded && !startText.trim() ? t("A starting date is needed while Select time span is on.") : null)}
        />
        {openHandle && (
          <Button variant="subtle" size="compact-sm" onClick={() => moveTo(null)} style={{ alignSelf: "flex-start" }}>
            {t("Not inside any place (the top level)")}
          </Button>
        )}
      </Stack>
    </Modal>
    <Modal opened={!!pendingMove} onClose={() => setPendingMove(null)} title={t("Starting when?")}>
      <Stack gap="sm">
        <Text size="sm">
          {!pendingMove ? "" : pendingMove.to === null
            ? t("From this date, they're no longer inside {place}: that link ends the day before.").replace("{place}", pendingMove.from && pendingMove.from !== GAPS_HANDLE ? byHandle.get(pendingMove.from)?.label ?? "…" : "…")
            : pendingMove.mode === "also"
              ? t("From this date, they're also inside {place}.").replace("{place}", byHandle.get(pendingMove.to)?.label ?? placeLabel(store, pendingMove.to) ?? "…")
              : t("From this date, they're inside {place}, and the place they were in ends the day before.").replace("{place}", byHandle.get(pendingMove.to)?.label ?? placeLabel(store, pendingMove.to) ?? "…")}
        </Text>
        <TextInput
          data-autofocus
          label={t("Starting")}
          placeholder={t("e.g. 1 April 1840")}
          value={startText}
          onChange={(e) => setStartText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter") confirmMove(); }}
          error={startError}
        />
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={() => setPendingMove(null)}>{t("Cancel")}</Button>
          <Button onClick={confirmMove} disabled={!isMoveDate(startDate)}>{t("Move")}</Button>
        </Group>
      </Stack>
    </Modal>
    </>
  );
}
