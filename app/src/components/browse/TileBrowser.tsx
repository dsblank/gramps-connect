// A tree of containers on the left, and the open container's contents as a
// grid of tiles on the right, as in a file manager: the Media list's
// folders mode (MediaFolders.tsx) and the Places tree (PlacesTree.tsx).
// Design system: TileBrowser and Tile (design-system/project/components/).
//
// The parts are separate so each view keeps its own idea of what a
// container is (a folder path, a chain of places) and its own selection,
// moves and dialogs:
// - TileBrowser: the two-pane layout, the toolbar row, and the virtualized
//   grid (only the rows in view are built, so a container with thousands
//   of tiles scrolls smoothly).
// - TreeRow: one row of the left-hand Mantine Tree (chevron, icon, name,
//   count), for a Tree's renderNode.
// - Tile and TileThumb: one tile, a button with a picture over an icon,
//   a name and a dim second line.
// - TileBrowserActions: the toolbar's "New …" and "Move … to …" buttons.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button, Group, Text } from "@mantine/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { t } from "../../i18n/i18n";
import { STORAGE_KEYS } from "../../store/storageKeys";
import classes from "./TileBrowser.module.css";

export { classes as tileBrowserClasses };

const TILE_MIN_WIDTH = 150;
/** The tree pane's width limits when its divider is dragged: the tiles
 * keep room for at least two columns. */
const MIN_TREE_WIDTH = 140;
const MIN_TILES_WIDTH = 2 * TILE_MIN_WIDTH + 36;

/** Dragged tree widths, per list (`widthKey`). A list nobody has dragged on
 * keeps the CSS default; double-clicking the divider goes back to it. */
function readTreeWidths(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.tileBrowserTreeWidths) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeTreeWidths(widths: Record<string, number>): void {
  try {
    localStorage.setItem(STORAGE_KEYS.tileBrowserTreeWidths, JSON.stringify(widths));
  } catch {
    // Not remembered: the next visit starts at the default width.
  }
}
const TILE_HEIGHT = 176;
const GAP = 12;

export interface TileBrowserProps<T> {
  /** The left-hand pane: a Mantine Tree whose rows are TreeRows. */
  tree: ReactNode;
  /** Which list this is, for remembering its tree's dragged width. */
  widthKey: string;
  /** The row above the grid: breadcrumbs, and the view's buttons. */
  toolbar: ReactNode;
  /** Shown above the grid, inside its scroll area (notes, an empty state). */
  notes?: ReactNode;
  items: T[];
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  onKeyDown?: (e: ReactKeyboardEvent) => void;
  /** The grid scrolls back to the top whenever this changes (a newly
   * opened container). */
  scrollKey: string;
  /** An item to scroll into view, centred; `onRevealed` is called once it
   * has been, so the same index isn't scrolled to again. */
  revealIndex?: number | null;
  onRevealed?: () => void;
}

