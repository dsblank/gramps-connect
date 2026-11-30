// The Media list's folders mode (issue #86): a folder tree beside the open
// folder's subfolders and files, in place of the table. The right-hand
// pane is unchanged -- it shows the selected file as in list mode, because
// selection goes through the same ViewStore (select/toggleSelect, and
// selectRows() for this layout's own shift+click and Ctrl/Cmd+A).
//
// Folders are kept in the tree, not on disk (mediaFolderPath.ts): moving
// files -- by dragging them onto a folder, or with "Move to folder..." --
// sets their Folder attribute as ONE transaction with an Undo
// (mediaFolders.ts, MoveToFolder.tsx). The cached rows only catch up on the
// next live-sync poll, so a move shows at once through the shared pending
// folders (mediaFolderPending.ts) until they do.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Anchor, Breadcrumbs, Button, Group, Modal, Stack, Text, TextInput, Tree, useTree, type TreeNodeData } from "@mantine/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { getToken } from "../auth/auth";
import { useViewStore } from "../hooks/useViewStore";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { useApiImageSrc } from "../store/apiImage";
import { mediaThumbnailUrl } from "../store/mediaCrop";
import {
  folderAncestors, folderName, folderParent, isInFolder, normalizeFolder, withAncestorFolders,
} from "../store/mediaFolderPath";
import { getMediaFolderState, setMediaFolderFocus, setMediaFolderState, setMediaUploadFolder, subscribeOpenMediaFolder } from "../store/mediaListMode";
import { getViewStore } from "../store/registry";
import type { ViewConfig } from "../store/views";
import { t } from "../i18n/i18n";
import { isThumbnailable } from "./related/MediaThumbnail";
import { folderLabel, folderTitle, isSystemFolder, moveFilesToFolder, MoveToFolderDialog, systemPlace, type SystemKind } from "./MoveToFolder";
import { useMediaFolderFiles, type FolderFile } from "./mediaFolderFiles";
import classes from "./MediaFolders.module.css";

const TILE_MIN_WIDTH = 150;
const TILE_HEIGHT = 176;
const GAP = 12;
/** How long a collapsed folder has to be hovered while dragging before it
 * springs open, as in most file managers. */
const SPRING_OPEN_MS = 700;

type FileRow = FolderFile;

type GridItem =
  | { kind: "folder"; folder: string; count: number }
  | { kind: "file"; row: FileRow };

/** Mantine Tree values must be non-empty, so the top folder "" is "/". */
const nodeValue = (folder: string) => `/${folder}`;
const folderOfValue = (value: string) => value.slice(1);


function FolderIcon({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 24 ? 1.4 : 1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

/** Stroke paths (24x24) per System kind, so those tiles say what they are. */
const SYSTEM_ICON_PATHS: Record<SystemKind, string[]> = {
  gramplet: ["M8 8l-4 4 4 4", "M16 8l4 4-4 4", "M13.5 6l-3 12"],
  rule: ["M4 6h16", "M4 12h10", "M4 18h7", "M17 15l2 2 3-4"],
  filter: ["M3 5h18l-7 8v6l-4-2v-4z"],
  column: ["M4 4h16v16H4z", "M10 4v16", "M15 4v16"],
  overlay: ["M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z", "M9 4v14", "M15 6v14"],
  output: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M12 11v6", "M9 14l3 3 3-3"],
};

function FileIcon({ mime, system }: { mime: string; system: SystemKind | null }) {
  const image = mime.startsWith("image/") || mime.startsWith("video/");
  return (
    <svg aria-hidden="true" width={40} height={40} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
      {system
        ? SYSTEM_ICON_PATHS[system].map((d) => <path key={d} d={d} />)
        : image
          ? (<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></>)
          : (<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>)}
    </svg>
  );
}

/** A file tile's picture: the server's thumbnail over a plain type icon, so
 * a file without one (audio, text, a missing file) still shows something. */
function TileThumb({ handle, mime, system }: { handle: string; mime: string; system: SystemKind | null }) {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (!isThumbnailable(mime)) return;
    let cancelled = false;
    getToken().then((value) => { if (!cancelled) setToken(value); }).catch(() => {});
    return () => { cancelled = true; };
  }, [mime]);
  const image = useApiImageSrc(token && isThumbnailable(mime) ? mediaThumbnailUrl(handle, 240, token) : null);
  return (
    <div className={classes.thumb}>
      <FileIcon mime={mime} system={system} />
      {image.src && !image.failed && (
        <img className={classes.thumbImage} src={image.src} alt="" loading="lazy" draggable={false} onError={image.onError} />
      )}
    </div>
  );
}

