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
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Anchor, Breadcrumbs, Group, Stack, Text, Tree, useTree, type TreeNodeData } from "@mantine/core";
import { useViewStore } from "../hooks/useViewStore";
import { t } from "../i18n/i18n";
import { typeName } from "../store/board/view";
import { formatDisplayDate, useDisplayFormatVersion } from "../store/placeIndex";
import { getPlaceTreeState, setPlaceTreeState } from "../store/placeListMode";
import { buildPlaceTree, linkDates, pathTo, type PlaceLink, type PlaceNode } from "../store/placeTree";
import { placeZoom } from "../store/placeZoom";
import { getViewStore } from "../store/registry";
import { parseCoords } from "../store/visualData";
import type { ViewConfig } from "../store/views";
import { FolderIcon, Tile, TileBrowser, TileThumb, TreeRow } from "./browse/TileBrowser";
import { MAP_CREDIT, MapPicture, usePlaceMapPicture } from "./MapPicture";

/** Single places listed per level in the left-hand tree before a "more"
 * row (the grid lists them all). */
const MAX_TREE_PLACES = 200;
/** The last part of a "more" row's value; never a handle. */
const MORE = "+more";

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

/** A tile's picture: the map around the place when it has coordinates,
 * over a pin icon that shows until then (and for places without any). */
function PlaceThumb({ node }: { node: PlaceNode }) {
  const url = usePlaceMapPicture(node.coords, placeZoom(node.type), "low");
  return (
    <TileThumb
      icon={<PinIcon />}
      picture={url && <MapPicture url={url} credit={false} style={{ position: "absolute", inset: 0 }} />}
    />
  );
}

const NODE_COLUMNS = ["handle", "name_value", "title", "gramps_id", "place_type", "lat", "long", "placerefs"];

/** The Places cache's rows as tree nodes. `whole` reads the whole tree's
 * rows, which the list keeps aside while it's searched, instead of the
 * list's own (null when it has no complete copy); their `index` is -1, as
 * they aren't rows of the list. */
function usePlaceNodes(viewKey: string, whole = false): PlaceNode[] | null {
  const snapshot = useViewStore(viewKey);
  const store = getViewStore(viewKey);
  return useMemo(() => {
    if (whole) {
      if (!store.hasWholeTreeRows()) return null;
      const counts = store.unfilteredCounts();
      if (counts.loaded < counts.total) return null;
    }
    return store.readColumns(NODE_COLUMNS, { unfiltered: whole }).map((r, index): PlaceNode => {
      let parents: PlaceLink[] = [];
      if (typeof r[7] === "string") {
        try {
          const parsed: unknown = JSON.parse(r[7]);
          if (Array.isArray(parsed)) parents = parsed.filter((p): p is PlaceLink => !!p && typeof (p as PlaceLink).ref === "string");
        } catch {
          // Unreadable: treated as having no enclosing places.
        }
      }
      const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
      return {
        handle: String(r[0]),
        label: text(r[1]) || text(r[2]) || (text(r[3]) ? `[${text(r[3])}]` : t("(no name)")),
        type: typeof r[4] === "number" ? r[4] : null,
        coords: parseCoords(text(r[5]) || null, text(r[6]) || null),
        index: whole ? -1 : index,
        parents,
      };
    });
    // revision covers live-sync patches that leave the counts unchanged.
  }, [store, whole, snapshot.revision, snapshot.loadedCount]);
}

export function PlacesTree({ view }: { view: ViewConfig }) {
  const snapshot = useViewStore(view.key);
  const store = getViewStore(view.key);
  useDisplayFormatVersion();

  const nodes = usePlaceNodes(view.key)!;
  const filtered = snapshot.whereExpr !== null || snapshot.pickerExpr !== null;
  const loading = snapshot.loadedCount < snapshot.totalCount;
  // A search keeps the hierarchy: the matches, inside the places they're
  // in (shown dimmed, as they don't match themselves). Those come from the
  // whole tree's rows the list keeps aside while searched; without them
  // (a list searched from its very first load) the matches are shown
  // on their own.
  const wholeNodes = usePlaceNodes(view.key, filtered);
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
  const placeTree = useMemo(() => buildPlaceTree(searchNodes ?? nodes, complete), [searchNodes, nodes, complete]);
  const { byHandle, children, top, loops } = placeTree;

  const initial = useMemo(() => getPlaceTreeState(), []);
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

  useEffect(() => {
    setPlaceTreeState({ open, expanded: Object.entries(tree.expandedState).filter(([, on]) => on).map(([value]) => value) });
  }, [open, tree.expandedState]);

  /** A level's single places and its folders. */
  const levelParts = useCallback((path: string[]) => {
    const handles = path.length ? children.get(path[path.length - 1]) ?? [] : top;
    const isFolder = (h: string) => children.has(h) && !path.includes(h);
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
        return { value, label: byHandle.get(h)!.label, nodeProps: { kind: "folder" }, children: tree.expandedState[value] ? build(childPath) : undefined };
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
  }, [levelParts, byHandle, tree.expandedState]);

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

  // ---- tiles --------------------------------------------------------------
  const subtitleOf = ({ kind, node }: { kind: GridItem["kind"]; node: PlaceNode }): string => {
    if (loops.has(node.handle) && !openHandle) return t("In a loop: inside a place that's inside it");
    const parts: string[] = kind === "self" ? [t("This place")] : [];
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
        title={dimUnmatched(item.node.handle, item.node.label)}
        subtitle={subtitleOf(item) || " "}
        selected={selected.has(item.node.handle)}
        onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? clickPlace(item.node, e) : openPath([...open, item.node.handle]))}
      />
    ) : (
      <Tile
        thumb={<PlaceThumb node={item.node} />}
        title={item.node.label}
        subtitle={subtitleOf(item) || " "}
        selected={selected.has(item.node.handle)}
        onClick={(e) => clickPlace(item.node, e)}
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
            <Anchor key={nodeValue(crumb.path)} component="button" size="sm" onClick={() => openPath(crumb.path)}>{crumb.label}</Anchor>
          )
        ))}
      </Breadcrumbs>
      {anyMap && <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>{t("Maps {credit}").replace("{credit}", MAP_CREDIT)}</Text>}
    </Group>
  );

  const notes = (
    <>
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
              label={dimUnmatched(handle, node.label)}
              open={highlighted === node.value}
              selected={multiple && selected.has(handle)}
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
            label={handle ? dimUnmatched(handle, node.label) : node.label}
            count={handle ? children.get(handle)?.length : top.length}
            open={highlighted === node.value}
            selected={multiple && !!handle && selected.has(handle)}
          />
        );
      }}
    />
  );

  return (
    <TileBrowser
      widthKey={view.key}
      tree={treePane}
      toolbar={toolbar}
      notes={notes}
      items={items}
      itemKey={(item) => `${item.kind}:${item.node.handle}`}
      renderItem={renderItem}
      onKeyDown={onGridKeyDown}
      scrollKey={nodeValue(open)}
      revealIndex={revealIndex}
      onRevealed={onRevealed}
    />
  );
}