export function TileBrowser<T>({ widthKey, tree, toolbar, notes, items, itemKey, renderItem, onKeyDown, scrollKey, revealIndex, onRevealed }: TileBrowserProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth - 24));
    observer.observe(el);
    setWidth(el.clientWidth - 24);
    return () => observer.disconnect();
  }, []);
  const columns = Math.max(1, Math.floor((width + GAP) / (TILE_MIN_WIDTH + GAP)));
  const rowCount = Math.ceil(items.length / columns);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TILE_HEIGHT + GAP,
    overscan: 3,
  });
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [scrollKey]);

  // ---- the divider --------------------------------------------------------
  const rootRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const [treeWidth, setTreeWidth] = useState<number | null>(() => {
    const stored = readTreeWidths()[widthKey];
    return typeof stored === "number" && stored > 0 ? stored : null;
  });
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const clampWidth = (width: number) => {
    const total = rootRef.current?.getBoundingClientRect().width ?? 0;
    return Math.round(Math.max(MIN_TREE_WIDTH, Math.min(width, total - MIN_TILES_WIDTH)));
  };
  const onDividerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pane = treeRef.current;
    if (!pane) return;
    e.preventDefault();
    drag.current = { startX: e.clientX, startWidth: pane.getBoundingClientRect().width };
    setResizing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDividerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (start) setTreeWidth(clampWidth(start.startWidth + e.clientX - start.startX));
  };
  const onDividerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    setResizing(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
    const widths = readTreeWidths();
    if (treeWidth !== null) writeTreeWidths({ ...widths, [widthKey]: treeWidth });
  };
  const resetWidth = () => {
    setTreeWidth(null);
    const { [widthKey]: _dropped, ...rest } = readTreeWidths();
    writeTreeWidths(rest);
  };
  useEffect(() => {
    if (revealIndex == null || revealIndex < 0 || revealIndex >= items.length) return;
    virtualizer.scrollToIndex(Math.floor(revealIndex / columns), { align: "center" });
    onRevealed?.();
  }, [revealIndex, items.length, columns, virtualizer, onRevealed]);

  return (
    <div ref={rootRef} className={classes.root}>
      <div ref={treeRef} className={classes.treePane} style={treeWidth !== null ? { flexBasis: treeWidth } : undefined}>{tree}</div>
      <div
        className={classes.divider}
        data-resizing={resizing || undefined}
        role="separator"
        aria-orientation="vertical"
        title={t("Drag to resize. Double-click to reset.")}
        onPointerDown={onDividerDown}
        onPointerMove={onDividerMove}
        onPointerUp={onDividerUp}
        onDoubleClick={resetWidth}
      />
      <div className={classes.filesPane}>
        <div className={classes.toolbar}>{toolbar}</div>
        <div ref={scrollRef} className={classes.scroll} tabIndex={-1} onKeyDown={onKeyDown}>
          {notes}
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((vrow) => (
              <div
                key={vrow.key}
                style={{
                  position: "absolute", top: 0, left: 0, right: 0, height: TILE_HEIGHT,
                  transform: `translateY(${vrow.start}px)`,
                  display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: GAP,
                }}
              >
                {items.slice(vrow.index * columns, vrow.index * columns + columns).map((item) => (
                  <div key={itemKey(item)} style={{ minWidth: 0, height: "100%" }}>{renderItem(item)}</div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function FolderIcon({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 24 ? 1.4 : 1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

export interface TreeRowProps {
  /** Mantine Tree's renderNode elementProps, passed through. */
  elementProps: ComponentPropsWithoutRef<"div"> & { className?: string };
  expanded: boolean;
  hasChildren: boolean;
  onToggle: () => void;
  /** A click on the row (the event, for its Ctrl/Shift keys). */
  onOpen: (e: ReactMouseEvent) => void;
  /** Left out where every row is the same kind of thing (the Places tree's
   * rows are all folders of places), where an icon would only be clutter. */
  icon?: ReactNode;
  label: ReactNode;
  count?: number;
  /** The container the grid is showing. */
  open: boolean;
  /** Part of the selection (Ctrl/Cmd-clicked), shown with a ring. */
  selected?: boolean;
  /** Highlighted as where a drag would drop. */
  drop?: boolean;
  /** Drag-and-drop handlers, when the row is a drop target. */
  dropProps?: ComponentPropsWithoutRef<"div">;
}

export function TreeRow({ elementProps, expanded, hasChildren, onToggle, onOpen, icon, label, count, open, selected, drop, dropProps }: TreeRowProps) {
  return (
    <div
      {...elementProps}
      className={`${elementProps.className ?? ""} ${classes.treeRow} ${drop ? classes.drop : ""}`}
      data-open={open || undefined}
      data-selected={selected || undefined}
      onClick={onOpen}
      {...dropProps}
    >
      {hasChildren ? (
        <span
          className={classes.chevron}
          data-expanded={expanded || undefined}
          title={expanded ? t("Collapse") : t("Expand")}
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
        >
          <svg aria-hidden="true" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
        </span>
      ) : (
        <span className={classes.chevron} aria-hidden="true" />
      )}
      {icon}
      <Text size="sm" truncate style={{ flex: 1, minWidth: 0, fontWeight: "inherit", color: "inherit" }}>{label}</Text>
      {count ? <Text size="xs" c="dimmed">{count}</Text> : null}
    </div>
  );
}

export interface TileProps extends Omit<ComponentPropsWithoutRef<"button">, "title"> {
  thumb: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** The tooltip (a file's path, a place's full title). */
  hint?: string;
  selected?: boolean;
  dragging?: boolean;
  drop?: boolean;
}

export function Tile({ thumb, title, subtitle, hint, selected, dragging, drop, className, ...rest }: TileProps) {
  return (
    <button
      type="button"
      className={`${classes.tile} ${drop ? classes.drop : ""} ${className ?? ""}`}
      data-selected={selected || undefined}
      data-dragging={dragging || undefined}
      aria-pressed={selected === undefined ? undefined : selected}
      title={hint}
      {...rest}
    >
      {thumb}
      <div className={classes.tileText}>
        <Text size="sm" fw={600} truncate>{title}</Text>
        {subtitle != null && <Text size="xs" c="dimmed" truncate>{subtitle}</Text>}
      </div>
    </button>
  );
}

/** A tile's picture area: `icon` centred, with `picture` (an <img>, a map)
 * laid over it once there is one, so a tile always shows something. */
export function TileThumb({ icon, picture, tint }: { icon: ReactNode; picture?: ReactNode; tint?: "folder" }) {
  return (
    <div className={`${classes.thumb} ${tint === "folder" ? classes.folderThumb : ""}`}>
      {icon}
      {picture}
    </div>
  );
}

/** The toolbar's two buttons beside the breadcrumbs: make a new container
 * (or record) in the open one, and move the selection, the way people who
 * don't drag do. "Move" is filled once something is selected and greyed
 * out until then. Either is left out when its handler is. */
export function TileBrowserActions({ newLabel, onNew, newDisabled, moveLabel, onMove, selectedCount }: {
  newLabel: string;
  onNew?: () => void;
  newDisabled?: boolean;
  /** Says what moves: "Move to folder…", "Move 3 places to…". */
  moveLabel: string;
  onMove?: () => void;
  selectedCount: number;
}) {
  if (!onNew && !onMove) return null;
  return (
    <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
      {onNew && <Button size="xs" variant="default" disabled={newDisabled} onClick={onNew}>{newLabel}</Button>}
      {onMove && (
        <Button size="xs" variant={selectedCount ? "filled" : "default"} disabled={!selectedCount} onClick={onMove}>
          {moveLabel}
        </Button>
      )}
    </Group>
  );
}