export function MediaFolders({ view }: { view: ViewConfig }) {
  const snapshot = useViewStore(view.key);
  const store = getViewStore(view.key);
  const canMove = canChangeData();

  // ---- rows and folders ----------------------------------------------
  const files = useMediaFolderFiles(view.key);

  /** New, still-empty folders: kept only here until something is moved in. */
  const [newFolders, setNewFolders] = useState<string[]>([]);
  const initial = useMemo(() => getMediaFolderState(), []);
  const [open, setOpen] = useState(initial.open);

  // System last, after the family's own folders.
  const folders = useMemo(() => {
    const all = withAncestorFolders([...files.map((f) => f.folder), ...newFolders, open]);
    return [...all.filter((f) => !isSystemFolder(f)), ...all.filter(isSystemFolder)];
  }, [files, newFolders, open]);
  const directCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const file of files) counts.set(file.folder, (counts.get(file.folder) ?? 0) + 1);
    return counts;
  }, [files]);

  // ---- tree -----------------------------------------------------------
  const treeData = useMemo((): TreeNodeData[] => {
    const nodes = new Map<string, TreeNodeData>();
    for (const folder of folders) nodes.set(folder, { value: nodeValue(folder), label: folderTitle(folder), children: [] });
    for (const folder of folders) {
      if (!folder) continue;
      nodes.get(folderParent(folder))?.children?.push(nodes.get(folder)!);
    }
    for (const node of nodes.values()) if (!node.children?.length) delete node.children;
    return [nodes.get("")!];
  }, [folders]);

  const tree = useTree({
    initialExpandedState: Object.fromEntries([...initial.expanded, ...folderAncestors(initial.open)].map((f) => [nodeValue(f), true])),
  });

  useEffect(() => {
    setMediaFolderState({
      open,
      expanded: Object.entries(tree.expandedState).filter(([, on]) => on).map(([value]) => folderOfValue(value)),
    });
  }, [open, tree.expandedState]);

  // New uploads (Add media, Add > Media..., a drop on the window) go into the
  // open folder while this shows -- the top, if that's System.
  useEffect(() => {
    setMediaUploadFolder(isSystemFolder(open) ? "" : open);
  }, [open]);
  useEffect(() => () => setMediaUploadFolder(null), []);

  // The right-hand pane shows the open folder's details until a file is
  // selected: from the start, when nothing's been picked yet (the list's
  // automatic first row isn't a choice), and after opening a folder.
  // Selecting anything clears it, and so does leaving this view.
  useEffect(() => {
    if (getViewStore(view.key).getSnapshot().selectionIsDefault) setMediaFolderFocus(open);
    return () => setMediaFolderFocus(null);
  }, []);
  // Compared by content: a live-sync update can rebuild the same selection.
  const selectionKey = snapshot.selectedHandles.join(",");
  const previousSelection = useRef(selectionKey);
  useEffect(() => {
    if (selectionKey === previousSelection.current) return;
    previousSelection.current = selectionKey;
    if (!snapshot.selectionIsDefault) setMediaFolderFocus(null);
  }, [selectionKey, snapshot.selectionIsDefault]);

  /** Opens `folder`, expanding it and every folder above it so it's in view. */
  /** Opens `folder`, expanding it and every folder above it so it's in
   * view, and shows its details in the right-hand pane -- unless `focus` is
   * false (opening a selected file's folder, where the file stays shown). */
  const openFolder = (folder: string, focus = true) => {
    for (const f of [...folderAncestors(folder), folder]) tree.expand(nodeValue(f));
    setOpen(folder);
    rangeStart.current = null;
    if (focus) setMediaFolderFocus(folder);
  };

  // The folder pane renamed or removed the open folder: follow its files.
  const openFolderRef = useRef(openFolder);
  openFolderRef.current = openFolder;
  useEffect(() => subscribeOpenMediaFolder((folder) => openFolderRef.current(folder)), []);

  // ---- what the grid shows --------------------------------------------
  const filtered = snapshot.whereExpr !== null || snapshot.pickerExpr !== null;
  const items = useMemo((): GridItem[] => {
    if (filtered) {
      // A search shows its matches in the open folder and everything inside it.
      return files.filter((f) => isInFolder(f.folder, open)).map((row) => ({ kind: "file", row }));
    }
    const subfolders = folders
      .filter((f) => f && folderParent(f) === open)
      .map((folder): GridItem => ({ kind: "folder", folder, count: files.filter((f) => isInFolder(f.folder, folder)).length }));
    const here = files.filter((f) => f.folder === open).map((row): GridItem => ({ kind: "file", row }));
    return [...subfolders, ...here];
  }, [filtered, files, folders, open]);
  const fileItems = useMemo(() => items.flatMap((item) => (item.kind === "file" ? [item.row] : [])), [items]);

  // ---- selection ------------------------------------------------------
  const selected = useMemo(() => new Set(snapshot.selectedHandles), [snapshot.selectedHandles]);
  /** Where a shift+click range starts: the last plain or Ctrl/Cmd click. */
  const rangeStart = useRef<string | null>(null);

  const clickFile = (row: FileRow, e: ReactMouseEvent) => {
    // Even re-clicking the file that's already selected shows it again.
    setMediaFolderFocus(null);
    if (e.shiftKey && rangeStart.current) {
      const from = fileItems.findIndex((f) => f.handle === rangeStart.current);
      const to = fileItems.findIndex((f) => f.handle === row.handle);
      if (from >= 0 && to >= 0) {
        const range = from <= to ? fileItems.slice(from, to + 1) : fileItems.slice(to, from + 1).reverse();
        store.selectRows(range);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) store.toggleSelect(row.index);
    else store.select(row.index);
    rangeStart.current = row.handle;
  };

  const onGridKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key.toLowerCase() === "a" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (fileItems.length) store.selectRows(fileItems);
    }
  };

  /** The selected files in what's cached that can be moved (not System
   * records): what "Move to folder..." moves. */
  const selectedRows = useMemo(() => files.filter((f) => selected.has(f.handle) && !f.system), [files, selected]);

  // ---- moving ---------------------------------------------------------
  const moveFiles = (handles: string[], folder: string) => {
    // A new folder stays listed (in newFolders) after files move in; once
    // they're there it's listed because of them anyway.
    if (isSystemFolder(normalizeFolder(folder))) return;
    const movable = files.filter((f) => handles.includes(f.handle) && !f.system);
    const from = new Map(movable.map((f) => [f.handle, f.folder]));
    void moveFilesToFolder(movable.map((f) => f.handle), folder, from);
  };


  // ---- drag and drop --------------------------------------------------
  /** Handles being dragged; the dataTransfer can't be read during dragover. */
  const dragging = useRef<string[] | null>(null);
  const [draggingSet, setDraggingSet] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const springTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(springTimer.current), []);

  const startDrag = (row: FileRow, e: ReactDragEvent) => {
    // System records stay put: only the movable selected files go along.
    const movable = new Set(files.filter((f) => !f.system).map((f) => f.handle));
    const handles = selected.has(row.handle) ? [...selected].filter((h) => movable.has(h)) : [row.handle];
    dragging.current = handles;
    setDraggingSet(new Set(handles));
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", handles.join("\n"));
  };
  const endDrag = () => {
    dragging.current = null;
    setDraggingSet(new Set());
    setDropTarget(null);
    window.clearTimeout(springTimer.current);
  };
  /** Props that make an element a drop target for `folder`. */
  const dropProps = (folder: string) => canMove && !isSystemFolder(folder) ? {
    onDragOver: (e: ReactDragEvent) => {
      if (!dragging.current) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropTarget !== folder) {
        setDropTarget(folder);
        window.clearTimeout(springTimer.current);
        const value = nodeValue(folder);
        if (!tree.expandedState[value]) springTimer.current = window.setTimeout(() => tree.expand(value), SPRING_OPEN_MS);
      }
    },
    onDragLeave: (e: ReactDragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) {
        setDropTarget((current) => (current === folder ? null : current));
      }
    },
    onDrop: (e: ReactDragEvent) => {
      e.preventDefault();
      const handles = dragging.current;
      endDrag();
      if (handles) void moveFiles(handles, folder);
    },
  } : {};

  // ---- dialogs --------------------------------------------------------
  const [moveOpen, setMoveOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");

  const openMoveDialog = () => setMoveOpen(true);
  const createFolder = () => {
    const name = normalizeFolder(newName);
    if (!name) return;
    const folder = normalizeFolder(`${open}/${name}`);
    setNewFolders((prev) => (prev.includes(folder) ? prev : [...prev, folder]));
    setNewOpen(false);
    setNewName("");
    openFolder(folder);
  };

  // ---- grid layout (virtualized rows of tiles) -------------------------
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
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [open]);

  // A record selected from elsewhere (a link from a person, Back/Forward,
  // History) that isn't among the files shown: open its folder and scroll
  // to it, as a file manager's "show in folder" does. Each selection is
  // acted on once -- browsing to another folder afterwards doesn't jump
  // back -- and the list's automatic first-row pick is left alone.
  const seenSelection = useRef<string | null>(null);
  const revealHandle = useRef<string | null>(null);
  useEffect(() => {
    const handle = snapshot.selectedHandle;
    if (!handle || snapshot.selectionIsDefault || handle === seenSelection.current) return;
    if (fileItems.some((f) => f.handle === handle)) {
      seenSelection.current = handle;
      return;
    }
    const file = files.find((f) => f.handle === handle);
    if (!file) return; // not loaded yet: tried again as more rows arrive
    seenSelection.current = handle;
    revealHandle.current = handle;
    openFolder(file.folder, false);
  }, [snapshot.selectedHandle, snapshot.selectionIsDefault, files, fileItems]);
  useEffect(() => {
    const handle = revealHandle.current;
    if (!handle) return;
    const index = items.findIndex((item) => item.kind === "file" && item.row.handle === handle);
    if (index < 0) return;
    revealHandle.current = null;
    virtualizer.scrollToIndex(Math.floor(index / columns), { align: "center" });
  }, [items, columns, virtualizer]);

  const crumbs = ["", ...folderAncestors(open).slice(1), ...(open ? [open] : [])];
  const loading = snapshot.loadedCount < snapshot.totalCount;
  const emptyNew = newFolders.includes(open) && !items.length;

  return (
    <div className={classes.root}>
      <div className={classes.treePane}>
        <Tree
          data={treeData}
          tree={tree}
          expandOnClick={false}
          selectOnClick={false}
          aria-label={t("Folders")}
          levelOffset={14}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const value = (e.target as HTMLElement).closest("[role=treeitem]")?.querySelector("[data-value]")?.getAttribute("data-value");
            if (value) { e.preventDefault(); openFolder(folderOfValue(value)); }
          }}
          renderNode={({ node, expanded, hasChildren, elementProps }) => {
            const folder = folderOfValue(node.value);
            const count = directCounts.get(folder);
            return (
              <div
                {...elementProps}
                className={`${elementProps.className} ${classes.treeRow} ${dropTarget === folder ? classes.drop : ""}`}
                data-open={folder === open || undefined}
                onClick={() => openFolder(folder)}
                {...dropProps(folder)}
              >
                {hasChildren ? (
                  <span
                    className={classes.chevron}
                    data-expanded={expanded || undefined}
                    title={expanded ? t("Collapse") : t("Expand")}
                    onClick={(e) => { e.stopPropagation(); tree.toggleExpanded(node.value); }}
                  >
                    <svg aria-hidden="true" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                  </span>
                ) : (
                  <span className={classes.chevron} aria-hidden="true" />
                )}
                <FolderIcon />
                <Text size="sm" truncate style={{ flex: 1, minWidth: 0, fontWeight: "inherit", color: "inherit" }}>{node.label}</Text>
                {count ? <Text size="xs" c="dimmed">{count}</Text> : null}
              </div>
            );
          }}
        />
      </div>

      <div className={classes.filesPane}>
        <Group className={classes.toolbar} justify="space-between" gap="xs">
          <Breadcrumbs separator="/" separatorMargin={4} style={{ flexWrap: "wrap", minWidth: 0 }}>
            {crumbs.map((folder) => (
              folder === open ? (
                <Text key={folder || "/"} size="sm" fw={600} className={dropTarget === folder ? classes.drop : undefined} {...dropProps(folder)}>
                  {folderTitle(folder)}
                </Text>
              ) : (
                <Anchor key={folder || "/"} component="button" size="sm" onClick={() => openFolder(folder)} className={dropTarget === folder ? classes.drop : undefined} {...dropProps(folder)}>
                  {folderTitle(folder)}
                </Anchor>
              )
            ))}
          </Breadcrumbs>
          {canMove && (
            <Group gap="xs">
              <Button size="xs" variant="default" disabled={isSystemFolder(open)} onClick={() => setNewOpen(true)}>{t("New folder")}</Button>
              <Button size="xs" variant={selectedRows.length ? "filled" : "default"} disabled={!selectedRows.length} onClick={openMoveDialog}>
                {selectedRows.length > 1 ? t("Move {count} files to…").replace("{count}", String(selectedRows.length)) : t("Move to folder…")}
              </Button>
            </Group>
          )}
        </Group>

        <div ref={scrollRef} className={classes.scroll} tabIndex={-1} onKeyDown={onGridKeyDown}>
          {(filtered || loading) && (
            <Text size="xs" c="dimmed" mb="xs">
              {filtered && t("Search results in this folder and the folders inside it.")}
              {filtered && loading && " "}
              {loading && t("Loading {loaded} of {total}…").replace("{loaded}", String(snapshot.loadedCount)).replace("{total}", String(snapshot.totalCount))}
            </Text>
          )}
          {items.length === 0 && !loading && (
            <Stack align="center" gap={4} py="xl">
              <Text fw={600}>{filtered ? t("No matches here") : t("This folder is empty")}</Text>
              <Text size="sm" c="dimmed" ta="center" maw={420}>
                {emptyNew
                  ? t("Move files into it to keep it. An empty folder isn't saved.")
                  : filtered ? t("Try the top folder, Media, to search everywhere.") : ""}
              </Text>
            </Stack>
          )}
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
                  item.kind === "folder" ? (
                    <button
                      key={`f:${item.folder}`}
                      type="button"
                      className={`${classes.tile} ${dropTarget === item.folder ? classes.drop : ""}`}
                      onClick={() => openFolder(item.folder)}
                      {...dropProps(item.folder)}
                    >
                      <div className={`${classes.thumb} ${classes.folderThumb}`}><FolderIcon size={44} /></div>
                      <div className={classes.tileText}>
                        <Text size="sm" fw={600} truncate>{folderTitle(item.folder)}</Text>
                        <Text size="xs" c="dimmed">
                          {item.count === 1 ? t("1 file") : t("{count} files").replace("{count}", String(item.count))}
                        </Text>
                      </div>
                    </button>
                  ) : (
                    <button
                      key={item.row.handle}
                      type="button"
                      className={classes.tile}
                      data-selected={selected.has(item.row.handle) || undefined}
                      data-dragging={draggingSet.has(item.row.handle) || undefined}
                      aria-pressed={selected.has(item.row.handle)}
                      title={item.row.path}
                      draggable={canMove && !item.row.system}
                      onDragStart={(e) => startDrag(item.row, e)}
                      onDragEnd={endDrag}
                      onClick={(e) => clickFile(item.row, e)}
                    >
                      <TileThumb handle={item.row.handle} mime={item.row.mime} system={item.row.system} />
                      <div className={classes.tileText}>
                        <Text size="sm" fw={600} truncate>{item.row.desc || folderName(item.row.path.replace(/\\/g, "/")) || t("(no title)")}</Text>
                        <Text size="xs" c="dimmed" truncate>
                          {filtered && item.row.folder !== open ? folderLabel(item.row.folder) : folderName(item.row.path.replace(/\\/g, "/"))}
                        </Text>
                      </div>
                    </button>
                  )
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      <MoveToFolderDialog
        opened={moveOpen}
        onClose={() => setMoveOpen(false)}
        count={selectedRows.length}
        folders={folders.filter((f) => !isSystemFolder(f))}
        onMove={(folder) => moveFiles(selectedRows.map((r) => r.handle), folder)}
      />

      <Modal opened={newOpen} onClose={() => setNewOpen(false)} title={t("New folder in {folder}").replace("{folder}", folderLabel(open))}>
        <form onSubmit={(e) => { e.preventDefault(); createFolder(); }}>
          <Stack>
            <TextInput label={t("Name")} value={newName} onChange={(e) => setNewName(e.currentTarget.value)} data-autofocus />
            <Text size="xs" c="dimmed">{t("A new folder is kept once you move files into it.")}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setNewOpen(false)}>{t("Cancel")}</Button>
              <Button type="submit" disabled={!normalizeFolder(newName)}>{t("Create")}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </div>
  );
}
